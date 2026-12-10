// attachmentMeta — pdf-lib-free attachment metadata helpers.
// SPLIT from attachments.ts (perf cross-check of the Lighthouse audit,
// 2026-12-10): the zustand store statically links state/attachmentActions,
// which needs only these constants/strings — but attachments.ts
// top-level-imports pdf-lib (whose own dependency graph carries pako), so the
// whole pdf-lib+pako graph (~434 KB minified) rode into the first-load bundle
// before the user does anything. This module has ZERO imports, so the
// store → attachmentActions path stays light; the pdf-lib-side consumers
// (modals, exportActions, rasterize, export worker) keep importing
// attachments.ts, which re-exports everything defined here. No behavior
// change — the definitions moved verbatim.

/** Extension → embedded-file /Subtype (pragmatic MIME map; dotless names
 * fall through to application/octet-stream in subtypeForName). */
export const EXT_SUBTYPES: Record<string, string> = {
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

/** Hard per-file cap (same philosophy as limits.ts UNCOMPRESSED_CEIL_BYTES):
 * an attachment is persisted into IndexedDB next to fileBytes, so a runaway
 * embed would blow the session storage, not just memory. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024; // 100 MB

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
