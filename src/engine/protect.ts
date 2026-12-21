// protect engine — REAL document encryption (BLOCKER B1 closed).
// Uses the @cantoo/pdf-lib fork which implements standard security handlers
// (AES-256 default, ISO 32000-2 recommended). Output is a downloadable copy;
// the editor session stays unencrypted (pdf-lib cannot re-save encrypted
// sources losslessly — the Unlock flow rasterizes instead, honestly labeled).

// @cantoo/pdf-lib is loaded LAZILY inside the (async) entry points: it is the
// AES-capable fork used by no other module, and pulling it in statically used
// to drag the whole fork (+ its bundled fontkit) into the first-load JS even
// though encryption is a rare, user-initiated action. Both functions stay
// async, so callers are unaffected. Keep it this way (see ADR-0002: the two
// pdf-lib forks must not be mixed — each load path stays single-fork).
type CantooModule = typeof import('@cantoo/pdf-lib');

import { ERROR_CODES, PdfEditError, wrapError } from './errors';
import { logAction } from './audit';
import { savePdfBytes } from './pdfSave';

export interface EncryptOptions {
  userPassword: string;
  ownerPassword: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowModifying: boolean;
  allowAnnotating: boolean;
  allowFillingForms: boolean;
  allowDocumentAssembly: boolean;
}

export async function encryptPdfBytes(
  sourceBytes: Uint8Array,
  options: EncryptOptions,
): Promise<Uint8Array> {
  try {
    const cantoo: CantooModule = await import('@cantoo/pdf-lib');
    const doc = await cantoo.PDFDocument.load(sourceBytes.slice(), { ignoreEncryption: true });
    // pdf-lib cannot decrypt+re-encrypt: encrypting an already-encrypted source
    // would double-wrap corrupted streams. Fail loudly instead.
    if (doc.isEncrypted) {
      throw new PdfEditError(
        ERROR_CODES.EXPORT_FAILED,
        'Source PDF is already encrypted — use Protect → “Rebuild decrypted copy” first, then protect the unlocked copy',
      );
    }
    doc.encrypt({
      userPassword: options.userPassword,
      ownerPassword: options.ownerPassword || options.userPassword,
      algorithm: 'AES-256',
      permissions: {
        printing: options.allowPrinting ? 'highResolution' : undefined,
        copying: options.allowCopying,
        modifying: options.allowModifying,
        annotating: options.allowAnnotating,
        fillingForms: options.allowFillingForms,
        contentAccessibility: true, // accessibility stays enabled (WCAG-safe default)
        documentAssembly: options.allowDocumentAssembly,
      },
    });
    // Task 57 discovery: the fork's PDFWriter.encrypt wraps ONLY stream
    // contents, yet the /Encrypt dict declares /StrF /StdCF — strings were
    // written PLAINTEXT into a file claiming they are encrypted, so every
    // conforming reader (Acrobat, qpdf, pypdf) garbled them on decrypt:
    // attachment names came back empty, and any string-valued data (titles,
    // form values, bookmark names) would corrupt the same way. Encrypt every
    // string ourselves, using the fork's own per-object crypt function (the
    // standard IV||ciphertext representation). /Encrypt + trailer /ID stay
    // plaintext per ISO 32000-2 §7.6.4. Gated behind the strict string count
    // so a future fork fix that starts encrypting strings itself cannot lead
    // to double encryption unnoticed — see the harness
    // (scripts/verify_task57_closeout.ts B12) for the leak guard.
    const stringsEncrypted = encryptDocumentStrings(doc as unknown as CantooDocLike, cantoo);
    const bytes = await savePdfBytes(doc, { useObjectStreams: false });
    logAction('encrypt', 'document', `AES-256, ${stringsEncrypted} string(s) encrypted`);
    return bytes;
  } catch (error) {
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'encryptPdfBytes');
  }
}

/** True when the source bytes are encrypted (standard security handler).
 *  HIGH (task 82): parse failures now PROPAGATE — the old `catch { return false }`
 *  treated an unreadable file as unencrypted (fail-open). Callers handle
 *  rejections already: ProtectToolbar routes them to its "Could not check
 *  encryption" toast; the compress path (AdvancedModals) falls back to
 *  export-first, which fails loudly at assertNotEncrypted for truly-encrypted
 *  inputs — never a silent wrong-output. */
export async function isPdfEncrypted(sourceBytes: Uint8Array): Promise<boolean> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(sourceBytes.slice(), { ignoreEncryption: true });
  return doc.isEncrypted;
}

