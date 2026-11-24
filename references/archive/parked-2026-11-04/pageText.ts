// pageText.ts — OCR-aware per-page text extraction shared by the three
// lightweight text exports (TXT / MD / RTF in Export → Convert).
//
// DOCX/EPUB route textless pages through OCR inside their own converters
// (pdfToDocx.ts / pdfToEpub.ts). The plain-text formats used to read the raw
// text layer only, which silently DROPPED scanned body text: a document whose
// pages carry just a page-number/stamp text layer ("Page 3", "DRAFT") over a
// raster body was treated as digital and exported as "Page 3" alone. This
// module gives every conversion the same routing: fewer than SCAN_TEXT_CHARS
// non-whitespace characters → recognize the rendered raster. The render paints
// BOTH the raster body and the stamp glyphs, so nothing is lost.

import type { PdfDocumentProxy } from '../pdfRenderer';
import { extractPageText } from '../pdfRenderer';
import type { Rotation } from '@/state/types';
import { SCAN_TEXT_CHARS } from '../textEdit';
import { performPageOcr } from '../ocrRecognize';
import { ocrWordsToTextLines } from '../ocrLines';
import { renderPageToCanvasEl } from './render';

export interface PageTextInfo {
  originalIndex: number;
  rotation: Rotation;
  isBlank?: boolean;
}

export interface PageTextOptions {
  /** Tesseract language for scanned pages (default 'eng'). */
  ocrLanguage?: string;
  /** Overall batch progress 0..1 plus a human status line. */
  onProgress?: (progress: number, status: string) => void;
}

/**
 * Text of one page, OCR-aware. Pages whose text layer carries fewer than
 * {@link SCAN_TEXT_CHARS} non-whitespace characters — fully scanned, or
 * digital with only a page-number/stamp — are recognized from the rendered
 * raster with the same pipeline the DOCX/EPUB converters use, so a 3-char
 * stamp never masks the scanned body text in ANY conversion.
 */
export async function pageTextWithOcrFallback(
  pdfDoc: PdfDocumentProxy,
  info: { originalIndex: number; rotation: Rotation },
  lang: string,
  onOcrProgress?: (p: number, status: string) => void,
): Promise<string> {
  const page = await pdfDoc.getPage(info.originalIndex + 1);
  const tc = await page.getTextContent();
  const chars = (tc.items as Array<{ str?: string }>)
    .map((it) => it.str || '')
    .join('')
    .replace(/\s/g, '').length;
  if (chars >= SCAN_TEXT_CHARS) return extractPageText(pdfDoc, info.originalIndex);

  // Scanned (or stamp-only) page — recognize the rendered raster. The canvas
  // render paints the raster body AND the stamp glyphs, so the text-layer
  // stamp is preserved alongside the recognized body.
  const { canvas, scale } = await renderPageToCanvasEl(pdfDoc, info.originalIndex, info.rotation, 1600);
  const { words } = await performPageOcr(canvas, info.originalIndex, scale, onOcrProgress, lang);
  // Same styled line grouping the Edit-Text converter uses (reading order,
  // fragment rejoin, confidence filter) — one line of text per recognized row.
  return ocrWordsToTextLines(words)
    .map((l) => l.text)
    .join('\n');
}

/**
 * Text of every page in display order, blank pages included as ''.
 * Digital pages read their text layer; scanned / stamp-only pages OCR —
 * the batch-wide parity route behind TXT, Markdown and RTF exports.
 */
export async function extractPagesText(
  pdfDoc: PdfDocumentProxy,
  infos: PageTextInfo[],
  opts: PageTextOptions = {},
): Promise<string[]> {
  const lang = opts.ocrLanguage || 'eng';
  const total = Math.max(1, infos.length);
  const out: string[] = [];
  for (let i = 0; i < infos.length; i++) {
    const info = infos[i];
    if (info.isBlank) {
      out.push('');
      opts.onProgress?.((i + 1) / total, `page ${i + 1} of ${infos.length} (blank)`);
      continue;
    }
    const text = await pageTextWithOcrFallback(pdfDoc, info, lang, (p, status) =>
      opts.onProgress?.((i + p) / total, `[Page ${i + 1}] ${status}`),
    );
    out.push(text);
    opts.onProgress?.((i + 1) / total, `page ${i + 1} of ${infos.length}`);
  }
  return out;
}
