// convertRoute — open-file routing table, split out of convert.ts (Task 51).
// convert.ts links pdf-lib (its converters need it); the STORE's open flow only
// needs `routeForFileName`, so keeping this table in its own constants-only
// module keeps pdf-lib out of the first-load bundle.

export type ConvertRoute =
  | 'pdf'
  | 'image'
  | 'text'
  | 'markdown'
  | 'csv'
  | 'html'
  | 'rtf'
  | 'docx'
  | 'odt'
  | 'pptx'
  | 'xlsx'
  | 'ods'
  | null;

export const ROUTE_BY_EXT: Record<string, Exclude<ConvertRoute, null>> = {
  pdf: 'pdf',
  // images
  jpg: 'image', jpeg: 'image', jpe: 'image', png: 'image', gif: 'image',
  bmp: 'image', webp: 'image', svg: 'image', avif: 'image',
  tif: 'image', tiff: 'image', heic: 'image', heif: 'image',
  // plain text / code
  txt: 'text', text: 'text', log: 'text', json: 'text', xml: 'text',
  md: 'markdown', markdown: 'markdown',
  csv: 'csv',
  html: 'html', htm: 'html',
  rtf: 'rtf',
  // Office / OpenDocument XML containers
  docx: 'docx', odt: 'odt', pptx: 'pptx', xlsx: 'xlsx', ods: 'ods',
};

/** "file.tar.gz" -> "gz" (lowercased). */
export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function routeForFileName(name: string): ConvertRoute {
  return ROUTE_BY_EXT[extOf(name)] ?? null;
}
