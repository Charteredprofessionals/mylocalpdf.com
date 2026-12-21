// PDF digital signature embedding — attaches a CMS (adbe.pkcs7.detached)
// signature produced by the DSC engine to a PDF using a ByteRange signature
// dictionary. Tasks 74–75.
//
// TWO SIGNING MODES (Acrobat parity, Task 75):
// - REWRITE — no prior signature: pdf-lib re-serializes the document with the
//   signature structure and fixed-width placeholders; the saved bytes are then
//   patched in place (real ByteRange + DER CMS) keeping byte lengths identical.
// - INCREMENTAL — the document already carries a signature: append an
//   incremental revision (see incremental.ts) exactly like Acrobat does, so
//   every earlier signature stays cryptographically valid. This enables the
//   MCA-style multi-signer flow (preparer → director → certifying authority).
//
// Both modes fill either a NEW widget field or an EXISTING (pre-placed, still
// unsigned) AcroForm signature field — the field's own /Rect defines where the
// visible stamp appears, which is what MCA/ROC forms expect.

import {
  PDFDocument,
  PDFName,
  PDFArray,
  PDFDict,
  PDFNumber,
  PDFHexString,
  PDFString,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import { parsePkcs12, type P12Identity } from './pkcs12';
import { buildSignedDataAsync, buildSignedDataExternalAsync } from './cms';
import type { CertInfo } from './cert';
import {
  SignError,
  appendRevision,
  serializeDictObject,
  findLastStartXref,
  readTrailerHints,
  type RevisionObject,
} from './incremental';

export { SignError };

export interface SignOptions {
  /** 1-based page number for the visible stamp (ignored when invisible) */
  page?: number;
  /** stamp position in PDF points from the bottom-left; defaults to bottom-right */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** show the visible signature stamp (default true) */
  visible?: boolean;
  reason?: string;
  location?: string;
  contact?: string;
  /** role line on the stamp (e.g. "Director") — MCA declaration style */
  designation?: string;
  /** object number of an existing UNSIGNED signature field to sign into */
  fieldRefNum?: number;
}

export interface ExistingSignature {
  name: string | null;
  /** formatted UTC time of the signature (from /M), when present */
  time: string | null;
  reason: string | null;
}

export interface SigFieldInfo {
  /** object number of the signature FIELD (parent when /Kids exist) */
  refNum: number;
  name: string;
  /** 1-based page the widget sits on (best effort) */
  page: number | null;
  rect: { x: number; y: number; w: number; h: number } | null;
  signed: boolean;
  hasKids: boolean;
}

export interface SignResult {
  bytes: Uint8Array;
  signerCN: string;
  signedAt: Date;
  mode: 'rewrite' | 'incremental';
  /** field name when an existing form field was signed */
  fieldSigned: string | null;
  /** signatures that were already on the document before this one */
  priorSignatures: ExistingSignature[];
}

const CONTENTS_PLACEHOLDER_BYTES = 8192; // hex string length → 16384 chars
const BYTE_RANGE_PLACEHOLDER = '/ByteRange [ 0 9999999999 9999999999 9999999999 ]';

// ---- small text/byte helpers ----

function asciiOnly(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, ' ');
}

/** Escape text for a PDF literal content stream string. */
function pdfTextEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function pdfDate(d: Date): string {
  const p = (x: number) => String(x).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Parse a PDF date string (D:YYYYMMDDHHmmSS…) into a Date, or null. */
function parsePdfDate(s: string): Date | null {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, se] = m;
  const utc = Date.UTC(+y, mo ? +mo - 1 : 0, d ? +d : 1, h ? +h : 0, mi ? +mi : 0, se ? +se : 0);
  return Number.isFinite(utc) ? new Date(utc) : null;
}

