// Advanced OCR pre-processing engine.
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
// The pixel core is pure (Uint8Array in/out) so it is unit-testable under
// Node; only the glue touches canvas/DOM. Self-contained — no internal imports.

export interface OcrPreprocessOptions {
  /** Estimate and correct page skew (default true). */
  deskew?: boolean;
  /** Percentile contrast stretch before binarization (default true). */
  contrast?: boolean;
  /** Otsu binarization + speckle denoise (default true). */
  binarize?: boolean;
  /** Largest skew angle considered, in degrees (default 12). */
  maxDeskewDeg?: number;
  /** Skew angles below this magnitude are ignored (default 0.4 deg). */
  minDeskewDeg?: number;
  /** Hard pixel-area ceiling; larger sources are proportionally downscaled (default 16 MP). */
  maxPixels?: number;
}

export interface OcrPreprocessStats {
  width: number;
  height: number;
  /** true when the luminance range was remapped. */
  contrastStretched: boolean;
  lowPercentile: number;
  highPercentile: number;
  otsuThreshold: number;
  /** pixels flipped by the speckle filter. */
  denoisedPixels: number;
  /** estimated skew in degrees (positive = text descends to the right). */
  deskewAngleDeg: number;
  /** whether a corrective rotation was applied. */
  deskewApplied: boolean;
  durationMs: number;
}

export interface OcrPreprocessResult {
  canvas: HTMLCanvasElement;
  stats: OcrPreprocessStats;
}

/* ------------------------- pure pixel core ------------------------- */

/** BT.601 luminance from an RGBA buffer. */
export function grayscaleFromRgba(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const n = w * h;
  const gray = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    gray[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
  }
  return gray;
}

/** Write a grayscale buffer back into an RGBA buffer (opaque, channel-replicated). */
export function writeGrayToRgba(gray: Uint8Array, rgba: Uint8ClampedArray): void {
  const n = gray.length;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    rgba[p] = gray[i];
    rgba[p + 1] = gray[i];
    rgba[p + 2] = gray[i];
    rgba[p + 3] = 255;
  }
}

/** Low/high percentile cut points of the luminance histogram. */
export function percentileLowHigh(gray: Uint8Array, lowPct: number, highPct: number): { low: number; high: number } {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  const lowTarget = (total * lowPct) / 100;
  const highTarget = (total * highPct) / 100;
  let low = 0;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= total - highTarget) {
      high = v;
      break;
    }
  }
  if (high <= low) {
    low = 0;
    high = 255;
  }
  return { low, high };
}

/**
 * Remap luminance from [low, high] to the full [0, 255] range, in place.
 * Values below/above the band clamp to 0/255.
 */
export function stretchContrastInto(gray: Uint8Array, low: number, high: number): void {
  const scale = 255 / (high - low);
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    gray[i] = v <= low ? 0 : v >= high ? 255 : (v - low) * scale;
  }
}

/**
 * Otsu's method — the threshold maximizing between-class variance.
 * When the optimum is a plateau (e.g. perfectly bimodal spikes) the midpoint
 * of the plateau is returned, which also centres the cut in the histogram
 * valley. Returns 128 for degenerate (uniform) images.
 */
export function otsuThreshold(gray: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v];
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let tLo = 128;
  let tHi = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      tLo = t;
      tHi = t;
    } else if (between === best && best >= 0) {
      tHi = t;
    }
  }
  return Math.round((tLo + tHi) / 2);
}

/** Threshold to black (0) text on white (255), in place. */
export function binarizeInto(gray: Uint8Array, threshold: number): void {
  for (let i = 0; i < gray.length; i++) {
    gray[i] = gray[i] <= threshold ? 0 : 255;
  }
}

/**
 * Remove salt-and-pepper specks from a binary image, in place.
 * A black pixel with <=1 black neighbour becomes white; a white pixel with
 * >=7 black neighbours becomes black. Returns the number of flipped pixels.
 */
export function denoiseBinaryInto(bin: Uint8Array, w: number, h: number): number {
  const src = bin.slice();
  let flipped = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let black = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = x + dx;
          if (xx >= 0 && xx < w && src[yy * w + xx] === 0) black++;
        }
      }
      if (src[i] === 0 && black <= 1) {
        bin[i] = 255;
        flipped++;
      } else if (src[i] !== 0 && black >= 7) {
        bin[i] = 0;
        flipped++;
      }
    }
  }
  return flipped;
}

/** Block-max downscale of a binary image (any dark pixel darkens the block). */
export function downscaleBinaryMax(
  bin: Uint8Array,
  w: number,
  h: number,
  targetW: number,
): { data: Uint8Array; w: number; h: number } {
  const tw = Math.max(1, Math.min(targetW, w));
  const k = w / tw;
  const th = Math.max(1, Math.round(h / k));
  const out = new Uint8Array(tw * th).fill(255);
  for (let ty = 0; ty < th; ty++) {
    const y0 = Math.floor(ty * k);
    const y1 = Math.min(h, Math.max(y0 + 1, Math.floor((ty + 1) * k)));
    for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.floor(tx * k);
      const x1 = Math.min(w, Math.max(x0 + 1, Math.floor((tx + 1) * k)));
      let dark = false;
      for (let y = y0; y < y1 && !dark; y++) {
        for (let x = x0; x < x1; x++) {
          if (bin[y * w + x] === 0) {
            dark = true;
            break;
          }
        }
      }
      if (dark) out[ty * tw + tx] = 0;
    }
  }
  return { data: out, w: tw, h: th };
}

