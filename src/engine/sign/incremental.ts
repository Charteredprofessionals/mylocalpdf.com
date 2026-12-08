// incremental.ts — PDF incremental-update revision builder for sequential
// DSC signing (Acrobat parity). Task 75.
//
// Adobe signs every document by APPENDING an incremental revision: the
// original bytes stay untouched byte-for-byte, and the new revision carries
// (a) re-emitted objects under their ORIGINAL object numbers (AcroForm,
// page, signature-field dicts), (b) brand-new objects (sig dict, widget,
// appearance), (c) a fresh xref section + trailer whose /Prev points at the
// previous xref. Readers resolve the newest entry per object number and fall
// back through the /Prev chain for everything else — so signatures from
// earlier revisions remain cryptographically intact (their ByteRange never
// covers the appended bytes).
//
// The new xref section uses partial subsections (one per contiguous run of
// updated object numbers) — exactly what Acrobat emits; every mainstream
// reader (Acrobat, poppler/NSS pdfsig, pdf.js, qpdf) accepts them, including
// chained after a PDF 1.5 cross-reference STREAM.

import { PDFDict, PDFRef } from 'pdf-lib';

/** Thrown for all sign-engine failures (re-exported from pdfsign). */
export class SignError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignError';
  }
}

export interface RevisionObject {
  num: number;
  gen: number;
  /** serialized body of a plain object (`<< … >>`, `[ … ]`, `null`, …) */
  body?: string;
  /** when set together with `stream`, `dict.toString()` is the stream dict */
  dict?: PDFDict;
  stream?: Uint8Array;
}

export interface AppendInput {
  /** the untouched original document bytes */
  original: Uint8Array;
  /** objects that make up the appended revision */
  objects: RevisionObject[];
  /** highest object number of the ORIGINAL document (parsed view) */
  parsedMax: number;
  /** /Size fallback read from the previous trailer (0 when unknown) */
  prevTrailerSize: number;
  /** object number of the document catalog */
  rootRef: PDFRef;
  /** /Info reference from the previous trailer, when present */
  infoRef?: PDFRef;
}

export interface AppendResult {
  bytes: Uint8Array;
  /** offsets of `<` and `>`+1 of the /Contents hex placeholder inside `bytes` */
  gapStart: number;
  gapEnd: number;
}

function pushString(out: number[], s: string) {
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
}

function pushBytes(out: number[], bytes: Uint8Array) {
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
}

/**
 * Locate the offset of the LAST xref section: the value of the last
 * `startxref` keyword. Scans the file tail (files may carry trailing junk).
 */
export function findLastStartXref(bytes: Uint8Array): number {
  const window = bytes.length > 16384 ? bytes.subarray(bytes.length - 16384) : bytes;
  let tail = '';
  for (let i = 0; i < window.length; i++) tail += String.fromCharCode(window[i]);
  const idx = tail.lastIndexOf('startxref');
  if (idx < 0) throw new SignError('not a signable PDF: no startxref found');
  const m = /startxref\s+(\d+)/.exec(tail.slice(idx));
  if (!m) throw new SignError('not a signable PDF: malformed startxref');
  const value = parseInt(m[1], 10);
  if (!Number.isFinite(value) || value <= 0 || value >= bytes.length) {
    throw new SignError('not a signable PDF: startxref points outside the file');
  }
  return value;
}

/** Read `/Size` (and the /Info target) from the trailer or xref-stream dict near `xrefOffset`. */
export function readTrailerHints(bytes: Uint8Array, xrefOffset: number): { size: number; infoRef?: PDFRef } {
  const window = bytes.subarray(xrefOffset, Math.min(bytes.length, xrefOffset + 4096));
  let text = '';
  for (let i = 0; i < window.length; i++) text += String.fromCharCode(window[i]);
  const sizeM = /\/Size\s+(\d+)/.exec(text);
  const infoM = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(text);
  return {
    size: sizeM ? parseInt(sizeM[1], 10) : 0,
    infoRef: infoM ? PDFRef.of(parseInt(infoM[1], 10), parseInt(infoM[2], 10)) : undefined,
  };
}