function formatUtc(d: Date): string {
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

/** Round-trip bytes → latin-1 string → bytes (byte-exact). */
function byteString(bytes: Uint8Array): string {
  let s = '';
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return s;
}

function stringBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function concatRanges(bytes: Uint8Array, gapStart: number, gapEnd: number): Uint8Array {
  const out = new Uint8Array(gapStart + (bytes.length - gapEnd));
  out.set(bytes.subarray(0, gapStart), 0);
  out.set(bytes.subarray(gapEnd), gapStart);
  return out;
}

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

// ---- shared signature-structure builders ----

interface StampOptions {
  reason?: string;
  location?: string;
  contact?: string;
  designation?: string;
}

function stampLines(signerCN: string, options: StampOptions, signingTime: Date): string[] {
  const lines = [`Digitally signed by ${signerCN}`];
  const designation = asciiOnly(options.designation ?? '').trim();
  const reason = asciiOnly(options.reason ?? '').trim();
  const location = asciiOnly(options.location ?? '').trim();
  if (designation) lines.push(`Designation: ${designation}`);
  if (reason) lines.push(`Reason: ${reason}`);
  lines.push(`Date: ${signingTime.toLocaleString('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC`);
  if (location) lines.push(`Location: ${location}`);
  return lines.map((l) => l.slice(0, 70));
}

function buildSigDict(context: PDFDocument['context'], signerCN: string, options: StampOptions, signingTime: Date): PDFDict {
  return context.obj({
    Type: PDFName.of('Sig'),
    Filter: PDFName.of('Adobe.PPKLite'),
    SubFilter: PDFName.of('adbe.pkcs7.detached'),
    ByteRange: (() => {
      const arr = PDFArray.withContext(context);
      arr.push(PDFNumber.of(0));
      arr.push(PDFNumber.of(9999999999));
      arr.push(PDFNumber.of(9999999999));
      arr.push(PDFNumber.of(9999999999));
      return arr;
    })(),
    Contents: PDFHexString.of('0'.repeat(CONTENTS_PLACEHOLDER_BYTES * 2)),
    M: PDFString.of(pdfDate(signingTime)),
    Name: PDFString.of(signerCN),
    Reason: PDFString.of(asciiOnly(options.reason ?? 'Approval')),
    Location: PDFString.of(asciiOnly(options.location ?? '')),
    ContactInfo: PDFString.of(asciiOnly(options.contact ?? '')),
  });
}

function buildAppearanceDictAndContent(
  context: PDFDocument['context'],
  w: number,
  h: number,
  lines: string[],
): { dict: PDFDict; content: Uint8Array } {
  // auto-fit: 10 pt leading per line inside the box, first baseline 12 from top
  const maxLines = Math.max(1, Math.floor((h - 12) / 10));
  const shown = lines.slice(0, maxLines);
  const content = [
    'q',
    '0.7 w 0.45 0.45 0.45 RG 0.95 0.95 0.95 rg',
    `0 0 ${w} ${h} re B Q`,
    'q',
    'BT /Helv 7 Tf 0.1 0.1 0.1 rg',
    `6 ${h - 12} Td 10 TL`,
    ...shown.map((l) => `(${pdfTextEscape(l)}) Tj T*`),
    'ET',
    'Q',
  ].join('\n');
  const dict = context.obj({
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Form'),
    BBox: context.obj([PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(w), PDFNumber.of(h)]),
    Resources: context.obj({
      Font: context.obj({
        Helv: context.obj({ Type: PDFName.of('Font'), Subtype: PDFName.of('Type1'), BaseFont: PDFName.of('Helvetica') }),
      }),
    }),
    Length: PDFNumber.of(content.length),
  });
  return { dict, content: stringBytes(content) };
}

interface FieldTarget {
  /** parent signature field dict + its ref */
  fieldDict: PDFDict;
  fieldRef: PDFRef;
  /** widget dict when the field carries /Kids (first kid) */
  widgetDict: PDFDict | null;
  widgetRef: PDFRef | null;
  name: string;
  rect: { x: number; y: number; w: number; h: number } | null;
}

function rectNumbers(arr: PDFArray): { x: number; y: number; w: number; h: number } | null {
  const vals: number[] = [];
  for (let i = 0; i < 4; i++) {
    const v = arr.lookupMaybe(i, PDFNumber);
    if (!v) return null;
    vals.push(v.asNumber());
  }
  return { x: vals[0], y: vals[1], w: Math.abs(vals[2] - vals[0]), h: Math.abs(vals[3] - vals[1]) };
}

// ---- AcroForm signature-field walking (shared by listing + filling) ----

interface SigFieldEntry {
  fieldDict: PDFDict;
  fieldRef: PDFRef;
  widgetDict: PDFDict | null;
  widgetRef: PDFRef | null;
  name: string | null;
  /** 1-based page of the widget (best effort) */
  page: number | null;
  rect: { x: number; y: number; w: number; h: number } | null;
  signed: boolean;
  hasKids: boolean;
  valueDict: PDFDict | null;
}

function decodePdfText(v: PDFString | PDFHexString | undefined): string | null {
  if (!v) return null;
  try {
    return v.decodeText();
  } catch {
    return null;
  }
}

function walkSignatureFields(doc: PDFDocument): SigFieldEntry[] {
  const out: SigFieldEntry[] = [];
  const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
  if (!acroRef) return out;
  const acro = doc.context.lookupMaybe(acroRef, PDFDict);
  if (!acro) return out;
  const fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!fields) return out;
  const pageRefs = doc.getPages().map((p) => p.ref);

  const readWidgetBits = (dict: PDFDict, entry: SigFieldEntry) => {
    if (!entry.rect) {
      const rectArr = dict.lookupMaybe(PDFName.of('Rect'), PDFArray);
      if (rectArr) entry.rect = rectNumbers(rectArr);
    }
    if (!entry.page) {
      const p = dict.get(PDFName.of('P'));
      if (p instanceof PDFRef) {
        const idx = pageRefs.findIndex((r) => r.objectNumber === p.objectNumber);
        if (idx >= 0) entry.page = idx + 1;
      }
    }
  };

  for (let i = 0; i < fields.size(); i++) {
    const ref = fields.get(i);
    if (!(ref instanceof PDFRef)) continue;
    const dict = doc.context.lookupMaybe(ref, PDFDict);
    if (!dict) continue;

    // signature type: on the field itself, or on a kid widget
    // (pdf-lib's PDFName.asString() keeps the leading '/')
    const isName = (v: unknown, name: string) => v instanceof PDFName && v.asString().replace(/^\//, '') === name;
    let isSig = false;
    const ft = dict.get(PDFName.of('FT'));
    if (isName(ft, 'Sig')) isSig = true;
    const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (!isSig && kids) {
      for (let k = 0; k < kids.size(); k++) {
        const kid = doc.context.lookupMaybe(kids.get(k), PDFDict);
        if (isName(kid?.get(PDFName.of('FT')), 'Sig')) {
          isSig = true;
          break;
        }
      }
    }
    if (!isSig) continue;

    const vDict = dict.lookupMaybe(PDFName.of('V'), PDFDict);
    const entry: SigFieldEntry = {
      fieldDict: dict,
      fieldRef: ref,
      widgetDict: null,
      widgetRef: null,
      name: decodePdfText(dict.lookupMaybe(PDFName.of('T'), PDFString, PDFHexString)),
      page: null,
      rect: null,
      signed: vDict !== undefined,
      hasKids: !!(kids && kids.size() > 0),
      valueDict: vDict ?? null,
    };
    if (kids && kids.size() > 0) {
      const kidRef = kids.get(0);
      if (kidRef instanceof PDFRef) {
        const kid = doc.context.lookupMaybe(kidRef, PDFDict);
        if (kid) {
          entry.widgetDict = kid;
          entry.widgetRef = kidRef;
          readWidgetBits(kid, entry);
        }
      }
    }
    readWidgetBits(dict, entry);
    out.push(entry);
  }
  return out;
}

function signatureOf(entry: SigFieldEntry): ExistingSignature {
  const v = entry.valueDict!;
  const m = decodePdfText(v.lookupMaybe(PDFName.of('M'), PDFString, PDFHexString));
  const parsed = m ? parsePdfDate(m) : null;
  return {
    name: decodePdfText(v.lookupMaybe(PDFName.of('Name'), PDFString, PDFHexString)) ?? entry.name,
    time: parsed ? formatUtc(parsed) : m,
    reason: decodePdfText(v.lookupMaybe(PDFName.of('Reason'), PDFString, PDFHexString)),
  };
}

// ---- public listing API (modal UI + result panel) ----

/** Enumerate the document's AcroForm signature fields (unsigned + signed). */
export async function listSignatureFields(pdfBytes: Uint8Array): Promise<SigFieldInfo[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return [];
  }
  if (doc.isEncrypted) return [];
  return walkSignatureFields(doc).map((e) => ({
    refNum: e.fieldRef.objectNumber,
    name: e.name || '(unnamed field)',
    page: e.page,
    rect: e.rect,
    signed: e.signed,
    hasKids: e.hasKids,
  }));
}