/* ---------------- string encryption (Task 57 fork-gap fix) ---------------- */

/** Structural view of the fork's security instance (probed in Task 57; the
 *  runtime shape is stable but not part of the fork's .d.ts). */
interface CantooSecurityLike {
  encryptionKey: Uint8Array;
  getEncryptFn(objectNumber: number, generationNumber: number): (buffer: Uint8Array) => Uint8Array;
}

interface CantooContextLike {
  security?: CantooSecurityLike;
  trailerInfo: { Encrypt?: unknown };
  enumerateIndirectObjects(): Array<[unknown, unknown]>;
  assign(ref: unknown, object: unknown): void;
}

interface CantooDocLike {
  context: CantooContextLike;
}

interface RefNumLike {
  objectNumber: number;
  generationNumber: number;
}

interface DictLike {
  entries(): Array<[unknown, unknown]>;
  set(key: unknown, value: unknown): void;
}

interface ArrayLike {
  size(): number;
  get(index: number): unknown;
  set(index: number, value: unknown): void;
}

interface StreamLike {
  dict: DictLike;
}

/**
 * Encrypt every PDFString/PDFHexString in the document with the fork's own
 * per-object crypt function, replacing each value with a hex string holding
 * the standard IV||ciphertext representation. Per ISO 32000-2 §7.6.4 the
 * /Encrypt dictionary and the trailer /ID stay plaintext (the /Encrypt object
 * is skipped; /ID is not an indirect object, so the walk never reaches it).
 * Shared string instances are encrypted exactly once via a replacement cache
 * so the same instance never gets double-encrypted across two containers.
 * Returns the number of strings encrypted (audit detail).
 */
function encryptDocumentStrings(doc: CantooDocLike, cantoo: CantooModule): number {
  const { PDFString, PDFHexString, PDFDict, PDFArray, PDFStream } = cantoo;
  const ctx = doc.context;
  const security = ctx.security;
  if (!security) return 0;

  const toHex = (bytes: Uint8Array): string => {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  };

  const skip = new Set<unknown>();
  if (ctx.trailerInfo.Encrypt) skip.add(ctx.trailerInfo.Encrypt);
  const walked = new Set<object>();
  const replaced = new Map<object, string>();
  let count = 0;

  const walkValue = (fn: (buffer: Uint8Array) => Uint8Array, value: unknown): unknown => {
    if (value instanceof PDFString) {
      // PDFHexString extends PDFString — one branch covers both. The fork's
      // getEncryptFn draws a fresh IV per call and prepends it, which IS the
      // standard string representation, so the output is conformant as-is.
      const cached = replaced.get(value);
      if (cached !== undefined) return PDFHexString.of(cached);
      const hex = toHex(fn(value.asBytes()));
      replaced.set(value, hex);
      count++;
      return PDFHexString.of(hex);
    }
    if (value instanceof PDFStream) {
      walkDict(fn, (value as unknown as StreamLike).dict);
      return value;
    }
    if (value instanceof PDFDict) {
      walkDict(fn, value as unknown as DictLike);
      return value;
    }
    if (value instanceof PDFArray) {
      walkArray(fn, value as unknown as ArrayLike);
      return value;
    }
    return value; // names, numbers, booleans, null, refs (targets walked separately)
  };

  const walkDict = (fn: (buffer: Uint8Array) => Uint8Array, dict: DictLike): void => {
    if (walked.has(dict)) return;
    walked.add(dict);
    for (const [key, value] of dict.entries()) {
      const next = walkValue(fn, value);
      if (next !== value) dict.set(key, next);
    }
  };

  const walkArray = (fn: (buffer: Uint8Array) => Uint8Array, arr: ArrayLike): void => {
    if (walked.has(arr)) return;
    walked.add(arr);
    for (let i = 0; i < arr.size(); i++) {
      const next = walkValue(fn, arr.get(i));
      if (next !== arr.get(i)) arr.set(i, next);
    }
  };

  for (const entry of ctx.enumerateIndirectObjects()) {
    const ref = entry[0] as RefNumLike;
    const object = entry[1];
    if (skip.has(ref)) continue;
    const fn = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    if (object instanceof PDFStream) {
      walkDict(fn, (object as unknown as StreamLike).dict);
      continue;
    }
    const next = walkValue(fn, object);
    if (next !== object) ctx.assign(ref, next);
  }
  return count;
}
