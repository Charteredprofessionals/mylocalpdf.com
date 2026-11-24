"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.writeGrayToRgba = exports.stretchContrastInto = exports.percentileLowHigh = exports.otsuThreshold = exports.grayscaleFromRgba = exports.estimateSkewAngle = exports.downscaleBinaryMax = exports.denoiseBinaryInto = exports.binarizeInto = void 0;
exports.rotateCanvas = rotateCanvas;
exports.loadImageFromUrl = loadImageFromUrl;
exports.preprocessImageForOcr = preprocessImageForOcr;
exports.preprocessImageForOcrAsync = preprocessImageForOcrAsync;
const imageOpsCore_1 = require("./imageOpsCore");
const imageOpsClient_1 = require("./imageOpsClient");
// The pure core + types moved to imageOpsCore.ts (Task 58); re-exported here so
// existing import sites (`@/engine/ocrEngine`) keep working unchanged.
var imageOpsCore_2 = require("./imageOpsCore");
Object.defineProperty(exports, "binarizeInto", { enumerable: true, get: function () { return imageOpsCore_2.binarizeInto; } });
Object.defineProperty(exports, "denoiseBinaryInto", { enumerable: true, get: function () { return imageOpsCore_2.denoiseBinaryInto; } });
Object.defineProperty(exports, "downscaleBinaryMax", { enumerable: true, get: function () { return imageOpsCore_2.downscaleBinaryMax; } });
Object.defineProperty(exports, "estimateSkewAngle", { enumerable: true, get: function () { return imageOpsCore_2.estimateSkewAngle; } });
Object.defineProperty(exports, "grayscaleFromRgba", { enumerable: true, get: function () { return imageOpsCore_2.grayscaleFromRgba; } });
Object.defineProperty(exports, "otsuThreshold", { enumerable: true, get: function () { return imageOpsCore_2.otsuThreshold; } });
Object.defineProperty(exports, "percentileLowHigh", { enumerable: true, get: function () { return imageOpsCore_2.percentileLowHigh; } });
Object.defineProperty(exports, "stretchContrastInto", { enumerable: true, get: function () { return imageOpsCore_2.stretchContrastInto; } });
Object.defineProperty(exports, "writeGrayToRgba", { enumerable: true, get: function () { return imageOpsCore_2.writeGrayToRgba; } });
/* --------------------------- canvas glue --------------------------- */
function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
}
/** Draw an image source onto a fresh canvas, respecting a pixel-area ceiling. */
function sourceToCanvas(source, maxPixels) {
    const natW = source.naturalWidth || source.width || source.videoWidth;
    const natH = source.naturalHeight || source.height || source.videoHeight;
    if (!natW || !natH)
        throw new Error('ocr-preprocess: source has no dimensions');
    let k = 1;
    if (natW * natH > maxPixels)
        k = Math.sqrt(maxPixels / (natW * natH));
    const c = makeCanvas(Math.max(1, Math.round(natW * k)), Math.max(1, Math.round(natH * k)));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx)
        throw new Error('ocr-preprocess: 2d context unavailable');
    ctx.imageSmoothingEnabled = k < 1;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c;
}
/** Rotate a canvas by `deg` (canvas convention: positive = clockwise), bounds-expanding. */
function rotateCanvas(src, deg) {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const w = src.width;
    const h = src.height;
    const outW = Math.ceil(w * cos + h * sin);
    const outH = Math.ceil(w * sin + h * cos);
    const out = makeCanvas(outW, outH);
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx)
        throw new Error('ocr-preprocess: 2d context unavailable');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(rad);
    ctx.drawImage(src, -w / 2, -h / 2);
    return out;
}
function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('ocr-preprocess: image decode failed'));
        img.src = url;
    });
}
/** Main-thread rotation factory for the shared pure core. */
const rotateOnMainThread = (0, imageOpsCore_1.makeRotateRgba)((w, h) => makeCanvas(w, h));
/** Write an enhanced RGBA buffer back onto a canvas (resizing when rotation changed the bounds). */
function applyRgbaToCanvas(canvas, rgba, w, h) {
    if (canvas.width !== w)
        canvas.width = w;
    if (canvas.height !== h)
        canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx)
        throw new Error('ocr-preprocess: 2d context unavailable');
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
function preprocessImageForOcr(source, opts = {}) {
    const { maxPixels = 16000000 } = opts;
    const canvas = sourceToCanvas(source, maxPixels);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx)
        throw new Error('ocr-preprocess: 2d context unavailable');
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const core = (0, imageOpsCore_1.preprocessRgbaCore)({ data: new Uint8ClampedArray(imgData.data), width: canvas.width, height: canvas.height }, rotateOnMainThread, opts);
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
async function preprocessImageForOcrAsync(source, opts = {}) {
    const { maxPixels = 16000000 } = opts;
    const canvas = sourceToCanvas(source, maxPixels);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx)
        throw new Error('ocr-preprocess: 2d context unavailable');
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    try {
        if (!(0, imageOpsClient_1.isImageOpsWorkerAvailable)())
            throw new Error('imageops unavailable');
        // Owned copy for the transfer: imgData stays intact for the sync fallback.
        const owned = new Uint8ClampedArray(imgData.data);
        const res = await (0, imageOpsClient_1.preprocessRgbaInWorker)(owned.buffer, canvas.width, canvas.height, opts);
        applyRgbaToCanvas(canvas, new Uint8ClampedArray(res.buf), res.width, res.height);
        return { canvas, stats: res.stats };
    }
    catch {
        const core = (0, imageOpsCore_1.preprocessRgbaCore)({ data: new Uint8ClampedArray(imgData.data), width: canvas.width, height: canvas.height }, rotateOnMainThread, opts);
        applyRgbaToCanvas(canvas, core.rgba, core.width, core.height);
        return { canvas, stats: core.stats };
    }
}
