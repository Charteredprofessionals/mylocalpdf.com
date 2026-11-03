// fileAccept — the file-input `accept` value, split out of convert.ts (Task 51).
// convert.ts pulls pdf-lib (its converters link it statically) and used to be
// statically imported by PdfEditorApp/WelcomeScreen JUST for OPEN_ACCEPT,
// dragging pdf-lib into the first-load bundle. This module is constants-only.

/** Extensions routed to the image pipeline (image → PDF, image replace). */
export const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'jpe', 'png', 'gif', 'bmp', 'webp', 'svg', 'avif', 'tif', 'tiff', 'heic', 'heif']);

/** accept="" value covering everything openFile can route (PDF + conversions). */
export const OPEN_ACCEPT = [
  '.pdf',
  ...IMAGE_EXTS,
  'txt', 'text', 'log', 'json', 'xml', 'md', 'markdown', 'csv', 'html', 'htm', 'rtf',
  'docx', 'odt', 'pptx', 'xlsx', 'ods',
].map((e) => `.${e}`).join(',');