/** Enumerate signatures already on the document (for the signature panel). */
export async function listExistingSignatures(pdfBytes: Uint8Array): Promise<ExistingSignature[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return [];
  }
  if (doc.isEncrypted) return [];
  return walkSignatureFields(doc)
    .filter((e) => e.signed && e.valueDict)
    .map(signatureOf);
}

// ---- entry points ----

export async function signPdfWithDsc(pdfBytes: Uint8Array, p12Bytes: Uint8Array, password: string, options: SignOptions = {}): Promise<SignResult> {
  const identity: P12Identity = await parsePkcs12(p12Bytes, password);
  return signPdfWithIdentity(pdfBytes, identity, options);
}

export async function signPdfWithIdentity(pdfBytes: Uint8Array, identity: P12Identity, options: SignOptions = {}): Promise<SignResult> {
  return signPdfInternal(pdfBytes, {
    cert: identity.cert,
    buildCms: (messageDigest, signingTime) =>
      buildSignedDataAsync({ cert: identity.cert, chain: identity.chain, key: identity.key, messageDigest, signingTime }),
  }, options);
}

/** Task 91: sign with an EXTERNAL RSA key holder — a USB token (ePass2003 /
 *  ProxKey / mToken) reached through the local bridge app. The token never
 *  exports its private key: the callback receives SHA-256 over the DER
 *  signedAttrs (the only value that ever needs signing) and returns the raw
 *  RSA signature. The signing certificate comes from the bridge (the token's
 *  own cert slot), so the CMS and the visible stamp carry the real identity. */
