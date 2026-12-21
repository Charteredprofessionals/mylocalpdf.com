// Searchable-PDF builder — the "Advanced OCR" editing feature.
//
// Recognizes scanned pages (Tesseract via engine/ocrRecognize.ts, enhanced by
// engine/ocrEngine.ts) and burns an INVISIBLE text layer (PDF text render
// mode 3) at the exact word positions. The page still looks like the original
// scan, but the text is real: selectable, searchable, copyable — and once the
// searchable copy is reopened in the editor, Edit Text can operate on it.
// This is the same approach OCRmyPDF/Acrobat "Recognize Text" use.

import { savePdfBytes } from './pdfSave';
import { PDFDocument, PDFOperator, PDFOperatorNames, PDFNumber, StandardFonts, degrees, type PDFFont } from 'pdf-lib';
import type { PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { PageInfo, Rotation } from '@/state/types';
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
 * Bug-Hunt C3 — true when the WinAnsi sanitizer blanked non-whitespace
 * characters (Cyrillic/CJK/Arabic … → spaces): the word cannot survive a
 * Standard-14 font and needs the embedded DejaVu face instead.
 */
function dropsNonWhitespace(original: string, sanitized: string): boolean {
  const strip = (s: string) => s.replace(/\s/g, '');
  const orig = strip(original);
  return orig.length > 0 && strip(sanitized).length < orig.length;
}

/**
 * OCR pages and produce a copy of the PDF with an invisible, positioned text
 * layer. Rotation-aware: word boxes live in rotated display space and are
 * mapped back to user space per page.
 */
export async function buildSearchableOcrPdf(
  sourceBytes: Uint8Array,
  pdfDoc: PdfDocumentProxy,
  pageInfos: PageInfo[],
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
  const helv = await out.embedFont(StandardFonts.Helvetica);
  // Bug-Hunt C3 — the invisible layer used to be Helvetica-only and silently
  // DROPPED every word the WinAnsi sanitizer blanked, so the 27 non-Latin
  // registry languages produced empty "searchable" PDFs. When any kept word
  // carries a char outside WinAnsi, embed the already-shipped DejaVuSans face
  // (fontkit custom-font path, same pattern as the text-edit export) for the
  // whole run; Helvetica stays for pure-WinAnsi documents.
  let font: PDFFont = helv;
  const needsDejaVu = targets.some((info) =>
    (wordsByPage.get(info.originalIndex) ?? []).some((w) => dropsNonWhitespace(w.str, sanitizeForWinAnsi(w.str))),
  );
  if (needsDejaVu) {
    const res = await fetch('/fonts/DejaVuSans.ttf');
    if (res.ok) {
      font = await out.embedFont(await res.arrayBuffer(), { subset: true, customName: 'DejaVuSans' });
    } else {
      console.warn(`searchable OCR: /fonts/DejaVuSans.ttf unavailable (${res.status}) — non-WinAnsi words will be blank`);
    }
  }

  for (const info of targets) {
    const words = wordsByPage.get(info.originalIndex) ?? [];
    if (!words.length) continue;
    const page = out.getPage(info.originalIndex);
    const { width: W, height: H } = info;
    page.pushOperators(OP_INVISIBLE_TEXT);
    for (const w of words) {
      // Helvetica is WinAnsi-only → layout-safe sanitize; DejaVu encodes the
      // recognized Unicode natively through fontkit, so draw it verbatim.
      const text = font === helv ? sanitizeForWinAnsi(w.str) : w.str;
      if (!text.trim()) continue;
      // baseline ≈ bbox top + 0.8 × glyph height (display space, y-down)
      const baselineDisplay = w.y + w.height * 0.8;
      const p = displayPointToUser(w.x, baselineDisplay, W, H, info.rotation, info.viewX ?? 0, info.viewY ?? 0);
      try {
        page.drawText(text, {
          x: p.x,
          y: p.y,
          size: Math.max(4, Math.min(96, w.fontSize)),
          font,
          rotate: degrees(0),
        });
      } catch {
        // DejaVu lacks the glyph (e.g. CJK) — skip THIS word, never fail the
        // whole searchable copy (fail-open per word).
      }
    }
    page.pushOperators(OP_VISIBLE_TEXT);
  }

  const bytes = await savePdfBytes(out);
  onProgress?.(1, 'searchable PDF ready');
  await terminateOcrWorker(lang); // batch done — release the WASM thread
  return { bytes, perPage };
}
