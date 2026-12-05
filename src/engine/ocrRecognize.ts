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
import { unmapPointThroughExpandRotation } from './imageOpsCore';
import { isBundledOcrLang, OCR_LANGS, ocrLangCdnUrl, OCR_LANG_CACHE_PATH } from './ocrLangs';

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

/** Public alias — components that drive the worker directly (TextExtract) type against this. */
export type TesseractWorkerLike = TesseractWorker;

const workerCache = new Map<string, Promise<TesseractWorker>>();

// Per-boot settlement state (Bug-Hunt C2) — lets any caller's deadline catch
// distinguish "boot still pending" from "boot already rejected" for a shared
// cached promise.
const bootMeta = new WeakMap<Promise<TesseractWorker>, { settled: boolean }>();

// Bug-Hunt C3 — concurrency guard: tesseract workers are per-language
// singletons, and a batch-end terminate used to kill a CONCURRENT run's
// in-flight recognize (no deadline → permanent silent hang). Languages with an
// active recognize are marked busy; terminate defers until they go idle.
const busyLangs = new Set<string>();
const deferredRelease = new Set<string>();

/** Mark a language's worker mid-recognize (paired with markOcrWorkerIdle). */
export function markOcrWorkerBusy(lang: string): void {
  busyLangs.add(lang);
}

/** Recognize finished/crashed — release a deferred batch-end terminate. */
export function markOcrWorkerIdle(lang: string): void {
  busyLangs.delete(lang);
  if (deferredRelease.has(lang) && !busyLangs.has(lang)) {
    deferredRelease.delete(lang);
    void terminateOcrWorker(lang);
  }
}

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

// Bug-Hunt C10 — tesseract.js v7 bakes ONE logger into createWorker; its
// recognize() call accepts no per-call logger in this version, so a logger
// passed to getOcrWorker only ever fired on the FIRST boot and every
// warmed/reused worker ran silently (multi-page progress stuck at ~20%).
// This dispatch hub routes every worker event to the listeners registered for
// the language; performPageOcr registers a fresh listener per call and
// removes it in finally — progress now works for EVERY invocation.
type OcrEventListener = (e: OcrWorkerEvent) => void;
const ocrEventListeners = new Map<string, Set<OcrEventListener>>();

/**
 * Subscribe to the worker event stream for a language (boot + recognize
 * progress). Returns an unsubscribe function — ALWAYS call it when the call
 * or batch finishes.
 */
export function addOcrEventListener(lang: string, fn: OcrEventListener): () => void {
  let set = ocrEventListeners.get(lang);
  if (!set) {
    set = new Set();
    ocrEventListeners.set(lang, set);
  }
  set.add(fn);
  return () => {
    const cur = ocrEventListeners.get(lang);
    if (!cur) return;
    cur.delete(fn);
    if (cur.size === 0) ocrEventListeners.delete(lang);
  };
}

function dispatchOcrEvent(lang: string, event: OcrWorkerEvent): void {
  const set = ocrEventListeners.get(lang);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(event);
    } catch {
      // a listener must never break the worker event stream
    }
  }
}

/**
 * Create (or reuse) the recognition worker for a language.
 *
 * `optsOverride` merges LAST into the boot options — used by the OCR prefetch
 * to fail closed (Bug-Hunt C8): a warmed non-bundled language boots with the
 * same-origin `/ocr/lang` path so a corrupted/missing cache can only 404
 * locally instead of silently re-fetching from the CDN.
 */
