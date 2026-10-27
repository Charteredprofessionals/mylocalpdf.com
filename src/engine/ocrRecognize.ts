// OCR recognition engine — turns rendered page pixels into positioned,
// styled word items. Complements src/engine/ocrEngine.ts (pixel enhancement)
// and backs both the editing-side "searchable PDF" builder and the office
// converters (PDF→DOCX / PDF→EPUB) for scanned input.
//
// The Tesseract WASM worker is created once per language and reused for every
// page of a batch — worker boot costs seconds, recognition per page costs
// fractions of that. Callers must release it via terminateOcrWorker() when the
// batch ends (the Protect/convert modals do this in `finally`).

import { preprocessImageForOcr, type OcrPreprocessStats } from './ocrEngine';

export interface OcrWordItem {
  /** Recognized text (single word or short word-group). */
  str: string;
  /** Display-space (top-down) box in PDF points. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Approximate font size in points (from glyph height). */
  fontSize: number;
  isBold: boolean;
  isItalic: boolean;
  /** Tesseract confidence 0..100. */
  confidence: number;
}

export interface OcrPageResult {
  words: OcrWordItem[];
  stats: OcrPreprocessStats | null;
}

// Keep every import/await on one line — the worker is created lazily so the
// ~2MB tesseract chunk never blocks first paint (dynamic import below).

type TesseractWorker = {
  recognize: (
    image: string | HTMLCanvasElement,
    options?: Record<string, unknown>,
    output?: Record<string, unknown>,
  ) => Promise<{ data: Record<string, unknown> }>;
  terminate: () => Promise<unknown>;
};

const workerCache = new Map<string, Promise<TesseractWorker>>();

function ocrWorkerOptions() {
  // R8 (audit §9.1): worker core + language data are self-hosted under /ocr/
  // (same files the CDN used to serve) — zero third-party network traffic.
  return {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/core',
    langPath: '/ocr/lang',
    workerBlobURL: false, // same-origin worker — no blob wrapper needed
  };
}

/** Create (or reuse) the recognition worker for a language. */
export function getOcrWorker(lang = 'eng'): Promise<TesseractWorker> {
  let cached = workerCache.get(lang);
  if (!cached) {
    cached = (async () => {
      const { createWorker } = await import('tesseract.js');
      // LSTM_ONLY (1) — fastest, best quality on enhanced scans.
      return (await createWorker(lang, 1, ocrWorkerOptions())) as unknown as TesseractWorker;
    })();
    workerCache.set(lang, cached);
    cached.catch(() => workerCache.delete(lang)); // failed boots are not reusable
  }
  return cached;
}

/** Release the cached worker(s) — call when a batch finishes or is cancelled. */
export async function terminateOcrWorker(lang?: string): Promise<void> {
  const keys = lang ? [lang] : [...workerCache.keys()];
  await Promise.all(
    keys.map(async (k) => {
      const p = workerCache.get(k);
      workerCache.delete(k);
      if (p) {
        try {
          const w = await p;
          await w.terminate();
        } catch {
          // already dead — nothing to release
        }
      }
    }),
  );
}

interface RawWord {
  text?: string;
  confidence?: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  font_name?: string;
  font_size?: number;
}

function traverseWords(data: Record<string, unknown>): RawWord[] {
  const out: RawWord[] = [];
  const blocks = (data.blocks ?? []) as Array<Record<string, unknown>>;
  for (const block of blocks) {
    for (const para of (block.paragraphs ?? []) as Array<Record<string, unknown>>) {
      for (const line of (para.lines ?? []) as Array<Record<string, unknown>>) {
        for (const word of (line.words ?? []) as RawWord[]) {
          if (word?.text?.trim()) out.push(word);
        }
      }
    }
  }
  return out;
}

/**
 * Recognize a rendered page canvas into positioned word items.
 *
 * @param canvas  Page raster (any scale — pass the scale you rendered with so
 *                boxes map back to PDF points).
 * @param scale   Canvas pixels per PDF point (e.g. 2 for a 144dpi render).
 * @param lang    Tesseract language code (self-hosted under /ocr/lang).
 * @param enhance Run the pre-processing pipeline (contrast/deskew/binarize).
 *                Disable only when the caller already enhanced the image.
 */
export async function performPageOcr(
  canvas: HTMLCanvasElement,
  _pageIndex: number,
  scale = 2,
  onProgress?: (progress: number, status: string) => void,
  lang = 'eng',
  enhance = true,
): Promise<OcrPageResult> {
  onProgress?.(0.05, 'enhancing page image…');
  let working: HTMLCanvasElement = canvas;
  let stats: OcrPreprocessStats | null = null;
  if (enhance) {
    try {
      const pre = preprocessImageForOcr(canvas);
      working = pre.canvas;
      stats = pre.stats;
    } catch {
      working = canvas; // enhancement is best-effort — recognize the original
    }
  }

  onProgress?.(0.12, 'loading recognition model…');
  const worker = await getOcrWorker(lang);

  onProgress?.(0.2, 'recognizing text…');
  const { data } = await worker.recognize(working, {}, { blocks: true, text: true });
  const raw = traverseWords(data);

  // Map canvas pixels → PDF display points; drop empty/noise tokens.
  const words: OcrWordItem[] = [];
  for (const w of raw) {
    const bb = w.bbox;
    const text = (w.text ?? '').trim();
    if (!bb || !text) continue;
    const bw = (bb.x1 - bb.x0) / scale;
    const bh = (bb.y1 - bb.y0) / scale;
    if (bw <= 0.5 || bh <= 1) continue;
    const fontName = (w.font_name ?? '').toLowerCase();
    const fontSize = w.font_size && w.font_size > 2
      ? w.font_size / scale
      : Math.max(5, bh * 0.82); // glyph bbox ≈ 0.8–0.9 of the em box
    words.push({
      str: text,
      x: bb.x0 / scale,
      y: bb.y0 / scale,
      width: bw,
      height: bh,
      fontSize: Math.round(fontSize * 10) / 10,
      isBold: /bold|black|heavy|semibold|demibold/.test(fontName),
      isItalic: /italic|oblique/.test(fontName),
      confidence: Math.round(w.confidence ?? 0),
    });
  }

  // Reading order: top-to-bottom, then left-to-right.
  words.sort((a, b) => (Math.abs(a.y - b.y) > a.height * 0.6 ? a.y - b.y : a.x - b.x));

  onProgress?.(1, 'page recognized');
  return { words, stats };
}
