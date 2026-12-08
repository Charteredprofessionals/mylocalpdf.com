// PDF digital signature embedding — attaches a CMS (adbe.pkcs7.detached)
// signature produced by the DSC engine to a PDF using a ByteRange signature
// dictionary. Task 74.
//
// Technique: pdf-lib (already in the dependency set) builds the signed object
// structure with a fixed-width ByteRange placeholder and a zero-filled
// /Contents hex placeholder; the saved bytes are then patched in place —
// real ByteRange offsets and the DER CMS — keeping byte lengths identical so
// the file layout (and xref) stays valid. No incremental rewrite needed.

import { PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber, PDFHexString, PDFString, PDFRawStream } from 'pdf-lib';
import { parsePkcs12, type P12Identity } from './pkcs12';
import { buildSignedDataAsync } from './cms';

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
}

export interface SignResult {
  bytes: Uint8Array;
  signerCN: string;
  signedAt: Date;
}

const CONTENTS_PLACEHOLDER_BYTES = 8192; // hex string length → 16384 chars
const BYTE_RANGE_PLACEHOLDER = '[ 0 9999999999 9999999999 9999999999 ]';

export class SignError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignError';
  }
}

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

/**
 * Sign a PDF with a DSC identity. `pdfBytes` are the ORIGINAL document bytes;
 * everything happens client-side. Returns the signed PDF bytes.
 */
export async function signPdfWithDsc(pdfBytes: Uint8Array, p12Bytes: Uint8Array, password: string, options: SignOptions = {}): Promise<SignResult> {
  const identity: P12Identity = await parsePkcs12(p12Bytes, password);
  return signPdfWithIdentity(pdfBytes, identity, options);
}

