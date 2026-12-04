// Pure image-operation core — ONE algorithm source for the main thread AND the
// imageops worker (v3.11.0, Task 58; fulfills the parked ADR-006 promise).
//
// Everything in this file is DOM-free (typed arrays in/out) so it is
// unit-testable under Node/Bun and bundles cleanly into a Web Worker. The only
// deliberately environment-dependent piece is `makeRotateRgba`, which receives
// a canvas factory (HTMLCanvasElement on the main thread, OffscreenCanvas in
// the worker) — pixel smoothing semantics stay identical in both.
//
// Provenance:
//   - grayscaleFromRgba … estimateSkewAngle moved verbatim from ocrEngine.ts
//     (previously "self-contained — no internal imports"; relocated here so the
//     worker bundle carries the SAME code the main thread runs).
//   - rgbaToGray / otsuThresholdFirstMax / grayToBitPack moved verbatim from
//     pdfExporter.ts (rasterize Compress/Unlock pipeline).
//   - preprocessRgbaCore is the buffer-based equivalent of the old
//     canvas-bound orchestrator in ocrEngine.ts (pixel-identical pipeline
//     order; the orchestrator there now delegates here).
//
// NEVER duplicate this math in a second place — import it (ADR-0010).

/* --------------------- OCR enhance: pure pixel core --------------------- */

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
  /** Pipeline INPUT frame dims (pre-deskew; post sourceToCanvas downscale) — the anchor frame for the C5 inverse box mapping. */
  inputWidth: number;
  inputHeight: number;
  /** FINAL frame dims (post-deskew rotation when one was applied). */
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

/* --------------------- buffer rotation (canvas-backed) --------------------- */

/** Minimal 2D-context surface shared by CanvasRenderingContext2D and OffscreenCanvasRenderingContext2D. */
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Anything with a 2D context — HTMLCanvasElement (main thread) or OffscreenCanvas (worker). */
interface RotateCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d', opts?: { willReadFrequently?: boolean }): Ctx2D | null;
}

/** A rotation over RGBA buffers: (rgba, w, h, deg) → rotated RGBA (bounds-expanding, white-filled). */
export type RotateRgbaFn = (
  rgba: Uint8ClampedArray<ArrayBuffer>,
  w: number,
  h: number,
  deg: number,
) => { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number };

/**
 * Build a buffer-rotation function over the given canvas factory. The pixel
 * path mirrors ocrEngine.rotateCanvas exactly (white fill, high smoothing,
 * center translate + rotate, top-left draw) so main-thread and worker outputs
 * are pixel-identical; only the canvas *kind* differs per environment.
 */
export function makeRotateRgba(canvasFactory: (w: number, h: number) => RotateCanvasLike): RotateRgbaFn {
  return (rgba, w, h, deg) => {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const outW = Math.ceil(w * cos + h * sin);
    const outH = Math.ceil(w * sin + h * cos);
    const temp = canvasFactory(w, h);
    temp.width = w;
    temp.height = h;
    const tctx = temp.getContext('2d', { willReadFrequently: true });
    if (!tctx) throw new Error('imageops: 2d context unavailable');
    tctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    const out = canvasFactory(outW, outH);
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d', { willReadFrequently: true });
    if (!octx) throw new Error('imageops: 2d context unavailable');
    octx.fillStyle = '#fff';
    octx.fillRect(0, 0, outW, outH);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.translate(outW / 2, outH / 2);
    octx.rotate(rad);
    octx.drawImage(temp as unknown as CanvasImageSource, -w / 2, -h / 2);
    const outData = octx.getImageData(0, 0, outW, outH);
    return { data: outData.data, width: outW, height: outH };
  };
}

/**
 * The full OCR enhance pipeline over an OWNED RGBA buffer (the caller's buffer
 * is mutated in place; pass a copy when the source must stay intact).
 * Pipeline order is pixel-identical to the historical canvas orchestrator:
 * grayscale → percentile stretch (skip when already full-range) → skew
 * estimate on a throwaway binary → corrective rotation (bounds-expanding) →
 * final Otsu binarize → speckle denoise.
 */
