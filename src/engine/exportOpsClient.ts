// Main-thread client for the export worker (public/workers/export.worker.js,
// generated from src/engine/exportWorker.ts — Task 62, v3.14.0, ADR-0010
// discipline).
//
// Design (mirrors imageOpsClient.ts):
//   - Lazily spawns ONE shared classic worker by URL string (the app's
//     established public-asset worker pattern; CSP `worker-src 'self'` covers it).
//   - Requests are SERIALIZED (one op at a time) — the worker-side audit drain
//     stays ordered and pdf-lib memory stays single-document.
//   - Request payloads are NOT transferred (structured clone copies them), so
//     caller-owned buffers (store.fileBytes, attachment bytes) can never be
//     detached by the postMessage. Only RESPONSE buffers are transferred back.
//   - Any failure (spawn error, 404, script error, timeout) permanently disables
//     the worker path for the session (`disabled` latch) — callers fall back to
//     the IDENTICAL synchronous pipeline in pdfExporter.ts, so a broken worker
//     can only cost latency, never correctness.

const WORKER_URL = '/workers/export.worker.js';

export interface ExportWorkerOk {
  id: number;
  bytes?: Uint8Array;
  pendingBurn?: { intermediate: Uint8Array; editedPages: number[] };
  addedPages?: unknown[];
  startIndex?: number;
  /** Task 65: pipeline counters from the 'export' op (ExportPipelineStats). */
  stats?: { sourceParses: number; copyBatches: number; copiedPages: number };
  audit?: Array<{ ts: string; action: string; target: string; detail?: string }>;
  attachmentApply?: unknown;
  redactStats?: unknown;
  error?: string;
}

export type ExportOpName =
  | 'export'
  | 'merge'
  | 'extract'
  | 'images'
  | 'blank'
  // Task 65 office-conversion ops (packaging/rendering off the main thread):
  | 'lines'
  | 'docxpdf'
  | 'docxpack'
  | 'epubpack';

interface PendingEntry {
  resolve: (value: ExportWorkerOk) => void;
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
    const msg = e.data as ExportWorkerOk;
    if (typeof msg?.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    // Same contract as imageops (Bug-Hunt C4): failures arrive as {id, error}
    // and MUST reject so callers take the designed synchronous fallback
    // instead of mistaking an error frame for a result.
    if (msg.error) {
      entry.reject(new Error(`export worker error: ${msg.error}`));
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
      entry.reject(new Error('export worker failed'));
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

function runOpRaw(
  op: ExportOpName,
  payload: Record<string, unknown>,
  timeoutMs: number,
  transfer: Transferable[],
): Promise<ExportWorkerOk> {
  if (disabled) return Promise.reject(new Error('export worker disabled'));
  const w = ensureWorker();
  if (!w) return Promise.reject(new Error('export worker unavailable'));
  const id = nextId++;
  return new Promise<ExportWorkerOk>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('export worker timeout'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      // Request buffers listed in `transfer` are moved (zero-copy) — callers
      // pass OWNED copies only (never views over store state). Everything else
      // is structured-cloned.
      w.postMessage({ op, ...payload, id }, transfer);
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

// Serialize ops: each runs only after the previous one settles (success OR
// failure), keeping worker-side audit drain ordered.
let chain: Promise<unknown> = Promise.resolve();

export function runExportOp(
  op: ExportOpName,
  payload: Record<string, unknown>,
  timeoutMs: number,
  transfer: Transferable[] = [],
): Promise<ExportWorkerOk> {
  const exec = () => runOpRaw(op, payload, timeoutMs, transfer);
  const result = chain.then(exec, exec);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/** True while the worker path is usable (never after a fatal error). */
export function isExportWorkerAvailable(): boolean {
  return !disabled && typeof Worker !== 'undefined';
}
