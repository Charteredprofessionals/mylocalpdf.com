/// <reference lib="webworker" />
// export worker (v3.14.0, Task 62) — runs the pdf-lib document mutation
// pipeline OFF the main thread: save/export rebuild, merge, extract-pages,
// images→PDF, blank PDF. These are the CPU-heavy serialization passes that
// used to freeze typing/tool interactions on multi-MB documents.
//
// SOURCE OF TRUTH: this file is COMPILED to public/workers/export.worker.js by
// `bun scripts/gen_export_worker.ts` (drift-checked in verify.sh). NEVER
// hand-edit the generated artifact — change the TS source and regenerate,
// the same discipline as every other generated asset (ADR-0010: ONE
// algorithm source — src/engine/pdfExporter.ts; this file only adapts the
// worker environment).
//
// Spawn pattern follows the app's established worker convention (pdf.js
// `workerSrc`, tesseract `workerPath`, imageops): a self-contained classic
// worker under public/, spawned by URL string. Same-origin ⇒
// `worker-src 'self'` already covers it.
//
// MAIN-THREAD-ONLY PASSES: pdf.js page rendering (rasterize, text-edit burn)
// cannot run here — the export op therefore returns a `pendingBurn`
// intermediate (fully-vector document + flagged page indices) and exportOps
// finishes it on the main thread (rasterize.ts finishExportWithBurn),
// keeping the historical fail-open contract.
//
// Protocol (request → response, matched by `id`):
//   { op:'export',  id, input: ExportInput }
//     → { id, bytes }                                    on success
//     → { id, pendingBurn:{intermediate, editedPages} }  Edit-Text pages present
//   { op:'merge',   id, baseBytes, appendBytes, appendName }
//     → { id, bytes, addedPages, startIndex }
//   { op:'extract', id, sourceBytes, indices }
//     → { id, bytes }
//   { op:'images',  id, images:[{dataUrl, mimeType}] }
//     → { id, bytes }
//   { op:'blank',   id, pageCount }
//     → { id, bytes }
//   every success also carries `audit` (rows produced by this op — the main
//   thread replays them through logAction) and, for 'export', the redact /
//   attachment side-channel stats (replayed via setLast* on the main thread).
//   any failure → { id, error }   (main thread falls back to the identical
//                                  synchronous pipeline in pdfExporter.ts)

import {
  createBlankPdf,
  exportModifiedPdfCore,
  extractPagesBytes,
  imagesToPdfBytes,
  mergePdfBytes,
  type ExportCoreResult,
  type ExportInput,
} from './pdfExporter';
import { getLastAttachmentApply } from './attachments';
import { getLastRedactStats } from './redact';
import { getLogs } from './audit';

interface WorkerMessage {
  id?: number;
  op?: string;
  input?: ExportInput;
  baseBytes?: Uint8Array;
  appendBytes?: Uint8Array;
  appendName?: string;
  sourceBytes?: Uint8Array;
  indices?: number[];
  images?: Array<{ dataUrl: string; mimeType: string }>;
  pageCount?: number;
}

const scope = self as unknown as Worker;

// Ops are serialized by the client (one at a time), so a simple mark-based
// drain of the audit ring is ordered and lossless.
let auditMark = 0;

function drainAudit(): Array<{ ts: string; action: string; target: string; detail?: string }> {
  const all = getLogs();
  const fresh = all.slice(auditMark);
  auditMark = all.length;
  return fresh;
}

scope.onmessage = async (e: MessageEvent<WorkerMessage>) => {
  const msg = e.data;
  const id = typeof msg.id === 'number' ? msg.id : -1;
  const fail = (error: unknown) => {
    scope.postMessage({
      id,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  };
  try {
    const extra: Record<string, unknown> = {};
    const transfer: Transferable[] = [];
    if (msg.op === 'export') {
      const res: ExportCoreResult = await exportModifiedPdfCore(msg.input as ExportInput);
      if (res.pendingBurn) {
        extra.pendingBurn = res.pendingBurn;
        transfer.push(res.pendingBurn.intermediate.buffer as ArrayBuffer);
      } else {
        extra.bytes = res.bytes;
        transfer.push(res.bytes.buffer as ArrayBuffer);
      }
    } else if (msg.op === 'merge') {
      const res = await mergePdfBytes(
        msg.baseBytes as Uint8Array,
        msg.appendBytes as Uint8Array,
        String(msg.appendName ?? ''),
      );
      extra.bytes = res.bytes;
      extra.addedPages = res.addedPages;
      extra.startIndex = res.startIndex;
      transfer.push(res.bytes.buffer as ArrayBuffer);
    } else if (msg.op === 'extract') {
      const bytes = await extractPagesBytes(msg.sourceBytes as Uint8Array, msg.indices as number[]);
      extra.bytes = bytes;
      transfer.push(bytes.buffer as ArrayBuffer);
    } else if (msg.op === 'images') {
      const bytes = await imagesToPdfBytes(msg.images ?? []);
      extra.bytes = bytes;
      transfer.push(bytes.buffer as ArrayBuffer);
    } else if (msg.op === 'blank') {
      const bytes = await createBlankPdf(Number(msg.pageCount ?? 1));
      extra.bytes = bytes;
      transfer.push(bytes.buffer as ArrayBuffer);
    } else {
      fail(new Error(`unknown export op: ${String(msg.op)}`));
      return;
    }
    scope.postMessage(
      {
        id,
        audit: drainAudit(),
        attachmentApply: getLastAttachmentApply(),
        redactStats: getLastRedactStats(),
        ...extra,
      },
      transfer,
    );
  } catch (error) {
    fail(error);
  }
};