export interface ExternalSignerIdentity {
  cert: CertInfo;
  chain: CertInfo[];
  /** signs SHA-256(signedAttrs DER) → raw RSA signature bytes */
  sign: (attrsDigest: Uint8Array) => Promise<Uint8Array>;
}

export async function signPdfWithExternalSigner(pdfBytes: Uint8Array, external: ExternalSignerIdentity, options: SignOptions = {}): Promise<SignResult> {
  return signPdfInternal(pdfBytes, {
    cert: external.cert,
    buildCms: (messageDigest, signingTime) =>
      buildSignedDataExternalAsync({ cert: external.cert, chain: external.chain, messageDigest, signingTime, sign: external.sign }),
  }, options);
}

interface SignerContext {
  cert: CertInfo;
  /** CMS SignedData builder over the ByteRange digest */
  buildCms: (messageDigest: Uint8Array, signingTime: Date) => Promise<Uint8Array>;
}

async function signPdfInternal(pdfBytes: Uint8Array, signer: SignerContext, options: SignOptions): Promise<SignResult> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (e) {
    throw new SignError(`could not parse the PDF: ${e instanceof Error ? e.message : 'unknown error'}`);
  }
  if (doc.isEncrypted) {
    throw new SignError('encrypted PDFs cannot be signed — remove the password first (Rebuild decrypted)');
  }

  const signingTime = new Date();
  const signerCN = asciiOnly(signer.cert.subjectCN) || 'DSC';
  const visible = options.visible !== false;
  const pageCount = doc.getPageCount();

  // ---- resolve the signing target (existing field vs new field) ----
  let target: FieldTarget | null = null;
  if (options.fieldRefNum !== undefined) {
    const found = walkSignatureFields(doc).find((e) => e.fieldRef.objectNumber === options.fieldRefNum);
    if (!found) throw new SignError('the selected signature field was not found in this document');
    if (found.signed) throw new SignError('that signature field is already signed');
    if (!found.rect) throw new SignError('the selected signature field has no position on the page');
    target = {
      fieldDict: found.fieldDict,
      fieldRef: found.fieldRef,
      widgetDict: found.widgetDict,
      widgetRef: found.widgetRef,
      name: found.name || 'Signature',
      rect: found.rect,
    };
  }

  const priorSignatures: ExistingSignature[] = walkSignatureFields(doc)
    .filter((e) => e.signed && e.valueDict)
    .map(signatureOf);

  const stampOpts: StampOptions = {
    reason: options.reason,
    location: options.location,
    contact: options.contact,
    designation: options.designation,
  };
  const lines = stampLines(signerCN, stampOpts, signingTime);

  const result = priorSignatures.length > 0
    ? await signIncremental(doc, pdfBytes, signer, options, target, visible, signerCN, stampOpts, lines, signingTime, pageCount)
    : await signRewrite(doc, signer, options, target, visible, signerCN, stampOpts, lines, signingTime, pageCount);

  return {
    bytes: result.bytes,
    signerCN: signer.cert.subjectCN,
    signedAt: signingTime,
    mode: result.mode,
    fieldSigned: target ? target.name : null,
    priorSignatures,
  };
}

