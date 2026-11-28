/// <reference lib="webworker" />
// OCR preprocess worker (v3.8.9, Task 55) — runs the enhance pipeline
// (grayscale → percentile stretch → skew estimate/rotate → Otsu → denoise)
// OFF the main thread. The algorithm lives in ONE place (ocrEngine.ts
// `preprocessRgbaCore`); this file only adapts the environment:
// OffscreenCanvas for the de-skew rotation, transferable ArrayBuffers for
// the pixel payload (zero-copy both ways).
//
// Protocol (request → response, matched by `id`):
//   { id, buf: ArrayBuffer(RGBA), width, height, opts? }
// → { id, buf: ArrayBuffer(RGBA), width, height, stats }   on success
// → { id, error: string }                                  on failure
// The request buffer is received as transferred (detached from the sender);
// the response buffer is transferred back. Failure messages let the main
// thread fall back to the synchronous pipeline (best-effort semantics).

import {
  makeRotateRgba,
  preprocessRgbaCore,
  type OcrPreprocessOptions,
} from './ocrEngine';

interface PreprocessRequest {
  id: number;
  buf: ArrayBuffer;
  width: number;
  height: number;
  opts?: OcrPreprocessOptions;
}

interface PreprocessResponse {
  id: number;
  buf?: ArrayBuffer;
  width?: number;
  height?: number;
  stats?: import('./ocrEngine').OcrPreprocessStats;
  error?: string;
}

const rotate = makeRotateRgba((w, h) => new OffscreenCanvas(w, h));

const ctx = self as unknown as Worker;

ctx.onmessage = (e: MessageEvent<PreprocessRequest>) => {
  const { id, buf, width, height, opts } = e.data;
  try {
    const core = preprocessRgbaCore(
      { data: new Uint8ClampedArray(buf), width, height },
      rotate,
      opts,
    );
    const out = core.rgba.buffer as ArrayBuffer;
    const res: PreprocessResponse = {
      id,
      buf: out,
      width: core.width,
      height: core.height,
      stats: core.stats,
    };
    ctx.postMessage(res, [out]);
  } catch (error) {
    const res: PreprocessResponse = {
      id,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
    ctx.postMessage(res);
  }
};