export function getOcrWorker(
  lang = 'eng',
  onWorkerEvent?: (e: OcrWorkerEvent) => void,
  optsOverride?: Record<string, unknown>,
): Promise<TesseractWorker> {
  let cached = workerCache.get(lang);
  if (!cached) {
    const meta = { settled: false };
    cached = (async () => {
      const { createWorker } = await import('tesseract.js');
      // LSTM_ONLY (1) — fastest, best quality on enhanced scans. tesseract.js
      // maps this to lstmOnly internally, so CDN fetches target the small
      // *_best_int models.
      return (await createWorker(lang, 1, {
        ...ocrWorkerOptions(lang),
        ...(optsOverride ?? {}),
        // Bug-Hunt C10 — the logger is ALWAYS installed now: it forwards to
        // the per-call listener hub above so cached/reused workers still
        // report progress, plus the boot caller's own onWorkerEvent (kept
        // for the language-download progress surface, first boot only).
        logger: (m: { status?: string; progress?: number }) => {
          const event: OcrWorkerEvent = {
            status: String(m.status ?? ''),
            progress: Number(m.progress ?? 0),
          };
          dispatchOcrEvent(lang, event);
          if (onWorkerEvent) {
            try {
              onWorkerEvent(event);
            } catch {
              // logger must never break the worker
            }
          }
        },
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
    bootMeta.set(cached, meta);
    workerCache.set(lang, cached);
    // The raw cached promise must never surface as an unhandled rejection
    // (every caller observes it through the per-call race below; when all
    // callers have timed out the boot may still reject later).
    cached.catch(() => {
      /* handled by callers / watchdog */
    });
    cached.then(
      () => {
        meta.settled = true;
      },
      () => {
        meta.settled = true;
      },
    );
    // Watchdog (sole reaper — Bug-Hunt C2/C6): upstream v7 can leave the
    // createWorker promise unsettled forever after a failed loadLanguage.
    // The window scales with the language's download size (a fixed 60s made
    // large languages undownloadable on slow links) and is intentionally LONGER
    // than the per-caller deadline below, so a retry re-races the same boot
    // (and a slow boot that settles late SUCCEEDS on retry) instead of every
    // retry leaking one more compiled-WASM worker.
    const approxMb = OCR_LANGS.find((l) => l.code === lang)?.approxMb ?? 3;
    const watchdog = setTimeout(() => {
      if (workerCache.get(lang) === cached) {
        workerCache.delete(lang);
        cached
          ?.then((w) => w.terminate())
          .catch(() => {});
      }
    }, Math.min(120000 + approxMb * 60000, 300000));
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
      if (workerCache.get(lang) === cached) {
        // Bug-Hunt C2 — settle state via bootMeta (shared across callers):
        // pending boot → LEAVE it (retries re-race; watchdog is the reaper);
        // rejected boot → drop the dead entry for a clean next boot.
        if (bootMeta.get(cached)?.settled) {
          workerCache.delete(lang);
          cached
            ?.then((w) => w.terminate())
            .catch(() => {});
        }
      }
      throw error;
    });
}

/** Release the cached worker(s) — call when a batch finishes or is cancelled. */
export async function terminateOcrWorker(lang?: string): Promise<void> {
  const keys = lang ? [lang] : [...workerCache.keys()];
  await Promise.all(
    keys.map(async (k) => {
      // Bug-Hunt C3 — a concurrent run is mid-recognize on this singleton:
      // defer the release; markOcrWorkerIdle triggers it when the run ends.
      if (busyLangs.has(k)) {
        deferredRelease.add(k);
        return;
      }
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
      // Bug-Hunt C7 — the prefetch "warmed" set must not claim this language
      // is still warm after a release, or later docs pay a full re-boot for
      // nothing (dynamic import: no static ocrRecognize↔ocrPrefetch cycle).
      import('./ocrPrefetch')
        .then((m) => m.noteOcrWorkerTerminated(k))
        .catch(() => {});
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
  // Bug-Hunt C10 — subscribe this call's progress mapper to the event hub for
  // the WHOLE call (boot download phases + recognition): the old wiring passed
  // the logger to getOcrWorker, which only fired on the first boot — cached
  // workers ran silent and the progress bar stuck at ~20% per page.
  const unsubscribe = addOcrEventListener(lang, ({ status, progress }) => {
    // Boot phases map to the 0.12–0.19 pre-window; recognition progress maps
    // to 0.2–0.95 of THIS page's slot.
    if (status === 'recognizing text') {
      onProgress?.(0.2 + progress * 0.75, 'recognizing text…');
    } else {
      onProgress?.(Math.min(0.19, 0.12 + progress * 0.07), status || 'loading recognition model…');
    }
  });
  let worker: TesseractWorker;
  try {
    worker = await getOcrWorker(lang);
  } catch (error) {
    unsubscribe();
    onProgress?.(1, 'OCR language load failed');
    throw error instanceof Error ? error : new Error(String(error));
  }

  onProgress?.(0.2, 'recognizing text…');
  // Bug-Hunt C3 — mark the singleton busy so a concurrent batch-end terminate
  // defers instead of killing this recognize (which never settles), and give
  // the recognize its own deadline: a killed/stuck worker must surface as a
  // rejection, not a permanent silent hang.
  markOcrWorkerBusy(lang);
  let data: Record<string, unknown>;
  try {
    let recTimer: ReturnType<typeof setTimeout> | undefined;
    const recDeadline = new Promise<never>((_, reject) => {
      recTimer = setTimeout(
        () => reject(new Error(`OCR recognition timed out (page stuck >180s) — try again`)),
        180000,
      );
    });
    recDeadline.catch(() => {}); // losing the race must not be unhandled
    try {
      const res = await Promise.race([
        worker.recognize(working, {}, { blocks: true, text: true }),
        recDeadline,
      ]);
      data = res.data;
    } catch (error) {
      // Stuck/killed worker: hard-release the singleton so the NEXT run boots
      // clean instead of reusing a poisoned worker.
      busyLangs.delete(lang);
      await terminateOcrWorker(lang);
      throw error;
    } finally {
      clearTimeout(recTimer);
    }
  } finally {
    markOcrWorkerIdle(lang);
    unsubscribe(); // Bug-Hunt C10 — always detach this call's listener
  }
  const raw = traverseWords(data);

  // Bug-Hunt C5 — word boxes come back in the ENHANCE-pipeline frame. Two
  // frame corrections before the scale division:
  //   1. frameK: the pipeline may have downscaled the render (sourceToCanvas
  //      pixel ceiling) — pipeline px are frameK× smaller than canvas px.
  //   2. deskew inverse mapping: when the pipeline rotated the raster
  //      (bounds-expanding, about center — imageOpsCore), Tesseract boxes live
  //      in the DESKEWED frame. Each word CENTER is un-rotated back into the
  //      rendered canvas frame; extents are isometric under rotation, so the
  //      upright box is rebuilt around the unmapped center. Skipping this
  //      drifts every burned/highlighted word rotationally toward the page
  //      edges — exactly on the skewed scans deskew targets.
  const frameK = stats ? stats.inputWidth / canvas.width : 1;
  const deskewMap = stats?.deskewApplied
    ? {
        srcW: stats.inputWidth,
        srcH: stats.inputHeight,
        outW: stats.width,
        outH: stats.height,
        // the corrective rotation actually applied by preprocessRgbaCore
        deg: -stats.deskewAngleDeg,
      }
    : null;

  // Map canvas pixels → PDF display points; drop empty/noise tokens.
  const words: OcrWordItem[] = [];
  for (const w of raw) {
    const bb = w.bbox;
    const text = (w.text ?? '').trim();
    if (!bb || !text) continue;
    const wpx = (bb.x1 - bb.x0) / frameK; // canvas-frame px (rotation-invariant extents)
    const hpx = (bb.y1 - bb.y0) / frameK;
    const bw = wpx / scale;
    const bh = hpx / scale;
    if (bw <= 0.5 || bh <= 1) continue;
    // word center → canvas frame → (un-deskew) → display pt, box rebuilt upright
    let cx = ((bb.x0 + bb.x1) / 2) / frameK;
    let cy = ((bb.y0 + bb.y1) / 2) / frameK;
    if (deskewMap) {
      const p = unmapPointThroughExpandRotation(
        cx,
        cy,
        deskewMap.srcW,
        deskewMap.srcH,
        deskewMap.outW,
        deskewMap.outH,
        deskewMap.deg,
      );
      cx = p.x;
      cy = p.y;
    }
    const fontName = (w.font_name ?? '').toLowerCase();
    const fontSize = w.font_size && w.font_size > 2
      ? w.font_size / frameK / scale
      : Math.max(5, bh * 0.82); // glyph bbox ≈ 0.8–0.9 of the em box
    words.push({
      str: text,
      x: cx / scale - bw / 2,
      y: cy / scale - bh / 2,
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
