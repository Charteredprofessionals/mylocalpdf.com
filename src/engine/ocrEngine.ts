// Advanced OCR pre-processing engine — canvas glue + orchestrators.
//
// Narrow the accuracy gap between Tesseract and proprietary optical engines on
// degraded scans (heavily skewed, low contrast, noisy) by enhancing every page
// image BEFORE it reaches the recognizer:
//
//   1. Grayscale luminance extraction (BT.601 luma).
//   2. Histogram normalization & contrast stretching — robust percentile-based
//      remapping of the luminance range so faint text separates from the
//      background (skips images that already span the full range).
//   3. Otsu adaptive binarization — between-class variance maximization picks
//      the optimal black/white cutoff, sharpening character edges.
//   4. Speckle denoise — 3x3 isolated-pixel filter removes scanner dust from
//      the binary image.
//   5. Deskew — Postl projection-profile skew estimation on a downscaled copy
//      (coarse 1 deg sweep then 0.25 deg refinement). Heavily skewed pages are
//      rotated back upright before recognition; clean pages are left alone.
//
// The PURE pixel pipeline (grayscale → stretch → Otsu → denoise → deskew, and
// the buffer-level rotation) lives in src/engine/imageOpsCore.ts — the single
// algorithm source shared with the imageops worker (ADR-0010). This file keeps
// only the DOM-bound glue (canvas read/write, image decode) and the two
// orchestrators:
//   - preprocessImageForOcr      synchronous, main thread only
//   - preprocessImageForOcrAsync worker-first with a pixel-identical sync
//                                fallback (Task 58) — the OCR paths use this,
//                                so a 16 MP enhance no longer blocks typing or
//                                tool interactions.

import {
  makeRotateRgba,
  preprocessRgbaCore,
  type OcrPreprocessOptions,
  type OcrPreprocessStats,
} from './imageOpsCore';
import { preprocessRgbaInWorker, isImageOpsWorkerAvailable } from './imageOpsClient';

// The pure core + types moved to imageOpsCore.ts (Task 58); re-exported here so
// existing import sites (`@/engine/ocrEngine`) keep working unchanged.
export {
  binarizeInto,
  denoiseBinaryInto,
  downscaleBinaryMax,
  estimateSkewAngle,
  grayscaleFromRgba,
  otsuThreshold,
  percentileLowHigh,
  stretchContrastInto,
  writeGrayToRgba,
  type OcrPreprocessOptions,
  type OcrPreprocessStats,
} from './imageOpsCore';

export interface OcrPreprocessResult {
  canvas: HTMLCanvasElement;
  stats: OcrPreprocessStats;
}

/* --------------------------- canvas glue --------------------------- */

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Draw an image source onto a fresh canvas, respecting a pixel-area ceiling. */
function sourceToCanvas(source: CanvasImageSource, maxPixels: number): HTMLCanvasElement {
  const natW = (source as HTMLImageElement).naturalWidth || (source as HTMLCanvasElement).width || (source as HTMLVideoElement).videoWidth;
  const natH = (source as HTMLImageElement).naturalHeight || (source as HTMLCanvasElement).height || (source as HTMLVideoElement).videoHeight;
  if (!natW || !natH) throw new Error('ocr-preprocess: source has no dimensions');
  let k = 1;
  if (natW * natH > maxPixels) k = Math.sqrt(maxPixels / (natW * natH));
  const c = makeCanvas(Math.max(1, Math.round(natW * k)), Math.max(1, Math.round(natH * k)));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('ocr-preprocess: 2d context unavailable');
  ctx.imageSmoothingEnabled = k < 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Rotate a canvas by `deg` (canvas convention: positive = clockwise), bounds-expanding. */
export function rotateCanvas(src: HTMLCanvasElement, deg: number): HTMLCanvasElement {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = src.width;
  const h = src.height;
  const outW = Math.ceil(w * cos + h * sin);
  const outH = Math.ceil(w * sin + h * cos);
  const out = makeCanvas(outW, outH);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('ocr-preprocess: 2d context unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rad);
  ctx.drawImage(src, -w / 2, -h / 2);
  return out;
}

export function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ocr-preprocess: image decode failed'));
    img.src = url;
  });
}

/** Main-thread rotation factory for the shared pure core. */
const rotateOnMainThread = makeRotateRgba((w, h) => makeCanvas(w, h));

/** Write an enhanced RGBA buffer back onto a canvas (resizing when rotation changed the bounds). */
function applyRgbaToCanvas(canvas: HTMLCanvasElement, rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): void {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('ocr-preprocess: 2d context unavailable');
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
}

/* --------------------------- orchestrators --------------------------- */

/**
 * Enhance a page image for OCR: contrast stretch, deskew, Otsu binarization,
 * speckle denoise. Returns a new canvas plus measurable stats. Throws only on
 * environmental failures (no 2d context, undecodable source) — a degraded
 * image always yields *some* output, never an exception path in the caller.
 *
 * Synchronous/main-thread variant — prefer `preprocessImageForOcrAsync` on UI
 * paths (identical pipeline, off-thread when the imageops worker is healthy).
 */
export function preprocessImageForOcr(
  source: CanvasImageSource,
  opts: OcrPreprocessOptions = {},
): OcrPreprocessResult {
  const { maxPixels = 16_000_000 } = opts;
  const canvas = sourceToCanvas(source, maxPixels);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('ocr-preprocess: 2d context unavailable');
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const core = preprocessRgbaCore(
    { data: new Uint8ClampedArray(imgData.data), width: canvas.width, height: canvas.height },
    rotateOnMainThread,
    opts,
  );
  applyRgbaToCanvas(canvas, core.rgba, core.width, core.height);
  return { canvas, stats: core.stats };
}

/**
 * Worker-first enhance (Task 58): the RGBA buffer is transferred to the
 * imageops worker and processed with the SAME imageOpsCore pipeline; the
 * result is transferred back zero-copy. Any worker failure (spawn, script,
 * timeout) falls back to the pixel-identical synchronous pipeline above —
 * enhancement stays best-effort by contract, so callers keep their existing
 * try/catch semantics.
 */
export async function preprocessImageForOcrAsync(
  source: CanvasImageSource,
  opts: OcrPreprocessOptions = {},
): Promise<OcrPreprocessResult> {
  const { maxPixels = 16_000_000 } = opts;
  const canvas = sourceToCanvas(source, maxPixels);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('ocr-preprocess: 2d context unavailable');
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  try {
    if (!isImageOpsWorkerAvailable()) throw new Error('imageops unavailable');
    // Owned copy for the transfer: imgData stays intact for the sync fallback.
    const owned = new Uint8ClampedArray(imgData.data);
    const res = await preprocessRgbaInWorker(
      owned.buffer as ArrayBuffer,
      canvas.width,
      canvas.height,
      opts,
    );
    applyRgbaToCanvas(canvas, new Uint8ClampedArray(res.buf), res.width, res.height);
    return { canvas, stats: res.stats };
  } catch {
    const core = preprocessRgbaCore(
      { data: new Uint8ClampedArray(imgData.data), width: canvas.width, height: canvas.height },
      rotateOnMainThread,
      opts,
    );
    applyRgbaToCanvas(canvas, core.rgba, core.width, core.height);
    return { canvas, stats: core.stats };
  }
}
