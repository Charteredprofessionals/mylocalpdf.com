// attachments — document-level embedded files. ISO 32000-1 §7.9.6 (name
// trees), §7.11.3 (file specifications), §7.11.4 (embedded file streams).
//
// Task 56 session model: the store holds `AttachmentRecord[]` hydrated from
// the source document at open (origin:'source') plus everything the user adds
// (origin:'added'); Save applies the FULL list to the freshly rebuilt export
// document via applyAttachmentsToDoc(). Because exportModifiedPdf rebuilds
// the PDF (create + copyPages), the source catalog's /Names tree never
// survives on its own — re-embedding is the only persistence path, and a
// deleted record's EmbeddedFile stream is dropped naturally (never copied).
//
// Written trees are always FLAT (/Names array, no /Kids), byte-sorted by the
// UTF-16BE encoding of the key (§7.9.6 ordering), unique by key. EmbeddedFile
// streams are stored raw (no recompression: attachments are almost always
// already-compressed formats, and re-deflating would change Size semantics).
// Filespec per §7.11.3: /F (PDFDocEncoding text string, pdf-lib precedent),
// /UF (UTF-16BE + BOM hex string), /EF <</F ref /UF ref>>, /Desc, /Subtype
// (name object — pdf-lib escapes '/' as #2F automatically), /Params with
// /Size + local-timezone dates and deliberately NO /CheckSum (§7.11.4: the
// MD5 checksum is optional and we cannot honestly maintain it after edits).
//
// Digital-signature gate: hasDigitalSignatures() walks the structures that
// legally carry /ByteRange (catalog /Signatures, AcroForm /FT /Sig fields,
// page /Annots /FT /Sig, catalog /Perms /DocMDP). The UI must show a blocking
// warning before the FIRST attachment mutation on a signed document (mutating
// anything in a signed file invalidates its signatures).

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
  type PDFStream,
} from 'pdf-lib';
import { logAction } from './audit';
// S-03 — shared decompression ceilings: EmbeddedFile streams used to inflate
// through a raw DecompressionStream with NO output cap (zip-bomb class DoS on
// every open, since loadSourceAttachments runs automatically). Same helpers
// redact.ts/convert.ts use.
import { DecompressionLimitError, assertActualSize, inflateWithCeiling } from './limits';

/** Attachment records as held in the store (spec contract fields + payload). */
export interface AttachmentRecord {
  /** Store-generated id (added) or `src-<treeIndex>` (hydrated from source). */
  id: string;
  /** Display/file name — written to /UF (UTF-16BE) and /F (PDFDocEncoding). */
  name: string;
  /** File size in bytes (always exact for records we write). */
  size: number;
  /** MIME-ish subtype for /Subtype, e.g. "application/pdf"; null = unset. */
  subtype: string | null;
  description: string;
  /** Last-modified instant, ms epoch (written as /Params /ModDate, local TZ). */
  modified: number;
  /** Where the record came from — source hydration vs user add. */
  origin: 'source' | 'added';
  /** The embedded payload (persisted with the session like fileBytes). */
  bytes: Uint8Array;
  /** Only set when the source stream used a NON-Flate filter we cannot
   * inflate in-browser (LZW/RunLength/DCT): the payload stays raw encoded
   * bytes and this /Filter name is re-written at export. FlateDecode streams
   * are decompressed at parse time, so this stays null for them and for
   * files added in-session. */
  streamFilter?: string | null;
}

/** Hard per-file cap (same philosophy as limits.ts UNCOMPRESSED_CEIL_BYTES):
 * an attachment is persisted into IndexedDB next to fileBytes, so a runaway
 * embed would blow the session storage, not just memory. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024; // 100 MB

/* ------------------------------------------------------------------ */
/* low-level decode helpers                                            */
/* ------------------------------------------------------------------ */

/** Decode a PDF text string (PDFString or PDFHexString) to a JS string.
 * pdf-lib's decodeText handles UTF-16BE+BOM and PDFDocEncoding; malformed
 * bytes fall back to the raw escaped form rather than throwing. */
function textOf(obj: unknown): string | null {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    try {
      const t = obj.decodeText();
      if (typeof t === 'string') return t;
    } catch {
      /* fall through to asString */
    }
    try {
      return obj.asString();
    } catch {
      return null;
    }
  }
  return null;
}