// ---- mode 1: full rewrite (Task 74 path, extended with field-fill) ----

async function signRewrite(
  doc: PDFDocument,
  signer: SignerContext,
  options: SignOptions,
  target: FieldTarget | null,
  visible: boolean,
  signerCN: string,
  stampOpts: StampOptions,
  lines: string[],
  signingTime: Date,
  pageCount: number,
): Promise<{ bytes: Uint8Array; mode: 'rewrite' }> {
  const saved0 = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  if (byteString(saved0).includes('/ByteRange')) {
    throw new SignError('this PDF contains a signature structure that cannot be re-serialized safely');
  }

  const context = doc.context;
  const sigDict = buildSigDict(context, signerCN, stampOpts, signingTime);
  const sigRef = context.register(sigDict);

  // ---- visible appearance stamp ----
  let appearanceRef: PDFRef | null = null;
  let rectArr: PDFArray | null = null;
  let pageRef: PDFRef | null = null;
  if (visible) {
    let w: number;
    let h: number;
    let x: number;
    let y: number;
    if (target) {
      // the form's own field rect defines the stamp position
      w = target.rect!.w;
      h = target.rect!.h;
      x = target.rect!.x;
      y = target.rect!.y;
    } else {
      const pageIdx = Math.min(Math.max(options.page ?? pageCount, 1), pageCount) - 1;
      const page = doc.getPage(pageIdx);
      const { width: pw, height: ph } = page.getSize();
      w = Math.min(options.width ?? 200, pw - 10);
      h = Math.min(options.height ?? 64, ph - 10);
      x = options.x ?? Math.max(pw - w - 24, 6);
      y = options.y ?? Math.max(ph - h - 60, 6); // near the declaration block, above the footer
      pageRef = doc.getPage(pageIdx).ref;
    }
    rectArr = context.obj([PDFNumber.of(x), PDFNumber.of(y), PDFNumber.of(x + w), PDFNumber.of(y + h)]);
    const ap = buildAppearanceDictAndContent(context, w, h, lines);
    appearanceRef = context.register(PDFRawStream.of(ap.dict, ap.content));
  }

  if (target) {
    // fill the existing field: /V on the field, /AP on the widget (parent or kid)
    target.fieldDict.set(PDFName.of('V'), sigRef);
    const widget = target.widgetDict ?? target.fieldDict;
    if (visible && appearanceRef && rectArr) {
      widget.set(PDFName.of('AP'), context.obj({ N: appearanceRef }));
      if (!widget.get(PDFName.of('Rect'))) widget.set(PDFName.of('Rect'), rectArr);
      if (!widget.get(PDFName.of('F'))) widget.set(PDFName.of('F'), PDFNumber.of(4));
    }
  } else {
    // ---- new signature field / widget annotation ----
    const field = context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Widget'),
      FT: PDFName.of('Sig'),
      T: PDFString.of(`DSC-Signature-${Date.now()}`),
      V: sigRef,
      F: PDFNumber.of(4), // print
    });
    if (rectArr) field.set(PDFName.of('Rect'), rectArr);
    if (pageRef) field.set(PDFName.of('P'), pageRef);
    if (appearanceRef) field.set(PDFName.of('AP'), context.obj({ N: appearanceRef }));
    const fieldRef = context.register(field);

    // AcroForm: create or extend
    const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
    let acro: PDFDict | undefined;
    if (acroRef) acro = context.lookupMaybe(acroRef, PDFDict) ?? undefined;
    if (!acro) {
      acro = context.obj({ Fields: context.obj([]) }) as PDFDict;
      doc.catalog.set(PDFName.of('AcroForm'), context.register(acro));
    }
    acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
    const fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (fields) fields.push(fieldRef);
    else acro.set(PDFName.of('Fields'), context.obj([fieldRef]));

    if (pageRef) {
      const pageIdx = Math.min(Math.max(options.page ?? pageCount, 1), pageCount) - 1;
      const pageNode = doc.getPage(pageIdx).node;
      const annots = pageNode.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots) annots.push(fieldRef);
      else pageNode.set(PDFName.of('Annots'), context.obj([fieldRef]));
    }
  }

  // ---- save and perform byte surgery ----
  const saved1 = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const bytes = await finalizeSignature(saved1, (md) => signer.buildCms(md, signingTime));
  return { bytes, mode: 'rewrite' };
}

