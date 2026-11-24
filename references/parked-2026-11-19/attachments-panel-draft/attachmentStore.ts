// attachmentStore — dependency-free attachment primitives (Task 56).
// Deliberately pdf-lib-free: the zustand core (storeCore.ts partialize) and
// the store facade import the registry STATICALLY, and any pdf-lib import
// here would drag the whole export engine into the first-load bundle
// (Task 51 lesson — see documentActions' convertRoute note).
//
// Owns: public shapes, size ceilings, the session byte registry, PDF name
// escaping and PDF date-string codecs (ISO 32000-1 §7.3.5, §7.9.4).

/** JSON-safe attachment metadata — exactly the UI contract (Task 56 API). */
export interface AttachmentRecord {
  /** Stable session id (store.uid) — NOT a PDF object id. */
  id: string;
  /** File name — from /UF (UTF-16BE) when present, else /F (PDFDocEncoding). */
  name: string;
  /** Uncompressed byte size of the embedded payload. */
  size: number;
  /** MIME-ish /Subtype of the EmbeddedFile stream ('' when absent). */
  subtype: string;
  /** /Desc text ('' when absent). */
  description: string;
  /** /Params /ModDate rendered as a locale string ('' when absent). */
  modified: string;
}

/** A record plus its raw payload bytes (registry side, never persisted as JSON). */
export interface AttachmentFile extends AttachmentRecord {
  bytes: Uint8Array;
}

/** What the exporter consumes — records + resolved bytes. */
export interface AttachmentExportItem {
  name: string;
  subtype: string;
  description: string;
  /** ISO string, PDF date string or '' — written as Params.ModDate when parseable. */
  modified: string;
  bytes: Uint8Array;
}

// ---- limits (mirrors the image ceiling; a self-DoS guard, not a product cap
// — a hostile /Params /Size or lying /Length must not OOM the tab) ----

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 100 * 1024 * 1024;

// ---- byte registry (session-scoped, like ttfBytesCache in pdfExporter) ----

const attachmentBytes = new Map<string, Uint8Array>();

export function setAttachmentBytes(id: string, bytes: Uint8Array): void {
  attachmentBytes.set(id, bytes);
}

export function getAttachmentBytes(id: string): Uint8Array | undefined {
  return attachmentBytes.get(id);
}

export function dropAttachmentBytes(id: string): void {
  attachmentBytes.delete(id);
}

export function totalAttachmentBytes(): number {
  let sum = 0;
  for (const b of attachmentBytes.values()) sum += b.byteLength;
  return sum;
}

export function clearAttachmentRegistry(): void {
  attachmentBytes.clear();
}

/** Re-arm the registry after a session restore (records ride PersistedState). */
export function restoreAttachmentBytes(files: Array<{ id: string; bytes: Uint8Array }>): void {
  attachmentBytes.clear();
  for (const f of files) attachmentBytes.set(f.id, f.bytes);
}

export function registrySnapshot(): Array<{ id: string; bytes: Uint8Array }> {
  return [...attachmentBytes.entries()].map(([id, bytes]) => ({ id, bytes }));
}

// ---- PDF name escaping (§7.3.5 regular names) ----

const NAME_ESCAPE_RE = /[^!-'*->@-~]/g; // everything outside the regular-name set → #xx
const NAME_UNESCAPE_RE = /#([0-9A-Fa-f]{2})/g;

/** Escape a string as a PDF regular name token body: every byte outside the
 * regular set becomes #HH. `application/pdf` → `application#2Fpdf`. */
export function escapePdfName(name: string): string {
  return name.replace(NAME_ESCAPE_RE, (ch) =>
    `#${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

/** Reverse of escapePdfName — used on the READ path (pdf-lib keeps the raw
 * token, it does not unescape for us). */
export function unescapePdfName(token: string): string {
  return token.replace(NAME_UNESCAPE_RE, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16)));
}

// ---- PDF date strings (§7.9.4) ----

/**
 * Parse a PDF date string (`D:YYYYMMDDHHmmSSOHH'mm'`) to a JS Date.
 * pdf-lib has no public PDFDateString — hand-rolled, tolerant: missing
 * components default to their minimum; timezone offset applied when present.
 * Returns null for absent/unparseable input (never throws).
 */
export function parsePdfDateString(raw: string): Date | null {
  if (!raw) return null;
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([+\-Z])(\d{1,2})'?(\d{2})?)?/.exec(raw.trim());
  if (!m) return null;
  const [, Y, Mo, D, H, Mi, S, oh, ohh, omm] = m;
  const utc = Date.UTC(
    Number(Y),
    Number(Mo ?? '01') - 1,
    Number(D ?? '01'),
    Number(H ?? '00'),
    Number(Mi ?? '00'),
    Number(S ?? '00'),
  );
  let date = new Date(utc);
  if (oh && oh !== 'Z') {
    const sign = oh === '-' ? -1 : 1;
    const offMin = sign * (Number(ohh ?? '0') * 60 + Number(omm ?? '0'));
    date = new Date(utc - offMin * 60_000);
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Format a Date as a PDF date string in LOCAL time (Acrobat convention). */
export function toPdfDateString(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const mo = p(date.getMonth() + 1);
  const d = p(date.getDate());
  const h = p(date.getHours());
  const mi = p(date.getMinutes());
  const s = p(date.getSeconds());
  const offMin = -date.getTimezoneOffset();
  const sign = offMin < 0 ? '-' : '+';
  const abs = Math.abs(offMin);
  const ohh = p(Math.floor(abs / 60));
  const omm = p(abs % 60);
  return `D:${y}${mo}${d}${h}${mi}${s}${sign}${ohh}'${omm}'`;
}

/** Parse an ISO / PDF-date string, or fall back to `new Date()`. */
export function safeDate(value: string): Date {
  const pdf = parsePdfDateString(value);
  if (pdf) return pdf;
  const iso = new Date(value);
  return Number.isNaN(iso.getTime()) ? new Date() : iso;
}
