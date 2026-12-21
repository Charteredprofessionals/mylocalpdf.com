// Standalone scan cleanup — visual deskew + background whitening + optional
// black-and-white binarization, rebuilt into a new PDF (Task 91).
//
// Pipeline per scoped page: pdf.js render at the chosen DPI → skew estimate
// (horizontal-projection variance over the binarized point cloud, ±12° at
// 0.25° steps) → bitmap rotation → levels-based background whitening →
// optional Otsu 1:1 binarization → JPEG (color/gray) or PNG (b/w) embed.
// Pages OUT of scope are copied VERBATIM from the source document
// (pdf-lib copyPages), so "current page only" never rewrites the rest and the
// output keeps the original page order, sizes and count — annotations in the
// editor stay valid after an Apply-to-Document reload.
//
// Destructive by design (same contract as rasterize): a cleaned page carries
// no text layer — the modal states this; Advanced OCR can re-add searchability.

import { PDFDocument } from 'pdf-lib';
import type { PdfDocumentProxy, PageImageData } from './pdfRenderer';
import { renderPageToImageData } from './pdfRenderer';
import { savePdfBytes } from './pdfSave';
import { logAction } from './audit';

export interface ScanCleanupOptions {
  /** straighten tilted scans (±12°) via projection-variance deskew */
  deskew: boolean;
  /** stretch levels so dingy gray backgrounds go white */
  whiten: boolean;
  /** crisp 1:1 black-and-white (Otsu threshold) */
  binarize: boolean;
  /** render DPI for the rebuild */
  dpi: number;
}

export interface ScanPageResult {
  /** 0-based position in the pages array that was processed */
  seq: number;
  /** correction angle applied (degrees) */
  angle: number;
}

export interface ScanCleanupResult {
  bytes: Uint8Array;
  pages: ScanPageResult[];
}

const MAX_SKEW_DEG = 12;
const SKEW_STEP_DEG = 0.25;
const SKEW_TARGET_WIDTH = 500; // analysis downscale width (px)
const MAX_DARK_SAMPLES = 60000;
const WHITE_PERCENTILE = 0.97;

// ---- skew estimation ----

interface DarkPoint {
  x: number;
  y: number;
}

function downsampleDarkPoints(data: Uint8ClampedArray, width: number, height: number): DarkPoint[] {
  const step = Math.max(1, Math.floor(width / SKEW_TARGET_WIDTH));
  const sw = Math.ceil(width / step);
  const sh = Math.ceil(height / step);
  // Otsu threshold on the downsampled luminance — robust against dingy scans
  const luma = new Uint8Array(sw * sh);
  const hist = new Uint32Array(256);
  let idx = 0;
  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const px = (sy * step * width + sx * step) * 4;
      const l = (data[px] * 77 + data[px + 1] * 150 + data[px + 2] * 29) >> 8;
      luma[idx++] = l;
      hist[l]++;
    }
  }
  const total = sw * sh;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  const points: DarkPoint[] = [];
  idx = 0;
  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++, idx++) {
      if (luma[idx] < threshold) {
        if (points.length < MAX_DARK_SAMPLES) points.push({ x: sx * step, y: sy * step });
      }
    }
  }
  return points;
}

/**
 * Estimate the TILT angle θ_max: rotate the dark point cloud by candidate
 * angles, histogram the y' coordinate, and pick the angle whose horizontal
 * projection has the highest variance (text rows collapse into sharp bands
 * when measured along the tilt). STRAIGHT text measures θ_max ≈ 0; the
 * CORRECTION applied to the bitmap is −θ_max (applying +θ_max doubles the
 * tilt — proven by the Task-91 E2E second-pass round trip).
 */
function estimateSkew(points: DarkPoint[]): number {
  if (points.length < 200) return 0;
  let bestAngle = 0;
  let bestScore = -1;
  for (let deg = -MAX_SKEW_DEG; deg <= MAX_SKEW_DEG + 1e-9; deg += SKEW_STEP_DEG) {
    const r = (deg * Math.PI) / 180;
    const s = Math.sin(r);
    const c = Math.cos(r);
    // projected y' = -x·sin(r) + y·cos(r); rotate the cloud by −r and the
    // projection collapses text rows into sharp bands at the true tilt
    let minY = Infinity;
    let maxY = -Infinity;
    const proj = new Float64Array(points.length);
    for (let i = 0; i < points.length; i++) {
      const y = -points[i].x * s + points[i].y * c;
      proj[i] = y;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const bins = Math.max(1, Math.ceil(maxY - minY) + 1);
    const counts = new Float64Array(bins);
    for (let i = 0; i < points.length; i++) {
      counts[Math.min(bins - 1, Math.max(0, Math.round(proj[i] - minY)))]++;
    }
    let mean = 0;
    for (let i = 0; i < bins; i++) mean += counts[i];
    mean /= bins;
    let v = 0;
    for (let i = 0; i < bins; i++) {
      const d = counts[i] - mean;
      v += d * d;
    }
    if (v > bestScore) {
      bestScore = v;
      bestAngle = deg;
    }
  }
  return bestAngle;
}

// ---- pixel passes ----

/** Rotate the bitmap by `angleDeg` around its center (white-filled). */
function rotateBitmap(src: HTMLCanvasElement, angleDeg: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { alpha: false });
  if (!ctx) return src;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

/** Levels stretch: map the 97th-percentile luminance to pure white. */
function whitenPixels(data: Uint8ClampedArray): void {
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const l = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    hist[l]++;
  }
  const total = data.length / 4;
  let cum = 0;
  let whitePoint = 255;
  for (let t = 0; t < 256; t++) {
    cum += hist[t];
    if (cum >= total * WHITE_PERCENTILE) {
      whitePoint = Math.max(t, 1);
      break;
    }
  }
  const alpha = 255 / whitePoint;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = Math.min(255, data[i] * alpha);
    data[i + 1] = Math.min(255, data[i + 1] * alpha);
    data[i + 2] = Math.min(255, data[i + 2] * alpha);
  }
}