export function preprocessRgbaCore(
  input: { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number },
  rotate: RotateRgbaFn,
  opts: OcrPreprocessOptions = {},
): { rgba: Uint8ClampedArray<ArrayBuffer>; width: number; height: number; stats: OcrPreprocessStats } {
  const t0 = performance.now();
  const {
    deskew = true,
    contrast = true,
    binarize = true,
    maxDeskewDeg = 12,
    minDeskewDeg = 0.4,
  } = opts;

  let rgba = input.data;
  let w = input.width;
  let h = input.height;

  const stats: OcrPreprocessStats = {
    inputWidth: w,
    inputHeight: h,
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
  const gray = grayscaleFromRgba(rgba, w, h);
  if (contrast) {
    const { low, high } = percentileLowHigh(gray, 1, 99.5);
    if (!(low <= 4 && high >= 251)) {
      stretchContrastInto(gray, low, high);
      stats.contrastStretched = true;
      stats.lowPercentile = low;
      stats.highPercentile = high;
    }
  }
  writeGrayToRgba(gray, rgba);

  // 3a. estimate skew on a throwaway binary of the stretched image.
  if (deskew) {
    const probe = gray.slice();
    binarizeInto(probe, otsuThreshold(probe));
    const angle = estimateSkewAngle(probe, w, h, maxDeskewDeg);
    stats.deskewAngleDeg = angle;
    if (Math.abs(angle) >= minDeskewDeg && Math.abs(angle) <= maxDeskewDeg) {
      // angle is the measured skew; the corrective rotation is its negative.
      const rotated = rotate(rgba, w, h, -angle);
      rgba = rotated.data;
      w = rotated.width;
      h = rotated.height;
      stats.deskewApplied = true;
    }
  }

  // 3b+4. final Otsu binarization + speckle denoise on the oriented image.
  if (binarize) {
    const fgray = grayscaleFromRgba(rgba, w, h);
    const t = otsuThreshold(fgray);
    stats.otsuThreshold = t;
    binarizeInto(fgray, t);
    stats.denoisedPixels = denoiseBinaryInto(fgray, w, h);
    writeGrayToRgba(fgray, rgba);
  }

  stats.width = w;
  stats.height = h;
  stats.durationMs = Math.round(performance.now() - t0);
  return { rgba, width: w, height: h, stats };
}

/* --------------- deskew coordinate mapping (Bug-Hunt C5) --------------- */

/**
 * Analytic point map THROUGH the canvas rotation used by `makeRotateRgba` /
 * ocrEngine.rotateCanvas — same center, angle and bounds-expansion semantics
 * (y-down screen coordinates; positive deg = clockwise on screen):
 *
 *   q = R(rad) · (p − c_in) + c_out,   rad = deg·π/180
 *   c_in = (srcW/2, srcH/2)   c_out = (outW/2, outH/2)
 *
 * This is the pure counterpart of the pixel path: the pixel path DRAWS the
 * rotation, this computes coordinates through the identical transform (ONE
 * math source — ADR-0010). outW/outH come from the same expand formula the
 * pixel path uses, ceil(w·cos + h·sin) / ceil(w·sin + h·cos).
 */
export function mapPointThroughExpandRotation(
  x: number,
  y: number,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  deg: number,
): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = x - srcW / 2;
  const dy = y - srcH / 2;
  return {
    x: cos * dx - sin * dy + outW / 2,
    y: sin * dx + cos * dy + outH / 2,
  };
}

/**
 * Exact inverse of `mapPointThroughExpandRotation`: take a point in the
 * rotated (bounds-expanded) frame back into the source frame —
 * p = R(−rad) · (q − c_out) + c_in. This is what deskewed OCR word boxes
 * need (Bug-Hunt C5): Tesseract sees the deskewed raster, the page shows the
 * original skewed one.
 */
export function unmapPointThroughExpandRotation(
  x: number,
  y: number,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  deg: number,
): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = x - outW / 2;
  const dy = y - outH / 2;
  return {
    x: cos * dx + sin * dy + srcW / 2,
    y: -sin * dx + cos * dy + srcH / 2,
  };
}

/* ------------------- rasterize pixel math (Compress/Unlock) ------------------- */

/** ITU-R BT.601 luma — the same conversion scanners and image pipelines use. */
export function rgbaToGray(rgba: Uint8ClampedArray): Uint8Array {
  const n = rgba.length >> 2;
  const out = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = (rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114) | 0;
  }
  return out;
}

/**
 * Otsu's method over the gray histogram — picks the inter-class variance
 * maximum, so off-white/yellowed scans still split cleanly at the ink line
 * instead of relying on a fixed 128 cut.
 *
 * Distinct from `otsuThreshold` above (OCR enhance): this rasterize variant
 * keeps the FIRST variance maximum verbatim (historical pdfExporter behavior,
 * byte-exact for Compress/Unlock exports), while the OCR variant takes the
 * plateau midpoint. Both are preserved exactly as shipped.
 */
export function otsuThresholdFirstMax(gray: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 128;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

/**
 * Pack gray samples into 1-bit rows (MSB first, rows padded to byte
 * boundaries). DeviceGray 1-bit: sample 0 = black, 1 = white — so light
 * pixels (>= threshold) set their bit, ink stays 0.
 */
export function grayToBitPack(gray: Uint8Array, width: number, height: number, threshold: number): Uint8Array {
  const rowBytes = (width + 7) >> 3;
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes;
    const srcOff = y * width;
    for (let x = 0; x < width; x++) {
      if (gray[srcOff + x] >= threshold) {
        out[rowOff + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return out;
}
