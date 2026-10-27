// Searchable-PDF builder — the "Advanced OCR" editing feature.
//
// Recognizes scanned pages (Tesseract via engine/ocrRecognize.ts, enhanced by
// engine/ocrEngine.ts) and burns an INVISIBLE text layer (PDF text render
// mode 3) at the exact word positions. The page still looks like the original
// scan, but the text is real: selectable, searchable, copyable — and once the
// searchable copy is reopened in the editor, Edit Text can operate on it.
// This is the same approach OCRmyPDF/Acrobat "Recognize Text" use.

import { PDFDocument, PDFOperator, PDFOperatorNames, PDFNumber, StandardFonts, degrees } from 'pdf-lib';
import type { PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { Rotation } from '@/state/types';
import { performPageOcr, terminateOcrWorker, type OcrWordItem } from './ocrRecognize';
import { renderPageToCanvasEl } from './office/render';
import { sanitizeForWinAnsi } from './office/winAnsi';
import { displayPointToUser } from './geometry';

export interface SearchableOcrOptions {
  /** 'all' pages or only the ones the detector flagged as scanned. */
  scope?: 'all' | 'scanned';
  /** Tesseract language code (self-hosted). */
  lang?: string;
  /** Render width in px for recognition (144dpi ≈ 2px/pt default). */
  renderWidth?: number;
  /** Minimum word confidence to include in the layer (0-100). */
  minConfidence?: number;
  onProgress?: (fraction: number, status: string) => void;
}

export interface SearchableOcrPageStat {
  pageIndex: number;
  words: number;
  avgConfidence: number;
}

export interface SearchableOcrResult {
  bytes: Uint8Array;
  perPage: SearchableOcrPageStat[];
}

/** Text render mode 3 = invisible (glyphs present for text extraction only). */
const OP_INVISIBLE_TEXT = PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(3)]);
const OP_VISIBLE_TEXT = PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(0)]);

function isBlankText(text: string): boolean {
  return !text.replace(/\s/g, '').length;
}

/**
 * OCR pages and produce a copy of the PDF with an invisible, positioned text
 * layer. Rotation-aware: word boxes live in rotated display space and are
 * mapped back to user space per page.
 */
export async function buildSearchableOcrPdf(
  sourceBytes: Uint8Array,
  pdfDoc: PdfDocumentProxy,
  pageInfos: Array<{ originalIndex: number; rotation: Rotation; width: number; height: number; isBlank?: boolean }>,
  opts: SearchableOcrOptions = {},
): Promise<SearchableOcrResult> {
  const {
    scope = 'all',
    lang = 'eng',
    renderWidth = 1600,
    minConfidence = 25,
    onProgress,
  } = opts;

  const targets = pageInfos.filter((p) => !p.isBlank);
  const perPage: SearchableOcrPageStat[] = [];
  const wordsByPage = new Map<number, OcrWordItem[]>();

  for (let n = 0; n < targets.length; n++) {
    const info = targets[n];
    const frac = (n / Math.max(1, targets.length)) * 0.9;
    onProgress?.(frac, `Page ${n + 1}/${targets.length} — enhancing…`);

    const { canvas, scale } = await renderPageToCanvasEl(pdfDoc, info.originalIndex, info.rotation, renderWidth);
    const { words } = await performPageOcr(
      canvas,
      info.originalIndex,
      scale,
      (p, status) => onProgress?.(frac + (p / Math.max(1, targets.length)) * 0.9, `Page ${n + 1}/${targets.length} — ${status}`),
      lang,
    );
    const kept = words.filter((w) => w.confidence >= minConfidence && !isBlankText(w.str));
    wordsByPage.set(info.originalIndex, kept);
    perPage.push({
      pageIndex: info.originalIndex,
      words: kept.length,
      avgConfidence: kept.length
        ? Math.round(kept.reduce((a, w) => a + w.confidence, 0) / kept.length)
        : 0,
    });
  }

  onProgress?.(0.93, 'burning invisible text layer…');
  const out = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  out.registerFontkit((await import('@pdf-lib/fontkit')).default);
  const font = await out.embedFont(StandardFonts.Helvetica);

  for (const info of targets) {
    const words = wordsByPage.get(info.originalIndex) ?? [];
    if (!words.length) continue;
    const page = out.getPage(info.originalIndex);
    const { width: W, height: H } = info;
    page.pushOperators(OP_INVISIBLE_TEXT);
    for (const w of words) {
      const text = sanitizeForWinAnsi(w.str);
      if (!text.trim()) continue;
      // baseline ≈ bbox top + 0.8 × glyph height (display space, y-down)
      const baselineDisplay = w.y + w.height * 0.8;
      const p = displayPointToUser(w.x, baselineDisplay, W, H, info.rotation);
      page.drawText(text, {
        x: p.x,
        y: p.y,
        size: Math.max(4, Math.min(96, w.fontSize)),
        font,
        rotate: degrees(0),
      });
    }
    page.pushOperators(OP_VISIBLE_TEXT);
  }

  const bytes = await out.save({ useObjectStreams: true });
  onProgress?.(1, 'searchable PDF ready');
  await terminateOcrWorker(lang); // batch done — release the WASM thread
  return { bytes, perPage };
}