export async function signPdfWithIdentity(pdfBytes: Uint8Array, identity: P12Identity, options: SignOptions = {}): Promise<SignResult> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (e) {
    throw new SignError(`could not parse the PDF: ${e instanceof Error ? e.message : 'unknown error'}`);
  }
  if (doc.isEncrypted) {
    throw new SignError('encrypted PDFs cannot be signed — remove the password first (Rebuild decrypted)');
  }

  const saved0 = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const savedStr = byteString(saved0);
  if (savedStr.includes('/ByteRange')) {
    throw new SignError('this PDF already contains a digital signature — sign the original unsigned file');
  }

  const signingTime = new Date();
  const signerCN = asciiOnly(identity.cert.subjectCN) || 'DSC';
  const pageCount = doc.getPageCount();
  const visible = options.visible !== false;

  // ---- signature dictionary (created via context so pdf-lib registers it) ----
  const context = doc.context;
  const sigDict = context.obj({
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
  });
  const sigRef = context.register(sigDict);

  // ---- AcroForm: create or extend, register the signature field ----
  const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
  let acro: PDFDict | undefined;
  if (acroRef) {
    const looked = context.lookup(acroRef, PDFDict);
    if (looked) acro = looked;
  }
  if (!acro) {
    acro = context.obj({ Fields: context.obj([]) }) as PDFDict;
    doc.catalog.set(PDFName.of('AcroForm'), context.register(acro));
  }
  acro.set(PDFName.of('SigFlags'), PDFNumber.of(1));

  // ---- visible appearance stamp ----
  let appearanceRef = null;
  let pageRef = null;
  let rect = null;
  if (visible) {
    const pageIdx = Math.min(Math.max(options.page ?? pageCount, 1), pageCount) - 1;
    const page = doc.getPage(pageIdx);
    const { width: pw, height: ph } = page.getSize();
    const w = Math.min(options.width ?? 200, pw - 10);
    const h = Math.min(options.height ?? 64, ph - 10);
    const x = options.x ?? Math.max(pw - w - 24, 6);
    const y = options.y ?? Math.max(ph - h - 60, 6); // near the declaration block, above the footer
    rect = context.obj([PDFNumber.of(x), PDFNumber.of(y), PDFNumber.of(x + w), PDFNumber.of(y + h)]);
    pageRef = page.ref;

    const dateStr = signingTime.toLocaleString('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) + ' UTC';
    const lines = [
      `Digitally signed by ${signerCN}`,
      `Reason: ${asciiOnly(options.reason ?? 'Approval')}`,
      `Date: ${dateStr}`,
      `CN=${signerCN}`,
    ];
    // content stream is in LOCAL widget coordinates; the widget Rect maps the
    // BBox onto the page position
    const content = [
      'q',
      '0.7 w 0.45 0.45 0.45 RG 0.95 0.95 0.95 rg',
      `0 0 ${w} ${h} re B Q`,
      'q',
      `BT /Helv 7 Tf 0.1 0.1 0.1 rg`,
      `6 ${h - 14} Td 14 TL`,
      ...lines.map((l) => `(${pdfTextEscape(asciiOnly(l).slice(0, 60))}) Tj T*`),
      'ET',
      'Q',
    ].join('\n');
    const apDict = context.obj({
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Form'),
      BBox: context.obj([PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(w), PDFNumber.of(h)]),
      Resources: context.obj({
        Font: context.obj({
          Helv: context.obj({ Type: PDFName.of('Font'), Subtype: PDFName.of('Type1'), BaseFont: PDFName.of('Helvetica') }),
        }),
      }),
    });
    const stream = PDFRawStream.of(apDict, new TextEncoder().encode(content));
    appearanceRef = context.register(stream);
  }

  // ---- signature field / widget annotation ----
  const field = context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Widget'),
    FT: PDFName.of('Sig'),
    T: PDFString.of(`DSC-Signature-${Date.now()}`),
    V: sigRef,
    F: PDFNumber.of(4), // print
  });
  if (rect) field.set(PDFName.of('Rect'), rect);
  if (pageRef) field.set(PDFName.of('P'), pageRef);
  if (appearanceRef) field.set(PDFName.of('AP'), context.obj({ N: appearanceRef }));
  const fieldRef = context.register(field);

  // AcroForm.Fields += field
  const fields = acro.lookup(PDFName.of('Fields'), PDFArray);
  if (fields) {
    fields.push(fieldRef);
  } else {
    acro.set(PDFName.of('Fields'), context.obj([fieldRef]));
  }
  // page Annots += field
  if (pageRef) {
    const page = doc.getPage(Math.min(Math.max(options.page ?? pageCount, 1), pageCount) - 1);
    const annots = page.node.lookup(PDFName.of('Annots'), PDFArray);
    if (annots) {
      annots.push(fieldRef);
    } else {
      page.node.set(PDFName.of('Annots'), context.obj([fieldRef]));
    }
  }

  // ---- save and perform byte surgery ----
  const saved1 = new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  let str = byteString(saved1);

  const brIdx = str.indexOf('/ByteRange ' + BYTE_RANGE_PLACEHOLDER);
  if (brIdx < 0) throw new SignError('internal: ByteRange placeholder not found after save');
  const contentsKey = str.indexOf('/Contents <', brIdx);
  if (contentsKey < 0) throw new SignError('internal: /Contents placeholder not found after save');
  const hexStart = contentsKey + '/Contents '.length; // position of '<'
  const hexEnd = str.indexOf('>', hexStart);
  if (hexEnd < 0) throw new SignError('internal: /Contents hex terminator not found');
  const hexLen = hexEnd - hexStart - 1; // digits between < and >

  // patch ByteRange (same width: zero-padded 10-digit values, first stays 0)
  const a = hexStart;              // gap starts at '<' (inclusive)
  const b = hexEnd + 1;            // gap ends after '>' (exclusive)
  const c = saved1.length - b;
  const patchedRange = `/ByteRange [ 0 ${String(a).padStart(10, '0')} ${String(b).padStart(10, '0')} ${String(c).padStart(10, '0')} ]`;
  str = str.replace('/ByteRange ' + BYTE_RANGE_PLACEHOLDER, patchedRange);
  const bytes1 = stringBytes(str);

  // digest over the covered byte ranges (ByteRange is inside the signed region)
  const covered = concatRanges(bytes1, a, b);
  const messageDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', covered as BufferSource));

  const cms = await buildSignedDataAsync({
    cert: identity.cert,
    chain: identity.chain,
    key: identity.key,
    messageDigest,
    signingTime,
  });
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

  return { bytes: finalBytes, signerCN: identity.cert.subjectCN, signedAt: signingTime };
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
