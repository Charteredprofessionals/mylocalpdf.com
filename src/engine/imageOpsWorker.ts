/// <reference lib="webworker" />
// imageops worker (v3.11.0, Task 58) — runs pure pixel pipelines OFF the main
// thread. The algorithm lives in ONE place (src/engine/imageOpsCore.ts, ADR-0010);
// this file only adapts the worker environment: OffscreenCanvas for the de-skew
// rotation, transferable ArrayBuffers for pixel payloads (zero-copy both ways).
//
// SOURCE OF TRUTH: this file is COMPILED to public/workers/imageops.worker.js by
// `bun scripts/gen_imageops_worker.ts` (drift-checked in verify.sh). NEVER
// hand-edit the generated artifact — change the TS source and regenerate, the
// same discipline as every other vendored asset.
//
// Spawn pattern follows the app's established worker convention (pdf.js
// `workerSrc`, tesseract `workerPath`): a self-contained classic worker under
// public/, spawned by URL string. Turbopack cannot bundle
// `new Worker(new URL('./x.ts', import.meta.url))` for static exports (verified
// Task 56 — it emits a raw .ts asset), so a generated plain-JS file is the only
// ADR-0001-safe shape. Same-origin ⇒ `worker-src 'self'` already covers it.
//
// Protocol (request → response, matched by `id`):
//   { type:'preprocess', id, buf: ArrayBuffer(RGBA), width, height, opts? }
//     → { id, buf: ArrayBuffer(RGBA), width, height, stats }     on success
//   { type:'gray', id, buf: ArrayBuffer(RGBA) }
//     → { id, buf: ArrayBuffer(gray, 1 byte/px) }
//   { type:'bwpack', id, buf: ArrayBuffer(RGBA), width, height }
//     → { id, buf: ArrayBuffer(1-bit packed), width, height, threshold }
//   any failure → { id, error: string }   (main thread falls back to the
//                                          identical synchronous pipeline)
// The request buffer arrives transferred (detached from the sender); the
// response buffer is transferred back.

import {
  grayToBitPack,
  makeRotateRgba,
  otsuThresholdFirstMax,
  preprocessRgbaCore,
  rgbaToGray,
  type OcrPreprocessOptions,
} from './imageOpsCore';

interface WorkerMessage {
  id?: number;
  type?: string;
  buf?: ArrayBuffer;
  width?: number;
  height?: number;
  opts?: OcrPreprocessOptions;
}

const rotate = makeRotateRgba((w, h) => new OffscreenCanvas(w, h));

const scope = self as unknown as Worker;

scope.onmessage = (e: MessageEvent<WorkerMessage>) => {
  const msg = e.data;
  const id = typeof msg.id === 'number' ? msg.id : -1;
  const fail = (error: unknown) => {
    scope.postMessage({
      id,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  };
  try {
    if (msg.type === 'preprocess' && msg.buf) {
      const core = preprocessRgbaCore(
        { data: new Uint8ClampedArray(msg.buf), width: msg.width ?? 0, height: msg.height ?? 0 },
        rotate,
        msg.opts,
      );
      const out = core.rgba.buffer as ArrayBuffer;
      scope.postMessage({ id, buf: out, width: core.width, height: core.height, stats: core.stats }, [out]);
    } else if (msg.type === 'gray' && msg.buf) {
      const gray = rgbaToGray(new Uint8ClampedArray(msg.buf));
      const out = gray.buffer as ArrayBuffer;
      scope.postMessage({ id, buf: out }, [out]);
    } else if (msg.type === 'bwpack' && msg.buf) {
      const gray = rgbaToGray(new Uint8ClampedArray(msg.buf));
      const threshold = otsuThresholdFirstMax(gray);
      const packed = grayToBitPack(gray, msg.width ?? 0, msg.height ?? 0, threshold);
      const out = packed.buffer as ArrayBuffer;
      scope.postMessage({ id, buf: out, width: msg.width, height: msg.height, threshold }, [out]);
    } else {
      fail(new Error(`unknown imageops op: ${String(msg.type)}`));
    }
  } catch (error) {
    fail(error);
  }
};
