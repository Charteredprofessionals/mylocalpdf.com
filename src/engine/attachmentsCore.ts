// attachmentsCore — pure, dependency-free helpers + shared types for the
// document-level attachments feature (worklog Task 58 / v3.9.0).
//
// WHY THIS FILE EXISTS: the attachment engine (attachments.ts) statically
// imports pdf-lib, which must stay OUT of the first-load graph (invariant:
// pdf-lib loads lazily on first export/convert). The store layer needs only
// name sanitizing/dedupe + the draft TYPE — those live here so the store
// never pulls pdf-lib. Anything that touches PDF objects goes in
// attachments.ts and is reached via dynamic import.

export interface AttachmentDraft {
  /** Stable id for UI selection. Catalog items: `cat:<key>`; new: `new:<n>`. */
  id: string;
  /** The name-tree key — also the user-visible file name. */
  name: string;
  /** MIME type for /Subtype ("" = omit the key). */
  mime: string;
  /** Optional /Desc text. */
  description: string;
  /** Uncompressed byte size (/Params /Size). */
  size: number;
  /** File modification date (/Params /ModDate), null = omit. */
  modified: Date | null;
  /** Where the content comes from at export time. */
  origin: 'catalog' | 'new';
  /** The name-tree key this item had when read (catalog items). */
  catalogKey?: string;
  /** Raw bytes — REQUIRED for `new`, ignored for `catalog` (read at export). */
  bytes?: Uint8Array;
}

export interface AttachmentsExportPlan {
  items: AttachmentDraft[];
  /** /Root /PageMode /UseAttachments — external viewers open the panel. */
  openOnLaunch: boolean;
}

/** Record of one existing catalog attachment (read side). */
export interface CatalogAttachment {
  id: string;
  /** Exact name-tree key as stored. */
  key: string;
  name: string;
  description: string;
  size: number;
  mime: string;
  modified: Date | null;
}

/** PDF date `D:YYYYMMDDHHmmSSOHH'mm'` from a Date (LOCAL offset, as stored). */
export function formatPdfDate(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const base = `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const offsetMin = -d.getTimezoneOffset();
  if (offsetMin === 0) return `${base}Z`;
  const sign = offsetMin > 0 ? '+' : '-';
  const oh = p(Math.floor(Math.abs(offsetMin) / 60));
  const om = p(Math.abs(offsetMin) % 60);
  return `${base}${sign}${oh}'${om}'`;
}

/** Parse the several shapes Acrobat and friends emit. null = absent/garbage. */
export function parsePdfDate(raw: string | undefined | null): Date | null {
  if (!raw) return null;
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([+Z-])(\d{2})?'?(\d{2})?'?)?/.exec(raw.trim());
  if (!m) return null;
  const [, Y, Mo, D, H, Mi, S, sign, offH, offM] = m;
  const utc = Date.UTC(
    Number(Y), Number(Mo ?? '01') - 1, Number(D ?? '01'),
    Number(H ?? '00'), Number(Mi ?? '00'), Number(S ?? '00'),
  );
  if (sign && sign !== 'Z' && offH) {
    // stored wall time minus its offset = UTC instant
    const off = (Number(offH) * 60 + Number(offM ?? '00')) * (sign === '-' ? -1 : 1);
    return new Date(utc - off * 60_000);
  }
  if (sign === 'Z') return new Date(utc);
  // no timezone marker — treat as local wall time (Acrobat's common case)
  return new Date(Number(Y), Number(Mo ?? '01') - 1, Number(D ?? '01'), Number(H ?? '00'), Number(Mi ?? '00'), Number(S ?? '00'));
}

/** Strip path traversal/separators/control chars; collapse whitespace; cap length. */
export function sanitizeAttachmentName(raw: string): string {
  let n = String(raw ?? '');
  n = n.replace(/[\u0000-\u001f\u007f]/g, '');
  n = n.replace(/^(?:\.{1,2}[\\/])+/, '');      // leading ../ and ..\
  n = n.replace(/[\\/]+/g, '-');                 // separators → dash (no paths)
  n = n.replace(/\.{3,}/g, '..');                // ... → ..
  n = n.trim().replace(/\s+/g, ' ');
  if (!n || n === '.' || n === '..') n = 'file';
  return n.slice(0, 180);
}

/** Uniqueness: `report.xlsx` → `report (1).xlsx` before the FIRST extension. */
export function dedupeAttachmentName(taken: Iterable<string>, wanted: string): string {
  const set = new Set(taken);
  if (!set.has(wanted)) return wanted;
  const dot = wanted.lastIndexOf('.');
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted;
  const ext = dot > 0 ? wanted.slice(dot) : '';
  for (let i = 1; i < 10_000; i++) {
    const cand = `${stem} (${i})${ext}`;
    if (!set.has(cand)) return cand;
  }
  return `${stem} (${Date.now()})${ext}`;
}

/** `application#2Fpdf` → `application/pdf` (read side). */
export function unescapePdfName(raw: string): string {
  return raw.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** `application/pdf` → `application#2Fpdf` (write side — solidus MUST be escaped). */
export function escapePdfName(raw: string): string {
  return raw
    .replace(/([#()<>[\]{}%])/g, (_, c) => `#${c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`)
    .replace(/\//g, '#2F');
}
