// textLayout.ts — pure text typesetting core (Task 65, v3.17.0).
//
// ADR-0010 discipline: ONE algorithm source for text→PDF typesetting. The
// heavy pdf-lib draw pass is executed OFF the main thread by the export
// worker ('lines' op, exportOps.linesToPdfBytes wrapper); this module holds
// the identical core used inside the worker AND as the synchronous fallback.
// Moved verbatim from convert.ts — extraction (DOMParser/FileReader-bound)
// stays in convert.ts, typesetting (pure pdf-lib) lives here.
//
// Worker-safety: no DOM, no fetch, no canvas — pdf-lib + geometry only.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { savePdfBytes } from './pdfSave';
import { wrapText } from './geometry';

export interface TypeLine {
  text: string;
  font: 'regular' | 'bold' | 'mono';
  size: number;
  gapBefore: number;
  indent?: number;
}

// ASCII + Latin-1 supplement + the WinAnsi 0x80-0x9F punctuation block
// (• — – ‘ ’ “ ” … ™ € š œ etc.) + newline. Everything else (control chars,
// box-drawing, CJK…) becomes '?' — pdf-lib throws on unencodable chars
// ("WinAnsi cannot encode …"), observed live with docx tab runs.
const WINANSI_SAFE =
  /[^\u0020-\u007e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178\n]/g;

/** Typeset plain/marked-up lines onto A4 pages with the Standard-14 fonts. */
export async function linesToPdfBytesCore(lines: TypeLine[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const M = 56;
  const BOTTOM = M + 6;

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - M;

  for (const line of lines) {
    const font = line.font === 'bold' ? bold : line.font === 'mono' ? mono : helv;
    // \t must become spaces BEFORE measuring: pdf-lib WinAnsi encoding throws
    // on 0x0009 ("WinAnsi cannot encode \"\t\"") — observed live via docx/xlsx
    const clean = line.text
      .replace(/\r/g, '')
      .replace(/\t/g, '   ')
      .replace(WINANSI_SAFE, '?');
    const lh = line.size * 1.45;
    y -= line.gapBefore;
    const x = M + (line.indent ?? 0);
    const width = PAGE_W - 2 * M - (line.indent ?? 0);
    for (const piece of wrapText(clean, width, (t, fs) => font.widthOfTextAtSize(t, fs), line.size)) {
      if (y - line.size < BOTTOM) {
        page = doc.addPage([PAGE_W, PAGE_H]);
        y = PAGE_H - M;
      }
      if (piece) page.drawText(piece, { x, y: y - line.size, size: line.size, font, color: rgb(0.09, 0.1, 0.13) });
      y -= lh;
    }
  }
  return savePdfBytes(doc);
}