/** Resolve an indirect reference one hop (pdf-lib lookup throws on free refs). */
function resolve(doc: PDFDocument, obj: unknown): unknown {
  if (obj instanceof PDFRef) {
    try {
      return doc.context.lookup(obj);
    } catch {
      return null;
    }
  }
  return obj;
}

/** Parse a PDF date string `D:YYYYMMDDHHmmSSOHH'mm'` (§7.9.4) to ms epoch.
 * Tolerates every shorter prefix (date-only is legal), both the Acrobat
 * `+HH'mm'` form and the colon `+HH:mm` form; null on garbage. */
export function parsePdfDate(s: string): number | null {
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([Zz+\-])(\d{2})?(?::?'?(\d{2})'?)?)?/.exec(
    s.trim(),
  );
  if (!m) return null;
  const [, Y, Mo, D, H, Mi, S, oh, ohm, omm] = m;
  const utc = Date.UTC(
    Number(Y),
    Number(Mo ?? '01') - 1,
    Number(D ?? '01'),
    Number(H ?? '00'),
    Number(Mi ?? '00'),
    Number(S ?? '00'),
  );
  if (!Number.isFinite(utc)) return null;
  // The PDF date is a local wall clock: interpret as UTC, then subtract the
  // stated offset to land on the true instant.
  let offsetMs = 0;
  if (oh && oh !== 'Z' && oh !== 'z' && ohm) {
    offsetMs = (Number(ohm) * 60 + Number(omm ?? '00')) * 60_000;
    if (oh === '-') offsetMs = -offsetMs;
  }
  return utc - offsetMs;
}

/** Format ms epoch as a PDF date in the LOCAL timezone (§7.9.4), e.g.
 * `D:20261119T…` — Acrobat-style `+HH'mm'` offset form. */
