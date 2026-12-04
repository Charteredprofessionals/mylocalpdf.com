// Main-thread client for the imageops worker (public/workers/imageops.worker.js,
// generated from src/engine/imageOpsWorker.ts — ADR-0010).
//
// Design:
//   - Lazily spawns ONE shared classic worker by URL string (the app's
//     established public-asset worker pattern; CSP `worker-src 'self'` covers it).
//   - Every request transfers its input ArrayBuffer (zero-copy) and the worker
//     transfers the result back. Callers pass an OWNED copy — never a view over
//     buffers referenced by app state (same discipline as the pdf.js data handoff).
//   - Any failure (spawn error, 404, script error, timeout) permanently disables
//     the worker path for the session (`disabled` latch) — callers fall back to
//     the IDENTICAL synchronous pipeline in imageOpsCore.ts, so a broken worker
//     can only cost latency, never correctness.
//
// The heavy per-page math this offloads (OCR enhance on up-to-16 MP scans,
// gray/Otsu/1-bit packing in Compress/Unlock rasterize) used to run fully on
// the main thread and stalled typing/tool interactions for hundreds of ms.

import type { OcrPreprocessOptions, OcrPreprocessStats } from './imageOpsCore';

const WORKER_URL = '/workers/imageops.worker.js';

export interface ImageOpsPreprocessOk {
  id: number;
  buf: ArrayBuffer;
  width: number;
  height: number;
  stats: OcrPreprocessStats;
}

export interface ImageOpsGrayOk {
  id: number;
  buf: ArrayBuffer;
}

export interface ImageOpsBwPackOk {
  id: number;
  buf: ArrayBuffer;
  width: number;
  height: number;
  threshold: number;
}

interface PendingEntry {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let worker: Worker | null = null;
let disabled = false;
let nextId = 1;
const pending = new Map<number, PendingEntry>();

function ensureWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(WORKER_URL);
  } catch {
    disabled = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent) => {
    const msg = e.data as { id?: number; error?: string };
    if (typeof msg?.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    // Bug-Hunt C4 — the worker signals failures as {id, error}; resolving them
    // as success silently produced empty gray/bw buffers downstream. Reject so
    // every caller takes its designed synchronous fallback.
    if (msg.error) {
      entry.reject(new Error(`imageops worker error: ${msg.error}`));
      return;
    }
    entry.resolve(msg);
  };
  worker.onerror = () => {
    // Fatal (missing file / script error / network): never retry this session —
    // every current and future caller takes the synchronous fallback instead.
    disabled = true;
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('imageops worker failed'));
    }
    pending.clear();
    try {
      worker?.terminate();
    } catch {
      // already dead
    }
    worker = null;
  };
  return worker;
}

function runOp<T>(payload: Record<string, unknown>, transfer: Transferable[], timeoutMs: number): Promise<T> {
  if (disabled) return Promise.reject(new Error('imageops disabled'));
  const w = ensureWorker();
  if (!w) return Promise.reject(new Error('imageops unavailable'));
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('imageops timeout'));
    }, timeoutMs);
    pending.set(id, {
      resolve: resolve as unknown as (value: unknown) => void,
      reject,
      timer,
    });
    try {
      w.postMessage({ ...payload, id }, transfer);
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** True while the worker path is usable (never after a fatal error). */
export function isImageOpsWorkerAvailable(): boolean {
  return !disabled && typeof Worker !== 'undefined';
}

/** OCR enhance over a transferred RGBA buffer. 30 s cap: a 16 MP enhance is normally ≪1 s. */
export function preprocessRgbaInWorker(
  buf: ArrayBuffer,
  width: number,
  height: number,
  opts?: OcrPreprocessOptions,
): Promise<ImageOpsPreprocessOk> {
  return runOp({ type: 'preprocess', buf, width, height, opts }, [buf], 30000);
}

/** RGBA → 8-bit gray over a transferred buffer. */
export function rgbaToGrayInWorker(buf: ArrayBuffer): Promise<ImageOpsGrayOk> {
  return runOp({ type: 'gray', buf }, [buf], 20000);
}

/** RGBA → Otsu-thresholded 1-bit packed rows over a transferred buffer. */
export function bwPackInWorker(buf: ArrayBuffer, width: number, height: number): Promise<ImageOpsBwPackOk> {
  return runOp({ type: 'bwpack', buf, width, height }, [buf], 20000);
}
