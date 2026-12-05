// Shared WinAnsi sanitation for Standard-14 pdf-lib text — the reference
// engines (upload/engine_extracted) call this before every drawText so
// smart quotes, dashes, bullets and exotic Unicode can never throw
// "WinAnsi cannot encode" during conversion.

export function sanitizeForWinAnsi(input: string): string {
  if (!input) return '';
  return input
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'") // smart single quotes
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"') // smart double quotes
    .replace(/[\u2013\u2014]/g, '-') // en-dash & em-dash
    .replace(/\u2026/g, '...') // horizontal ellipsis
    .replace(/[\u2022\u2023\u25E6\u2043\u2219]/g, '* ') // bullets
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ') // nbsp & wide spaces
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '') // zero-width spaces
    .replace(/\t/g, '    ') // tabs to 4 spaces
    // Bug-Hunt C2 — literal \n/\r inside a w:t used to survive here and reach
    // drawText → "WinAnsi cannot encode 0x000A" (the run splitter only splits
    // on spaces). Newlines are layout, not glyphs: normalize to a plain space
    // like the tab above (textLayout.ts strips \r the same way on its route).
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\x09\x20-\x7E\xA0-\xFF]/g, (char) => {
      const code = char.charCodeAt(0);
      if (code >= 0x2190 && code <= 0x21ff) return '->'; // arrows
      if (code === 0x2713 || code === 0x2714) return '[OK]'; // checkmarks
      if (code === 0x2717 || code === 0x2718) return '[X]'; // x marks
      return ' ';
    });
}

export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  if (!hex || hex === 'auto' || hex === 'none') return { r: 0.15, g: 0.15, b: 0.15 };
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    return { r: Number.isNaN(r) ? 0.15 : r, g: Number.isNaN(g) ? 0.15 : g, b: Number.isNaN(b) ? 0.15 : b };
  }
  return { r: 0.15, g: 0.15, b: 0.15 };
}

export function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