// ---- mode 2: incremental revision append (Acrobat sequential signing) ----

async function signIncremental(
  doc: PDFDocument,
  pdfBytes: Uint8Array,
  signer: SignerContext,
  options: SignOptions,
  target: FieldTarget | null,
  visible: boolean,
  signerCN: string,
  stampOpts: StampOptions,
  lines: string[],
  signingTime: Date,
  pageCount: number,
): Promise<{ bytes: Uint8Array; mode: 'incremental' }> {
  const context = doc.context;
  const rootRef = doc.context.trailerInfo.Root;
  if (!(rootRef instanceof PDFRef)) {
    throw new SignError('not a signable PDF: catalog reference missing');
  }

  const prevXrefOffset = findLastStartXref(pdfBytes);
  const hints = readTrailerHints(pdfBytes, prevXrefOffset);

  // object-number bookkeeping over the parsed document
  const genMap = new Map<number, number>();
  let parsedMax = 0;
  for (const [r] of context.enumerateIndirectObjects()) {
    parsedMax = Math.max(parsedMax, r.objectNumber);
    genMap.set(r.objectNumber, r.generationNumber);
  }
  const genOf = (num: number): number => genMap.get(num) ?? 0;
  const nextNum = { value: Math.max(parsedMax, hints.size - 1) + 1 };

  const sigRef = PDFRef.of(nextNum.value++, 0);
  const apRef = visible ? PDFRef.of(nextNum.value++, 0) : null;

  const objects: RevisionObject[] = [];

  // signature dictionary
  const sigDict = buildSigDict(context, signerCN, stampOpts, signingTime);
  objects.push({ num: sigRef.objectNumber, gen: 0, body: sigDict.toString() });

  // appearance stream (rect comes from the field, or from the placement)
  let placement: { x: number; y: number; w: number; h: number } | null = null;
  let pageIdx = -1;
  if (!target) {
    pageIdx = Math.min(Math.max(options.page ?? pageCount, 1), pageCount) - 1;
  }
  if (visible && apRef) {
    if (target) {
      placement = target.rect!;
    } else {
      const page = doc.getPage(pageIdx);
      const { width: pw, height: ph } = page.getSize();
      const w = Math.min(options.width ?? 200, pw - 10);
      const h = Math.min(options.height ?? 64, ph - 10);
      placement = {
        x: options.x ?? Math.max(pw - w - 24, 6),
        y: options.y ?? Math.max(ph - h - 60, 6),
        w,
        h,
      };
    }
    const ap = buildAppearanceDictAndContent(context, placement.w, placement.h, lines);
    objects.push({ num: apRef.objectNumber, gen: 0, dict: ap.dict, stream: ap.content });
  }

  if (target) {
    // fill the existing field — re-emit parent (with /V) + widget (with /AP)
    target.fieldDict.set(PDFName.of('V'), sigRef);
    if (visible && apRef && placement) {
      const widget = target.widgetDict ?? target.fieldDict;
      widget.set(PDFName.of('AP'), context.obj({ N: apRef }));
      if (!widget.get(PDFName.of('Rect'))) {
        widget.set(
          PDFName.of('Rect'),
          context.obj([PDFNumber.of(placement.x), PDFNumber.of(placement.y), PDFNumber.of(placement.x + placement.w), PDFNumber.of(placement.y + placement.h)]),
        );
      }
      if (!widget.get(PDFName.of('F'))) widget.set(PDFName.of('F'), PDFNumber.of(4));
    }
    objects.push(serializeDictObject(target.fieldRef.objectNumber, genOf(target.fieldRef.objectNumber), target.fieldDict));
    if (target.widgetRef && target.widgetDict) {
      objects.push(serializeDictObject(target.widgetRef.objectNumber, genOf(target.widgetRef.objectNumber), target.widgetDict));
    }
  } else {
    // new widget field
    const fieldRef = PDFRef.of(nextNum.value++, 0);
    const field = context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Widget'),
      FT: PDFName.of('Sig'),
      T: PDFString.of(`DSC-Signature-${Date.now()}`),
      V: sigRef,
      F: PDFNumber.of(4),
    });
    if (visible && apRef && placement) {
      field.set(
        PDFName.of('Rect'),
        context.obj([PDFNumber.of(placement.x), PDFNumber.of(placement.y), PDFNumber.of(placement.x + placement.w), PDFNumber.of(placement.y + placement.h)]),
      );
      field.set(PDFName.of('P'), doc.getPage(pageIdx).ref);
      field.set(PDFName.of('AP'), context.obj({ N: apRef }));
    }
    objects.push({ num: fieldRef.objectNumber, gen: 0, body: field.toString() });

    // AcroForm: SigFlags + Fields; page: Annots
    const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
    if (acroRef instanceof PDFRef) {
      const acro = context.lookup(acroRef, PDFDict);
      acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
      const fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
      if (fields) fields.push(fieldRef);
      else acro.set(PDFName.of('Fields'), context.obj([fieldRef]));
      objects.push(serializeDictObject(acroRef.objectNumber, genOf(acroRef.objectNumber), acro));
    } else if (acroRef instanceof PDFDict) {
      // AcroForm is inline in the catalog — re-emit the catalog itself
      acroRef.set(PDFName.of('SigFlags'), PDFNumber.of(3));
      const fields = acroRef.lookupMaybe(PDFName.of('Fields'), PDFArray);
      if (fields) fields.push(fieldRef);
      else acroRef.set(PDFName.of('Fields'), context.obj([fieldRef]));
      objects.push(serializeDictObject(rootRef.objectNumber, genOf(rootRef.objectNumber), doc.catalog));
    } else {
      // no AcroForm at all: create one (indirect) + re-emit the catalog
      const acro = context.obj({ SigFlags: PDFNumber.of(3), Fields: context.obj([fieldRef]) }) as PDFDict;
      const acroRefNew = context.register(acro);
      doc.catalog.set(PDFName.of('AcroForm'), acroRefNew);
      objects.push(serializeDictObject(acroRefNew.objectNumber, genOf(acroRefNew.objectNumber), acro));
      objects.push(serializeDictObject(rootRef.objectNumber, genOf(rootRef.objectNumber), doc.catalog));
    }

    // page Annots += field (only when the widget is placed on a page)
    if (visible && apRef && placement) {
      const pageNode = doc.getPage(pageIdx).node;
      const pageRef = doc.getPage(pageIdx).ref;
      const annots = pageNode.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots) annots.push(fieldRef);
      else pageNode.set(PDFName.of('Annots'), context.obj([fieldRef]));
      objects.push(serializeDictObject(pageRef.objectNumber, genOf(pageRef.objectNumber), pageNode));
    }
  }

  // SigFlags must carry AppendOnly even when only filling an existing field
  const acroRefAny = doc.catalog.get(PDFName.of('AcroForm'));
  if (acroRefAny instanceof PDFRef) {
    const acro = context.lookupMaybe(acroRefAny, PDFDict);
    if (acro && acro.get(PDFName.of('SigFlags')) === undefined) {
      acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
      objects.push(serializeDictObject(acroRefAny.objectNumber, genOf(acroRefAny.objectNumber), acro));
    }
  }

  const appended = appendRevision({
    original: pdfBytes,
    objects,
    parsedMax,
    prevTrailerSize: hints.size,
    rootRef,
    infoRef: hints.infoRef,
  });
  const bytes = await finalizeSignature(appended.bytes, (md) => signer.buildCms(md, signingTime));
  return { bytes, mode: 'incremental' };
}