/** xref subsections — one per contiguous run of updated object numbers. */
function buildXrefSections(offsets: Map<number, { gen: number; offset: number }>): string {
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const n of nums) {
    const last = runs[runs.length - 1];
    if (last && n === last[last.length - 1] + 1) last.push(n);
    else runs.push([n]);
  }
  let out = 'xref\n';
  for (const run of runs) {
    out += `${run[0]} ${run.length}\n`;
    for (const n of run) {
      const e = offsets.get(n)!;
      // each entry is exactly 20 bytes: 10-digit offset, 5-digit gen, type, EOL
      out += `${String(e.offset).padStart(10, '0')} ${String(e.gen).padStart(5, '0')} n\r\n`;
    }
  }
  return out;
}

function byteStringFrom(bytes: Uint8Array): string {
  let s = '';
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return s;
}

/**
 * Assemble the appended revision: objects + xref + trailer + startxref.
 * Returns the complete signed-candidate bytes (original + appended) with the
 * /ByteRange and /Contents placeholders still in place.
 */
export function appendRevision(input: AppendInput): AppendResult {
  const { original, objects, parsedMax, prevTrailerSize, rootRef, infoRef } = input;
  if (objects.length === 0) throw new SignError('internal: empty revision');

  const prevXrefOffset = findLastStartXref(original);
  const out: number[] = [];
  let cursor = original.length; // running absolute offset of appended data
  const offsets = new Map<number, { gen: number; offset: number }>();

  let maxNum = Math.max(parsedMax, prevTrailerSize - 1);
  for (const obj of objects) {
    maxNum = Math.max(maxNum, obj.num);
    offsets.set(obj.num, { gen: obj.gen, offset: cursor });
    pushString(out, `${obj.num} ${obj.gen} obj\n`);
    if (obj.stream !== undefined && obj.dict !== undefined) {
      pushString(out, obj.dict.toString());
      pushString(out, '\nstream\n');
      pushBytes(out, obj.stream);
      pushString(out, '\nendstream\n');
    } else if (obj.body !== undefined) {
      pushString(out, obj.body);
      pushString(out, '\n');
    } else {
      throw new SignError(`internal: object ${obj.num} has no body`);
    }
    pushString(out, 'endobj\n');
    cursor = original.length + out.length;
  }

  const xrefStart = original.length + out.length;
  pushString(out, buildXrefSections(offsets));
  let trailer = `trailer\n<< /Size ${maxNum + 1} /Root ${rootRef.toString()}`;
  if (infoRef) trailer += ` /Info ${infoRef.toString()}`;
  trailer += ` /Prev ${prevXrefOffset} >>\n`;
  pushString(out, trailer);
  pushString(out, `startxref\n${xrefStart}\n%%EOF\n`);

  const appended = new Uint8Array(original.length + out.length);
  appended.set(original, 0);
  for (let i = 0; i < out.length; i++) appended[original.length + i] = out[i] & 0xff;

  // locate the /Contents hex placeholder of the NEW sig dict (inside the
  // appended region — the exact-placeholder search cannot hit an older sig)
  const text = byteStringFrom(appended.subarray(original.length));
  const brIdx = text.indexOf('/ByteRange [ 0 9999999999 9999999999 9999999999 ]');
  if (brIdx < 0) throw new SignError('internal: ByteRange placeholder missing in appended revision');
  const contentsIdx = text.indexOf('/Contents <', brIdx);
  if (contentsIdx < 0) throw new SignError('internal: /Contents placeholder missing in appended revision');
  const gapStart = original.length + contentsIdx + '/Contents '.length;
  const gapEnd = appended.indexOf(0x3e, gapStart) + 1; // first '>' after '<'
  if (gapEnd <= gapStart) throw new SignError('internal: /Contents terminator missing');
  return { bytes: appended, gapStart, gapEnd };
}

/** Serialize a mutated parsed dict for re-emission under its original number. */
export function serializeDictObject(num: number, gen: number, dict: PDFDict): RevisionObject {
  return { num, gen, body: dict.toString() };
}