/**
 * Postl projection-profile skew estimation on a binary image.
 * For candidate shear angles the row-sum profile is computed; when text lines
 * align, the profile is peaky, maximizing the sum of squared row-to-row
 * differences. Coarse 1 deg sweep, then 0.25 deg refinement.
 * Returns the estimated skew in degrees (positive = lines descend to the
 * right in image coordinates); 0 for blank/degenerate images.
 */
export function estimateSkewAngle(bin: Uint8Array, w: number, h: number, maxDeg = 12): number {
  const small = downscaleBinaryMax(bin, w, h, 220);
  const sw = small.w;
  const sh = small.h;
  const rows = new Int32Array(sh);

  const scoreAngle = (deg: number): number => {
    const tan = Math.tan((deg * Math.PI) / 180);
    const cx = sw / 2;
    rows.fill(0);
    for (let y = 0; y < sh; y++) {
      const base = y * sw;
      for (let x = 0; x < sw; x++) {
        if (small.data[base + x] !== 0) continue;
        const r = Math.round(y - (x - cx) * tan);
        if (r >= 0 && r < sh) rows[r]++;
      }
    }
    let score = 0;
    for (let r = 1; r < sh; r++) {
      const d = rows[r] - rows[r - 1];
      score += d * d;
    }
    return score;
  };

  let bestDeg = 0;
  let bestScore = scoreAngle(0);
  for (let deg = -maxDeg; deg <= maxDeg; deg += 1) {
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestDeg = deg;
    }
  }
  const lo = Math.max(-maxDeg, bestDeg - 1);
  const hi = Math.min(maxDeg, bestDeg + 1);
  for (let deg = lo; deg <= hi + 1e-9; deg += 0.25) {
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestDeg = deg;
    }
  }
  return Math.round(bestDeg * 100) / 100;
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

/* --------------------------- orchestrator --------------------------- */

/**
 * Enhance a page image for OCR: contrast stretch, deskew, Otsu binarization,
 * speckle denoise. Returns a new canvas plus measurable stats. Throws only on
 * environmental failures (no 2d context, undecodable source) — a degraded
 * image always yields *some* output, never an exception path in the caller.
 */
export function preprocessImageForOcr(
  source: CanvasImageSource,
  opts: OcrPreprocessOptions = {},
): OcrPreprocessResult {
  const t0 = performance.now();
  const {
    deskew = true,
    contrast = true,
    binarize = true,
    maxDeskewDeg = 12,
    minDeskewDeg = 0.4,
    maxPixels = 16_000_000,
  } = opts;

  const canvas = sourceToCanvas(source, maxPixels);
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('ocr-preprocess: 2d context unavailable');

  const stats: OcrPreprocessStats = {
    width: w,
    height: h,
    contrastStretched: false,
    lowPercentile: 0,
    highPercentile: 255,
    otsuThreshold: 128,
    denoisedPixels: 0,
    deskewAngleDeg: 0,
    deskewApplied: false,
    durationMs: 0,
  };

  // 1+2. grayscale + percentile contrast stretch (robust to outlier specks).
  const imgData = ctx.getImageData(0, 0, w, h);
  const gray = grayscaleFromRgba(imgData.data, w, h);
  if (contrast) {
    const { low, high } = percentileLowHigh(gray, 1, 99.5);
    if (!(low <= 4 && high >= 251)) {
      stretchContrastInto(gray, low, high);
      stats.contrastStretched = true;
      stats.lowPercentile = low;
      stats.highPercentile = high;
    }
  }
  writeGrayToRgba(gray, imgData.data);
  ctx.putImageData(imgData, 0, 0);

  // 3a. estimate skew on a throwaway binary of the stretched image.
  if (deskew) {
    const probe = gray.slice();
    binarizeInto(probe, otsuThreshold(probe));
    const angle = estimateSkewAngle(probe, w, h, maxDeskewDeg);
    stats.deskewAngleDeg = angle;
    if (Math.abs(angle) >= minDeskewDeg && Math.abs(angle) <= maxDeskewDeg) {
      // angle is the measured skew; the corrective rotation is its negative.
      const corrected = rotateCanvas(canvas, -angle);
      canvas.width = corrected.width;
      canvas.height = corrected.height;
      const cctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!cctx) throw new Error('ocr-preprocess: 2d context unavailable');
      cctx.drawImage(corrected, 0, 0);
      stats.deskewApplied = true;
    }
  }

  // 3b+4. final Otsu binarization + speckle denoise on the oriented image.
  if (binarize) {
    const fw = canvas.width;
    const fh = canvas.height;
    const fctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!fctx) throw new Error('ocr-preprocess: 2d context unavailable');
    const fimg = fctx.getImageData(0, 0, fw, fh);
    const fgray = grayscaleFromRgba(fimg.data, fw, fh);
    const t = otsuThreshold(fgray);
    stats.otsuThreshold = t;
    binarizeInto(fgray, t);
    stats.denoisedPixels = denoiseBinaryInto(fgray, fw, fh);
    writeGrayToRgba(fgray, fimg.data);
    fctx.putImageData(fimg, 0, 0);
  }

  stats.durationMs = Math.round(performance.now() - t0);
  return { canvas, stats };
}