// ---- shared byte surgery: ByteRange + Contents placeholders → real values ----

async function finalizeSignature(bytes: Uint8Array, buildCms: (messageDigest: Uint8Array) => Promise<Uint8Array>): Promise<Uint8Array> {
  let str = byteString(bytes);
  const brIdx = str.indexOf(BYTE_RANGE_PLACEHOLDER);
  if (brIdx < 0) throw new SignError('internal: ByteRange placeholder not found after save');
  const contentsKey = str.indexOf('/Contents <', brIdx);
  if (contentsKey < 0) throw new SignError('internal: /Contents placeholder not found after save');
  const hexStart = contentsKey + '/Contents '.length; // position of '<'
  const hexEnd = str.indexOf('>', hexStart);
  if (hexEnd < 0) throw new SignError('internal: /Contents hex terminator not found');
  const hexLen = hexEnd - hexStart - 1;

  // patch ByteRange (same width: zero-padded 10-digit values, first stays 0)
  const a = hexStart;              // gap starts at '<' (inclusive)
  const b = hexEnd + 1;            // gap ends after '>' (exclusive)
  const c = bytes.length - b;
  const patchedRange = `/ByteRange [ 0 ${String(a).padStart(10, '0')} ${String(b).padStart(10, '0')} ${String(c).padStart(10, '0')} ]`;
  str = str.replace(BYTE_RANGE_PLACEHOLDER, patchedRange);
  const bytes1 = stringBytes(str);
  if (bytes1.length !== bytes.length) throw new SignError('internal: ByteRange patch changed file length');

  // digest over the covered byte ranges (ByteRange is inside the signed region)
  const covered = concatRanges(bytes1, a, b);
  const messageDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', covered as BufferSource));

  const cms = await buildCms(messageDigest);
  const cmsHex = toHex(cms);
  if (cmsHex.length > hexLen) {
    throw new SignError(`signature too large for the reserved space (${cmsHex.length} > ${hexLen})`);
  }
  const filled = cmsHex + '0'.repeat(hexLen - cmsHex.length);

  // patch Contents (same width)
  const before = str.slice(0, hexStart + 1);
  const after = str.slice(hexEnd);
  const finalStr = before + filled + after;
  const finalBytes = stringBytes(finalStr);
  if (finalBytes.length !== bytes1.length) throw new SignError('internal: byte surgery changed file length');
  return finalBytes;
}
