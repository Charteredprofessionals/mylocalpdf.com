/// <reference lib="webworker" />
// export worker (v3.17.0, Tasks 62+65) — runs the pdf-lib document mutation
// pipeline and the office-conversion packaging OFF the main thread: save/export
// rebuild, merge, extract-pages, images→PDF, blank PDF (Task 62) + text
// typesetting, DOCX→PDF rendering, PDF→DOCX/EPUB packaging (Task 65). These
// are the CPU-heavy serialization passes that used to freeze typing/tool
// interactions on multi-MB documents.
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
//     → { id, bytes, stats }                              on success
//     → { id, pendingBurn:{intermediate, editedPages, attachments?,
//         attachmentsOpenOnLaunch?}, stats }              Edit-Text pages
//       (X-02: the attachment fields ride the payload because the core's
//       early return happens BEFORE its attachment block — the main-thread
//       finisher re-applies them to its rebuilt document)
//   { op:'merge',   id, baseBytes, appendBytes, appendName }
//     → { id, bytes, addedPages, startIndex }
//   { op:'extract', id, sourceBytes, indices }
//     → { id, bytes }
//   { op:'images',  id, images:[{dataUrl, mimeType}] }
//     → { id, bytes }
//   { op:'blank',   id, pageCount }
//     → { id, bytes }
//   { op:'lines',   id, lines: TypeLine[] }            Task 65 text typesetting
//     → { id, bytes }
//   { op:'docxpdf', id, model: DocxDocumentModel }     Task 65 DOCX→PDF render
//     → { id, bytes }
//   { op:'docxpack', id, pagesWords: DocxPageWords }   Task 65 PDF→DOCX packaging
//     → { id, bytes }
//   { op:'epubpack', id, paragraphsPerPage, meta }     Task 65 EPUB packaging
//     → { id, bytes }
//   every success also carries `audit` (rows produced by this op — the main
//   thread replays them through logAction) and, for 'export', the redact /
//   attachment side-channel stats (replayed via setLast* on the main thread)
//   plus the pipeline counters (ExportPipelineStats). Any failure → { id,
//   error, audit } — E-02: the op's own audit rows ride the error frame so
//   they stay attributed to the op that produced them and diagnostics are
//   never lost (previously they stayed in the ring and were replayed with the
//   NEXT op's response); the main-thread client replays error-frame rows
//   through logAction before rejecting, then falls back to the identical
//   synchronous pipelines.

import {
  createBlankPdf,
  exportModifiedPdfCore,
  extractPagesBytes,
  imagesToPdfBytes,
  mergePdfBytes,
  type ExportCoreResult,
  type ExportInput,
} from './pdfExporter';
import { linesToPdfBytesCore, type TypeLine } from './textLayout';
import { renderDocxModelToPdf, type DocxDocumentModel } from './office/docxToPdf';
import { buildDocxPackage, type DocxPageWords } from './office/pdfToDocx';
import { buildEpubPackage, type EpubBookMeta } from './office/pdfToEpub';
import { getLastAttachmentApply } from './attachments';
import { getLastRedactStats } from './redact';
import { drainLogsSince } from './audit';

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
  // Task 65 office-conversion payloads (all plain data across the boundary):
  lines?: TypeLine[];
  model?: DocxDocumentModel;
  pagesWords?: DocxPageWords;
  paragraphsPerPage?: string[][];
  meta?: EpubBookMeta;
}

const scope = self as unknown as Worker;

// Ops are serialized by the client (one at a time), so a seq-based drain of
// the audit ring is ordered — and (E-02) trim-proof: the mark is an ABSOLUTE
// row sequence clamped into the ring's current window (drainLogsSince), never
// a raw array index that a MAX_ENTRIES trim could silently slide past
// unreported rows.
let auditSeq = 0;

function drainAudit(): Array<{ ts: string; action: string; target: string; detail?: string }> {
  const { rows, nextSeq } = drainLogsSince(auditSeq);
  auditSeq = nextSeq;
  return rows;
}

scope.onmessage = async (e: MessageEvent<WorkerMessage>) => {
  const msg = e.data;
  const id = typeof msg.id === 'number' ? msg.id : -1;
  const fail = (error: unknown) => {
    // E-02 — a failed op drains its audit rows INTO its own error frame: they
    // stay attributed to the op that produced them (never replayed with the
    // next op's success response) and diagnostics are never lost. The
    // main-thread client replays error-frame rows through logAction before
    // rejecting into the synchronous fallback.
    scope.postMessage({
      id,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      audit: drainAudit(),
    });
  };
  try {
    const extra: Record<string, unknown> = {};
    const transfer: Transferable[] = [];
    if (msg.op === 'export') {
      const res: ExportCoreResult = await exportModifiedPdfCore(msg.input as ExportInput);
      if (res.stats) extra.stats = res.stats;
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
    } else if (msg.op === 'lines') {
      const bytes = await linesToPdfBytesCore((msg.lines ?? []) as TypeLine[]);
      extra.bytes = bytes;
      transfer.push(bytes.buffer as ArrayBuffer);
    } else if (msg.op === 'docxpdf') {
      const bytes = await renderDocxModelToPdf(msg.model as DocxDocumentModel);
      extra.bytes = bytes;
      transfer.push(bytes.buffer as ArrayBuffer);
    } else if (msg.op === 'docxpack') {
      const bytes = await buildDocxPackage((msg.pagesWords ?? []) as DocxPageWords);
      extra.bytes = bytes;
      transfer.push(bytes.buffer as ArrayBuffer);
    } else if (msg.op === 'epubpack') {
      const bytes = await buildEpubPackage(msg.paragraphsPerPage ?? [], msg.meta as EpubBookMeta);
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