export function formatPdfDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const base =
    `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const tzMin = -d.getTimezoneOffset();
  if (tzMin === 0) return `${base}Z`;
  const sign = tzMin > 0 ? '+' : '-';
  const abs = Math.abs(tzMin);
  return `${base}${sign}${p(Math.floor(abs / 60))}'${p(abs % 60)}'`;
}

/* ------------------------------------------------------------------ */
/* name tree reading (§7.9.6) — flat /Names and recursive /Kids        */
/* ------------------------------------------------------------------ */

/** Collect (key, filespecRef) pairs from an EmbeddedFiles name-tree node,
 * recursing through /Kids so third-party /Kids-structured trees read flat. */
function collectTreeEntries(
  doc: PDFDocument,
  node: PDFDict,
  out: Array<{ key: string; ref: PDFRef | null }>,
  depth: number,
): void {
  if (depth > 16) return; // hostile nesting guard
  const names = resolve(doc, node.get(PDFName.of('Names')));
  if (names instanceof PDFArray) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      const key = textOf(resolve(doc, names.get(i)));
      const val = names.get(i + 1);
      out.push({ key: key ?? '', ref: val instanceof PDFRef ? val : null });
    }
  }
  const kids = resolve(doc, node.get(PDFName.of('Kids')));
  if (kids instanceof PDFArray) {
    for (let i = 0; i < kids.size(); i++) {
      const kid = resolve(doc, kids.get(i));
      if (kid instanceof PDFDict) collectTreeEntries(doc, kid, out, depth + 1);
    }
  }
}

/** Extract the EmbeddedFile stream payload for a Filespec dict. FlateDecode
 * streams are decompressed HERE (under the shared decompression ceiling — S-03)
 * so exported streams are always honest raw bytes with an exact /Params /Size.
 * Exotic filters (LZW, RunLength, DCT…) are kept encoded: the payload
 * round-trips byte-identical with its /Filter re-written. `name` is only used
 * for the audit row when a stream is refused (size cap / decompression bomb).
 * Returns null when the stream is missing/unreadable — never throws. */
async function streamInfoOf(
  doc: PDFDocument,
  filespec: PDFDict,
  name: string,
): Promise<{ bytes: Uint8Array; filter: string | null } | null> {
  const ef = resolve(doc, filespec.get(PDFName.of('EF')));
  if (!(ef instanceof PDFDict)) return null;
  const streamRef = (ef.get(PDFName.of('UF')) ?? ef.get(PDFName.of('F'))) as unknown;
  const stream = resolve(doc, streamRef);
  let contents: Uint8Array | null = null;
  let dict: PDFDict | null = null;
  if (stream instanceof PDFRawStream) {
    contents = stream.contents;
    dict = stream.dict;
  } else if (stream && typeof (stream as PDFStream).getContents === 'function') {
    try {
      contents = (stream as PDFStream).getContents();
    } catch {
      contents = null;
    }
    const d = (stream as { dict?: unknown }).dict;
    if (d instanceof PDFDict) dict = d;
  }
  if (!contents) return null;

  // S-03 — cap the raw stream BEFORE any copy/parse: a hostile /Length (or a
  // lying Flate stream) must be treated as unreadable, not materialized.
  // MAX_ATTACHMENT_BYTES is the honest ceiling — anything larger can neither
  // be persisted into the session nor re-embedded at export.
  if (contents.length > MAX_ATTACHMENT_BYTES) {
    logAction('attachment-stream-refused', name, `raw stream ${contents.length} B > ${MAX_ATTACHMENT_BYTES} B cap`);
    return null;
  }
  contents = contents.slice();

  // Single /Filter /FlateDecode (no DecodeParms) → inflate. Every other
  // filter shape is preserved verbatim via the returned filter name.
  if (dict) {
    const rawFilter = resolve(doc, dict.get(PDFName.of('Filter')));
    const decodeParms = resolve(doc, dict.get(PDFName.of('DecodeParms')));
    const filterName =
      rawFilter instanceof PDFName
        ? rawFilter.asString().replace(/^\//, '')
        : rawFilter instanceof PDFArray && rawFilter.size() === 1 && resolve(doc, rawFilter.get(0)) instanceof PDFName
          ? (resolve(doc, rawFilter.get(0)) as PDFName).asString().replace(/^\//, '')
          : null;
    const noParms = decodeParms === undefined || decodeParms === null;
    if (filterName === 'FlateDecode' && noParms) {
      try {
        const inflated = await inflateZlibBytes(contents);
        if (inflated) return { bytes: inflated, filter: null };
      } catch (error) {
        // S-03: a decompression BOMB is treated as unreadable (the existing
        // empty-bytes drop path — record stays visible, dropped at export) and
        // never thrown out of open. Corrupt (non-bomb) payloads keep the
        // encoded bytes + filter, matching the pre-ceiling behavior.
        if (error instanceof DecompressionLimitError) {
          logAction('attachment-stream-refused', name, 'decompression ceiling exceeded');
          return null;
        }
        /* fall through — keep encoded bytes + filter */
      }
    }
    return { bytes: contents, filter: filterName };
  }
  return { bytes: contents, filter: null };
}

/** Inflate a zlib-wrapped (RFC1950) FlateDecode payload through the shared
 * streaming ceiling (limits.ts — inflateWithCeiling caps the RUNNING output,
 * so a lying header cannot materialize the bomb; the ceiling is the per-file
 * attachment cap, since the result is persisted into IndexedDB next to
 * fileBytes). Null when the platform lacks DecompressionStream; a ceiling
 * breach throws DecompressionLimitError for streamInfoOf to map to the
 * unreadable-record path. */
async function inflateZlibBytes(data: Uint8Array): Promise<Uint8Array | null> {
  const inflated = await inflateWithCeiling(data, MAX_ATTACHMENT_BYTES);
  if (!inflated) return null; // no DecompressionStream on this engine
  // Belt-and-braces post-decode cap (same pattern as redact.ts's decode path).
  assertActualSize('embedded file stream', inflated.length, MAX_ATTACHMENT_BYTES);
  return inflated;
}

/* ------------------------------------------------------------------ */
/* parsing                                                             */
/* ------------------------------------------------------------------ */

/** Parsed source attachment (engine-level record before store hydration). */
export interface SourceAttachment {
  treeKey: string;
  name: string;
  size: number;
  subtype: string | null;
  description: string;
  modified: number | null;
  bytes: Uint8Array;
  /** Non-inflatable source /Filter name (see AttachmentRecord.streamFilter). */
  streamFilter: string | null;
}

/** Read every /EmbeddedFiles entry from the catalog name tree (flat + /Kids).
 * Returns [] for documents without attachments; a record with empty bytes
 * means the Filespec existed but its stream was unreadable (kept visible in
 * the UI with size 0, dropped at export). */
export async function parseSourceAttachments(doc: PDFDocument): Promise<SourceAttachment[]> {
  const out: SourceAttachment[] = [];
  let catalog: PDFDict;
  try {
    catalog = doc.catalog;
  } catch {
    return out;
  }
  const names = resolve(doc, catalog.get(PDFName.of('Names')));
  if (!(names instanceof PDFDict)) return out;
  const efTree = resolve(doc, names.get(PDFName.of('EmbeddedFiles')));
  if (!(efTree instanceof PDFDict)) return out;

  const entries: Array<{ key: string; ref: PDFRef | null }> = [];
  collectTreeEntries(doc, efTree, entries, 0);

  for (const entry of entries) {
    const filespec = entry.ref ? (resolve(doc, entry.ref) as unknown) : null;
    if (!(filespec instanceof PDFDict)) continue;
    const f = textOf(resolve(doc, filespec.get(PDFName.of('F'))));
    const uf = textOf(resolve(doc, filespec.get(PDFName.of('UF'))));
    const name = uf ?? f ?? entry.key;
    if (!name) continue;
    const streamInfo = await streamInfoOf(doc, filespec, name);
    const bytes = streamInfo?.bytes ?? null;
    const desc = textOf(resolve(doc, filespec.get(PDFName.of('Desc'))));
    const efDict = resolve(doc, filespec.get(PDFName.of('EF')));
    // §7.11.4: /Subtype AND /Params live on the EmbeddedFile STREAM dict (the
    // dict of the stream object, not the stream wrapper). asBytes() decodes
    // the #xx name escapes (asString() keeps '/application#2Fpdf' raw).
    const streamObj =
      efDict instanceof PDFDict
        ? resolve(doc, efDict.get(PDFName.of('UF')) ?? efDict.get(PDFName.of('F')))
        : null;
    const streamDict =
      streamObj instanceof PDFRawStream
        ? streamObj.dict
        : streamObj && typeof (streamObj as { dict?: unknown }).dict === 'object'
          ? ((streamObj as { dict?: unknown }).dict as unknown)
          : null;
    const subtypeOf = (dict: unknown): string | null => {
      if (!(dict instanceof PDFDict)) return null;
      const raw = resolve(doc, dict.get(PDFName.of('Subtype')));
      if (!(raw instanceof PDFName)) return null;
      try {
        return new TextDecoder('latin1').decode(raw.asBytes());
      } catch {
        return null;
      }
    };
    const subtype = subtypeOf(streamDict) ?? subtypeOf(filespec);
    // /Params: stream dict is the §7.11.4 home; Filespec-level accepted as a
    // lenient fallback (some third-party writers put it there).
    const paramsFrom =
      streamDict instanceof PDFDict && streamDict.get(PDFName.of('Params')) !== undefined
        ? streamDict
        : filespec;
    const params = resolve(doc, paramsFrom.get(PDFName.of('Params')));
    // /Size semantics (§7.11.4): the UNCOMPRESSED embedded file size. Flate
    // payloads were inflated above, so byte length is exact; for streams we
    // could not inflate, the original declared Size stays authoritative.
    let size = bytes?.length ?? 0;
    let modified: number | null = null;
    if (params instanceof PDFDict) {
      const sz = resolve(doc, params.get(PDFName.of('Size')));
      if (sz instanceof PDFNumber && sz.asNumber() > 0) size = sz.asNumber();
      const mod = textOf(resolve(doc, params.get(PDFName.of('ModDate'))));
      if (mod) modified = parsePdfDate(mod);
    }
    out.push({
      treeKey: entry.key,
      name,
      size,
      subtype,
      description: desc ?? '',
      modified,
      bytes: bytes ?? new Uint8Array(),
      streamFilter: streamInfo?.filter ?? null,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* digital-signature scan (blocking-warning gate)                      */
/* ------------------------------------------------------------------ */

function dictHasSigField(doc: PDFDocument, fieldDict: unknown, depth: number): boolean {
  if (depth > 16 || !(fieldDict instanceof PDFDict)) return false;
  const ft = resolve(doc, fieldDict.get(PDFName.of('FT')));
  if (ft instanceof PDFName && ft.asString() === '/Sig') return true;
  const kids = resolve(doc, fieldDict.get(PDFName.of('Kids')));
  if (kids instanceof PDFArray) {
    for (let i = 0; i < kids.size(); i++) {
      if (dictHasSigField(doc, resolve(doc, kids.get(i)), depth + 1)) return true;
    }
  }
  return false;
}

/** True when the document carries at least one digital signature structure
 * with a /ByteRange (AcroForm /FT /Sig fields, page /Annots /Sig widgets,
 * catalog /Signatures, or /Perms /DocMDP). Modifying attachments on such a
 * document invalidates the signatures → the UI gates the first mutation. */
export function hasDigitalSignatures(doc: PDFDocument): boolean {
  let catalog: PDFDict;
  try {
    catalog = doc.catalog;
  } catch {
    return false;
  }
  const resolveOf = (o: unknown) => resolve(doc, o);

  // 1. catalog /Signatures (document-level signature dict store)
  const sigs = resolveOf(catalog.get(PDFName.of('Signatures')));
  if (sigs instanceof PDFArray && sigs.size() > 0) return true;

  // 2. catalog /Perms /DocMDP (usage-rights signatures)
  const perms = resolveOf(catalog.get(PDFName.of('Perms')));
  if (perms instanceof PDFDict && perms.get(PDFName.of('DocMDP')) !== undefined) return true;

  // 3. AcroForm fields (+ Kids recursion)
  const acro = resolveOf(catalog.get(PDFName.of('AcroForm')));
  if (acro instanceof PDFDict) {
    const fields = resolveOf(acro.get(PDFName.of('Fields')));
    if (fields instanceof PDFArray) {
      for (let i = 0; i < fields.size(); i++) {
        if (dictHasSigField(doc, resolveOf(fields.get(i)), 0)) return true;
      }
    }
  }

  // 4. page /Annots with /FT /Sig (orphan signature widgets)
  try {
    for (const page of doc.getPages()) {
      const annots = resolveOf(page.node.get(PDFName.of('Annots')));
      if (!(annots instanceof PDFArray)) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = resolveOf(annots.get(i));
        if (!(annot instanceof PDFDict)) continue;
        const ft = resolveOf(annot.get(PDFName.of('FT')));
        if (ft instanceof PDFName && ft.asString() === '/Sig') return true;
        const s = resolveOf(annot.get(PDFName.of('S')));
        if (s instanceof PDFName && s.asString() === '/Signature') return true;
      }
    }
  } catch {
    /* unreadable pages → not a signature */
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* subtype helpers                                                     */
/* ------------------------------------------------------------------ */

const EXT_SUBTYPES: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  json: 'application/json',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
  gz: 'application/gzip',
  rar: 'application/vnd.rar',
  tar: 'application/x-tar',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  sig: 'application/octet-stream',
  p7s: 'application/pkcs7-signature',
  pfx: 'application/x-pkcs12',
};

/** MIME subtype for an attachment filename (dotless extension lookup,
 * defaulting to application/octet-stream — /Subtype is optional per spec). */
export function subtypeForName(name: string): string {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return EXT_SUBTYPES[ext] ?? 'application/octet-stream';
}

/** Browser MIME for downloads, derived from the /Subtype we store. */
export function mimeOfSubtype(subtype: string | null): string {
  if (!subtype || subtype === 'application/octet-stream') return 'application/octet-stream';
  return subtype;
}

/* ------------------------------------------------------------------ */
/* name-tree ordering (§7.9.6 — UTF-16BE byte order)                   */
/* ------------------------------------------------------------------ */

/** UTF-16BE bytes of a key (no BOM) — the §7.9.6 ordering alphabet. */
function utf16beBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out[i * 2] = code >> 8;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

function keyCompare(a: string, b: string): number {
  const ab = utf16beBytes(a);
  const bb = utf16beBytes(b);
  const len = Math.min(ab.length, bb.length);
  for (let i = 0; i < len; i++) {
    if (ab[i] !== bb[i]) return ab[i] - bb[i];
  }
  return ab.length - bb.length;
}

/* ------------------------------------------------------------------ */
/* export-side application                                             */
/* ------------------------------------------------------------------ */

export interface ApplyAttachmentsResult {
  embedded: number;
  dropped: number; // records whose bytes were empty/unreadable
  openOnLaunch: boolean;
}

/** Last apply result (export reporting — the savePdfNow toast uses it to
 * warn when a record had to be dropped). Follows the setLastRedactStats
 * pattern. */
let lastAttachmentApply: ApplyAttachmentsResult | null = null;
export function setLastAttachmentApply(stats: ApplyAttachmentsResult): void {
  lastAttachmentApply = stats;
}
export function getLastAttachmentApply(): ApplyAttachmentsResult | null {
  return lastAttachmentApply;
}

/** Write the session's attachment list into a rebuilt export document:
 * re-embed every record as an EmbeddedFile stream + Filespec, write the
 * flat byte-sorted unique /Names /EmbeddedFiles tree, and set /PageMode
 * /UseAttachments when requested. Runs on the TARGET document (fresh
 * context), never on the source. */
export function applyAttachmentsToDoc(
  doc: PDFDocument,
  records: AttachmentRecord[],
  openOnLaunch: boolean,
): ApplyAttachmentsResult {
  const catalog = doc.catalog;
  const context = doc.context;

  // /PageMode — set only for a real auto-open; remove otherwise (a rebuilt
  // document starts with no /Names tree, so UseAttachments on an empty tree
  // would make Acrobat show an empty attachments pane on launch).
  const wantOpen = openOnLaunch && records.length > 0;
  if (wantOpen) {
    catalog.set(PDFName.of('PageMode'), PDFName.of('UseAttachments'));
  } else {
    catalog.delete(PDFName.of('PageMode'));
  }

  // Find (or create) the catalog /Names dict; clean any stale /EmbeddedFiles.
  let namesDict = catalog.get(PDFName.of('Names'));
  if (!records.length) {
    if (namesDict instanceof PDFRef) {
      const resolved = resolve(doc, namesDict);
      if (resolved instanceof PDFDict) {
        resolved.delete(PDFName.of('EmbeddedFiles'));
        if (resolved.entries().length === 0) catalog.delete(PDFName.of('Names'));
      }
    }
    return { embedded: 0, dropped: 0, openOnLaunch: false };
  }

  // Build Filespec + EmbeddedFile stream per record; skip unreadable ones.
  const pairs: Array<{ key: string; ref: PDFRef }> = [];
  let dropped = 0;
  for (const rec of records) {
    if (!rec.bytes || rec.bytes.length === 0) {
      dropped++;
      continue;
    }
    const streamRef = context.nextRef();
    context.assign(
      streamRef,
      PDFRawStream.of(
        context.obj({
          Type: 'EmbeddedFile',
          // §7.11.4: the MIME name lives on the stream dict (/application#2Fpdf
          // — pdf-lib escapes the delimiter '/'). Filespec carries no /Subtype.
          ...(rec.subtype ? { Subtype: PDFName.of(rec.subtype) } : {}),
          // Exotic-filter round-trip: raw encoded bytes + original /Filter.
          ...(rec.streamFilter ? { Filter: PDFName.of(rec.streamFilter) } : {}),
          Params: context.obj({
            Size: rec.bytes.length,
            ModDate: PDFString.of(formatPdfDate(rec.modified || Date.now())),
            CreationDate: PDFString.of(formatPdfDate(rec.modified || Date.now())),
          }),
        }),
        rec.bytes,
      ),
    );

    const specRef = context.nextRef();
    context.assign(
      specRef,
      context.obj({
        Type: 'Filespec',
        F: PDFString.of(rec.name),
        UF: PDFHexString.fromText(rec.name),
        ...(rec.description ? { Desc: PDFString.of(rec.description) } : {}),
        AFRelationship: PDFName.of('Unspecified'),
        EF: context.obj({ F: streamRef, UF: streamRef }),
      }),
    );
    pairs.push({ key: rec.name, ref: specRef });
  }

  // §7.9.6: flat tree, keys sorted by UTF-16BE bytes, keys unique.
  const sorted = [...pairs].sort((a, b) => keyCompare(a.key, b.key));
  const namesArr = context.obj([]);
  for (const { key, ref } of sorted) {
    namesArr.push(key === key.replace(/[^\x20-\x7e]/g, '') ? PDFString.of(key) : PDFHexString.fromText(key));
    namesArr.push(ref);
  }
  const efTree = context.obj({ Names: namesArr });

  let namesResolved: PDFDict;
  if (namesDict instanceof PDFRef) {
    const resolved = resolve(doc, namesDict);
    if (resolved instanceof PDFDict) {
      namesResolved = resolved;
    } else {
      namesResolved = context.obj({});
      catalog.set(PDFName.of('Names'), namesResolved);
    }
  } else {
    namesResolved = context.obj({});
    catalog.set(PDFName.of('Names'), namesResolved);
  }
  namesResolved.set(PDFName.of('EmbeddedFiles'), efTree);

  if (dropped > 0) {
    logAction('attachment-apply', doc === null ? '' : 'export', `dropped:${dropped}`);
  }
  return { embedded: sorted.length, dropped, openOnLaunch: wantOpen };
}

/** Uniquify a filename against existing attachment names (case-insensitive,
 * extension-preserving): "report.pdf" vs "report.pdf" → "report (2).pdf". */
export function uniquifyName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}-${Date.now().toString(36)}${ext}`;
}
