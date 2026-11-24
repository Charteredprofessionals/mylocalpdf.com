// OCR recognition engine — turns rendered page pixels into positioned,
// styled word items. Complements src/engine/ocrEngine.ts (pixel enhancement)
// and backs both the editing-side "searchable PDF" builder and the office
// converters (PDF→DOCX / PDF→EPUB) for scanned input.
//
// The Tesseract WASM worker is created once per language and reused for every
// page of a batch — worker boot costs seconds, recognition per page costs
// fractions of that. Callers must release it via terminateOcrWorker() when the
// batch ends (the Protect/convert modals do this in `finally`).

import { preprocessImageForOcrAsync, type OcrPreprocessStats } from './ocrEngine';
import { isBundledOcrLang, ocrLangCdnUrl, OCR_LANG_CACHE_PATH } from './ocrLangs';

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

/**
 * Worker boot options, resolved per language:
 * - bundled (eng): self-hosted /ocr/ only — zero network, offline forever (R8/ADR-0003).
 * - downloaded: jsDelivr CDN for the ONE-TIME fetch of that language's
 *   traineddata, persisted by tesseract.js into IndexedDB (cachePath
 *   'pdfedit-ocr-langs', cacheMethod 'write' default). Later boots read the
 *   cache and never hit the network. The fetch only happens because the user
 *   explicitly picked that language in the OCR modal.
 */
function ocrWorkerOptions(lang: string): Record<string, unknown> {
  if (isBundledOcrLang(lang)) {
    // R8 (audit §9.1): worker core + language data are self-hosted under /ocr/
    // (same files the CDN used to serve) — zero third-party network traffic.
    // cacheMethod 'none': the language is already inside the app bundle, so
    // caching a ~3 MB copy in IndexedDB would be pure duplication — and it
    // keeps the bundled offline path from ever touching the cache db.
    return {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr/core',
      langPath: '/ocr/lang',
      cacheMethod: 'none',
      workerBlobURL: false, // same-origin worker — no blob wrapper needed
    };
  }
  return {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/core',
    langPath: ocrLangCdnUrl(lang),
    cachePath: OCR_LANG_CACHE_PATH, // key prefix inside the idb-keyval default store
    workerBlobURL: false,
  };
}

export interface OcrWorkerEvent {
  status: string;
  progress: number;
}

/** Create (or reuse) the recognition worker for a language. */
export function getOcrWorker(
  lang = 'eng',
  onWorkerEvent?: (e: OcrWorkerEvent) => void,
): Promise<TesseractWorker> {
  let cached = workerCache.get(lang);
  if (!cached) {
    cached = (async () => {
      const { createWorker } = await import('tesseract.js');
      // LSTM_ONLY (1) — fastest, best quality on enhanced scans. tesseract.js
      // maps this to lstmOnly internally, so CDN fetches target the small
      // *_best_int models. logger surfaces language-download progress.
      return (await createWorker(lang, 1, {
        ...ocrWorkerOptions(lang),
        ...(onWorkerEvent
          ? {
              logger: (m: { status?: string; progress?: number }) => {
                try {
                  onWorkerEvent({ status: String(m.status ?? ''), progress: Number(m.progress ?? 0) });
                } catch {
                  // logger must never break the worker
                }
              },
            }
          : {}),
        // UPSTREAM WORKAROUND (tesseract.js v7): without an errorHandler, a
        // failed language load is re-thrown uncaught inside the worker's
        // message handler (createWorker.js onMessage). Routing it here keeps
        // the page error-free; the boot deadline below turns the hang into a
        // real rejection.
        errorHandler: (msg: unknown) => {
          console.warn('[ocr] worker error:', String(msg).slice(0, 200));
        },
      })) as unknown as TesseractWorker;
    })();
    workerCache.set(lang, cached);
    // The raw cached promise must never surface as an unhandled rejection
    // (every caller observes it through the per-call race below; when all
    // callers have timed out the boot may still reject later).
    cached.catch(() => {
      /* handled by callers / watchdog */
    });
    // Watchdog: upstream v7 can leave the createWorker promise unsettled
    // forever after a failed loadLanguage. If the boot has not settled within
    // 60s, drop the cache entry and kill the zombie worker so the NEXT call
    // starts a clean boot instead of racing the same hung promise.
    const watchdog = setTimeout(() => {
      if (workerCache.get(lang) === cached) {
        workerCache.delete(lang);
        cached
          ?.then((w) => w.terminate())
          .catch(() => {});
      }
    }, 60000);
    cached.then(
      () => clearTimeout(watchdog),
      () => clearTimeout(watchdog),
    );
  }
  // UPSTREAM WORKAROUND (tesseract.js v7): when loadLanguage fails, the boot
  // chain in createWorker.js does `.catch(() => {})` and never settles the
  // createWorker promise (workerResReject is only wired to the 'load' action)
  // — a CDN outage would hang the caller forever. Every caller gets its OWN
  // deadline race, so one caller's timeout cannot poison another's, and the
  // watchdog above reclaims a hung boot for future callers.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `OCR language "${lang}" failed to load (download timeout or network error). Check your connection and try again — English works offline.`,
          ),
        ),
      60000,
    );
  });
  deadline.catch(() => {}); // deadline losing the race must not be unhandled
  return Promise.race([cached, deadline])
    .finally(() => clearTimeout(timer))
    .catch((error) => {
      // Deadline fired (or boot failed): if this boot is still the cached one,
      // drop it and terminate the eventual zombie worker.
      if (workerCache.get(lang) === cached) {
        workerCache.delete(lang);
        cached
          ?.then((w) => w.terminate())
          .catch(() => {});
      }
      throw error;
    });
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
          // The boot promise may never settle (upstream v7 hang) — cap the
          // wait so termination cannot hang the caller's `finally` block.
          const w = await Promise.race([
            p,
            new Promise<null>((res) => setTimeout(() => res(null), 5000)),
          ]);
          if (w) await w.terminate();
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
 * @param lang    Tesseract language code — 'eng' is bundled offline under
 *                /ocr/lang; any other registry language downloads once from
 *                the CDN (see src/engine/ocrLangs.ts) then works offline.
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
      // Worker-first (Task 58): the enhance pipeline runs in the imageops
      // worker with a pixel-identical sync fallback inside the callee.
      const pre = await preprocessImageForOcrAsync(canvas);
      working = pre.canvas;
      stats = pre.stats;
    } catch {
      working = canvas; // enhancement is best-effort — recognize the original
    }
  }

  onProgress?.(0.12, 'loading recognition model…');
  let worker: TesseractWorker;
  try {
    worker = await getOcrWorker(lang, ({ status, progress }) => {
      // Surface the one-time language download (and core boot) phases while
      // the worker boots; recognition progress is reported further below.
      if (status !== 'recognizing text') {
        onProgress?.(Math.min(0.19, 0.12 + progress * 0.07), status || 'loading recognition model…');
      }
    });
  } catch (error) {
    onProgress?.(1, 'OCR language load failed');
    throw error instanceof Error ? error : new Error(String(error));
  }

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