/** Otsu threshold on luminance → pure black / pure white RGB. */
function binarizePixels(data: Uint8ClampedArray): void {
  const hist = new Uint32Array(256);
  const luma = new Uint8Array(data.length / 4);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    const l = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    luma[j] = l;
    hist[l]++;
  }
  const total = luma.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    const v = luma[j] >= threshold ? 255 : 0;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
}

async function canvasToBytes(canvas: HTMLCanvasElement, binarize: boolean): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('canvas encode failed'))),
      binarize ? 'image/png' : 'image/jpeg',
      binarize ? undefined : 0.85,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function imageToCanvas(img: PageImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return canvas;
}

/**
 * Clean the scoped pages and rebuild the document. `scope` lists the
 * 0-based positions in `pages` to process; everything else is copied
 * verbatim. Returns the new PDF bytes plus the per-page correction angles.
 */
export async function cleanupScanToPdfBytes(
  pdfDoc: PdfDocumentProxy,
  sourceBytes: Uint8Array,
  pages: Array<{ originalIndex: number; isBlank: boolean; rotation: number; width: number; height: number }>,
  scope: number[],
  options: ScanCleanupOptions,
  onProgress?: (p: number, label: string) => void,
): Promise<ScanCleanupResult> {
  const scale = options.dpi / 72;
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const results: ScanPageResult[] = [];
  const scopeSet = new Set(scope);
  const total = Math.max(1, scope.length);

  for (let seq = 0; seq < pages.length; seq++) {
    const p = pages[seq];
    const effW = p.rotation === 90 || p.rotation === 270 ? p.height : p.width;
    const effH = p.rotation === 90 || p.rotation === 270 ? p.width : p.height;

    if (p.isBlank || p.originalIndex < 0 || !scopeSet.has(seq)) {
      if (p.isBlank || p.originalIndex < 0) {
        out.addPage([effW, effH]); // blank stays blank, same size
        continue;
      }
      // verbatim copy of an out-of-scope page — content streams, annotations
      // and images stay byte-identical; only scoped pages are rebuilt
      const [copied] = await out.copyPages(srcDoc, [p.originalIndex]);
      out.addPage(copied);
      continue;
    }

    onProgress?.(results.length / total, `Page ${seq + 1}: rendering…`);
    const pxW = Math.max(64, Math.round(effW * scale));
    const img = await renderPageToImageData(pdfDoc, p.originalIndex, p.rotation as never, pxW);
    let canvas = imageToCanvas(img);
    let correction = 0;
    if (options.deskew) {
      onProgress?.(results.length / total, `Page ${seq + 1}: measuring skew…`);
      const points = downsampleDarkPoints(img.data, img.width, img.height);
      const tilt = estimateSkew(points);
      correction = -tilt; // straighten: rotate OPPOSITE the measured tilt
      if (Math.abs(correction) >= 0.25) {
        canvas = rotateBitmap(canvas, correction);
      }
    }
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (options.whiten && !options.binarize) whitenPixels(imageData.data);
    if (options.binarize) binarizePixels(imageData.data);
    if (options.whiten || options.binarize) ctx.putImageData(imageData, 0, 0);
    const bytes = await canvasToBytes(canvas, options.binarize);
    const embedded = options.binarize ? await out.embedPng(bytes) : await out.embedJpg(bytes);
    const page = out.addPage([effW, effH]);
    page.drawImage(embedded, { x: 0, y: 0, width: effW, height: effH });
    results.push({ seq, angle: correction });
    onProgress?.(
      results.length / total,
      `Page ${seq + 1} cleaned${correction ? ` (${correction > 0 ? '+' : ''}${correction.toFixed(2)}°)` : ''}`,
    );
  }

  out.setProducer('PdfEditor');
  logAction('scan-cleanup', 'rebuild', `${results.length}/${pages.length} pages @${options.dpi}dpi`);
  return { bytes: await savePdfBytes(out), pages: results };
}
