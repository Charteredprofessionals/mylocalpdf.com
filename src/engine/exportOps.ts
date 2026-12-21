// Worker-first public surface for the pdf-lib document operations (Task 62,
// v3.14.0 — ADR-0010 discipline: ONE algorithm source, two execution paths).
//
// Every function here tries the export worker first (public/workers/
// export.worker.js — the heavy pdf-lib parse/draw/serialize work happens off
// the main thread) and falls back to the IDENTICAL synchronous pipeline in
// pdfExporter.ts on ANY worker failure, so a broken worker costs latency,
// never correctness. The pdf.js-dependent passes (rasterize, text-edit burn
// finisher) live in rasterize.ts and always run on the main thread.
//
// Laziness: pdf-lib is NOT statically imported here — the fallback path and
// the burn finisher dynamic-import their modules, so the main thread only
// parses pdf-lib when the worker path is actually unavailable.
import { logAction } from './audit';
import { runExportOp, type ExportWorkerOk } from './exportOpsClient';
import type { ExportInput } from './pdfExporter';
import { savePdfBytes } from './pdfSave';
import type { TypeLine } from './textLayout';
import type { DocxDocumentModel } from './office/docxToPdf';
import type { DocxPageWords } from './office/pdfToDocx';
import type { EpubBookMeta } from './office/pdfToEpub';
import type { PageInfo } from '@/state/types';

type AuditRow = NonNullable<ExportWorkerOk['audit']>[number];

function replayAudit(res: ExportWorkerOk): void {
  for (const row of (res.audit ?? []) as AuditRow[]) {
    logAction(row.action, row.target, row.detail);
  }
}

/** Export-only replay of the worker's side-channel stats (redact/attachments).
 *  NOT applied for other ops — a merge response must not clobber the stats of
 *  the last real export. */
async function replayExportSideChannels(res: ExportWorkerOk): Promise<void> {
  replayAudit(res);
  const [{ setLastRedactStats }, { setLastAttachmentApply }] = await Promise.all([
    import('./redact'),
    import('./attachments'),
  ]);
  if ('redactStats' in res) {
    setLastRedactStats(res.redactStats as Parameters<typeof setLastRedactStats>[0]);
  }
  // X-02 — skip the attachment replay on the pendingBurn path: the worker
  // realm returned from the core BEFORE its attachment block ran, so the
  // frame's attachmentApply is a stale leftover (null, or a previous op's
  // stats from the same worker session). The main-thread finisher
  // (finishExportWithBurn → setLastAttachmentApply) sets the real stats for
  // THIS export — replaying the stale value would clobber them.
  if ('attachmentApply' in res && !res.pendingBurn) {
    setLastAttachmentApply(res.attachmentApply as Parameters<typeof setLastAttachmentApply>[0]);
  }
}

/** Shared by the worker path and the synchronous fallback: complete a core
 *  result on the main thread (burn pass when flagged), fail-open on burn
 *  failure exactly like the pre-Task-62 inline pass — EXCEPT when the burn
 *  set contains redacted pages (Task 90): rasterizing them is the step that
 *  scrubs recoverable image pixels under the covers, so a failed redaction
 *  burn must abort the export instead of salvaging a vector file whose
 *  black-box pixels could be extracted from the shipped image XObject. */
async function finishExportResult(res: ExportWorkerOk, input: ExportInput): Promise<Uint8Array> {
  if (res.pendingBurn) {
    const pending = res.pendingBurn;
    try {
      const { finishExportWithBurn } = await import('./rasterize');
      // X-02 — the attachment fields travel with the input so the finisher
      // can re-apply them to its REBUILT document (the rebuild's copyPages
      // drops the source /Names tree; without this they were silently
      // dropped on every text-edit export). input.attachments mirrors
      // pending.attachments — the core copies it into the payload verbatim.
      const bytes = await finishExportWithBurn(
        pending.intermediate,
        input.pages,
        new Set(pending.editedPages),
        input.fileName,
        input.burnDpi,
        input.burnJpegQuality,
        input.attachments,
        input.attachmentsOpenOnLaunch,
        pending.redactedPages ? new Set(pending.redactedPages) : undefined,
      );
      logAction('export', input.fileName, `${input.pages.length} pages (burn finished on main thread)`);
      return bytes;
    } catch (burnError) {
      logAction(
        'burn-textedit-failed',
        input.fileName,
        burnError instanceof Error ? burnError.message : String(burnError),
      );
      // Task 90 — FAIL-CLOSED for redacted pages: the vector salvage below
      // would ship the original image XObject with the cover merely painted
      // on top (pixels recoverable). Abort instead; savePdfNow surfaces the
      // error and nothing is downloaded.
      if (pending.redactedPages && pending.redactedPages.length > 0) {
        logAction(
          'redact-burn-failed',
          input.fileName,
          `pages:${pending.redactedPages.join(',')} — export aborted (fail-closed)`,
        );
        throw burnError;
      }
      // Fail-open — X-02 hardening: this path used to return the vector
      // intermediate AS-IS, but that document was serialized BEFORE the
      // core's attachment block (the pendingBurn early-return), so the
      // session's attachments were silently dropped whenever the burn
      // failed. Salvage them here: reload the intermediate (pdf-lib cannot
      // mutate a serialized copy — same load as the finisher), re-apply the
      // attachments with the core's exact fail-open contract (unreadable
      // record → dropped with an audit row, export continues), sweep the
      // orphans (this path ships an UNSWEPT intermediate — the main path
      // sweeps at its own save), heal FontFile2 /Length1 for parity with
      // the finisher, and re-save. Any salvage failure keeps the historical
      // behavior: the untouched intermediate is still a complete, valid
      // export.
      try {
        const [{ PDFDocument }, { applyAttachmentsToDoc, setLastAttachmentApply }, { gcOrphansWithAudit }, { ensureFontFileLength1 }] =
          await Promise.all([
            import('pdf-lib'),
            import('./attachments'),
            import('./reachabilityGc'),
            import('./pdfExporter'),
          ]);
        const doc = await PDFDocument.load(pending.intermediate, { ignoreEncryption: true });
        if (input.attachments) {
          try {
            const attStats = applyAttachmentsToDoc(
              doc,
              input.attachments,
              input.attachmentsOpenOnLaunch ?? false,
            );
            setLastAttachmentApply(attStats);
            if (attStats.embedded > 0 || attStats.dropped > 0) {
              logAction(
                'attachment-apply',
                input.fileName,
                `embedded:${attStats.embedded} dropped:${attStats.dropped}${attStats.openOnLaunch ? ' openOnLaunch' : ''}`,
              );
            }
          } catch (attachError) {
            setLastAttachmentApply({ embedded: 0, dropped: input.attachments.length, openOnLaunch: false });
            logAction(
              'attachment-apply-failed',
              input.fileName,
              attachError instanceof Error ? attachError.message : String(attachError),
            );
          }
        }
        gcOrphansWithAudit(doc, input.fileName, 'burn-fallback');
        await ensureFontFileLength1(doc);
        return await savePdfBytes(doc);
      } catch (salvageError) {
        logAction(
          'burn-fallback-failed',
          input.fileName,
          salvageError instanceof Error ? salvageError.message : String(salvageError),
        );
        return pending.intermediate;
      }
    }
  }
  return res.bytes as Uint8Array;
}

/**
 * Save/export the modified document. Worker path: the core runs off-thread and
 * returns either final bytes or a pendingBurn intermediate (finished here on
 * the main thread). Falls back to the identical synchronous pipeline on any
 * worker failure — including a timeout, which latches the worker path off for
 * the session (ExportWorkerTimeoutError, E-01) so no second op can enter a
 * worker that may still be chewing. The fallback is OBSERVABLE: every
 * fallback logs an `export-worker-failed` audit row before re-running the
 * sync core (E-01 — previously it silently re-exported on the main thread).
 */
export async function exportModifiedPdf(input: ExportInput): Promise<Uint8Array> {
  try {
    // Zero-copy handoff: transfer an OWNED copy of the source bytes (a
    // structured clone would DOUBLE the peak heap on multi-MB documents —
    // measured on the image-heavy probe). Caller-owned store buffers stay
    // intact because only the copy is detached.
    const ownedSource = input.sourceBytes ? input.sourceBytes.slice() : null;
    const ownedInput: ExportInput = { ...input, sourceBytes: ownedSource };
    const transfer: Transferable[] = ownedSource ? [ownedSource.buffer as ArrayBuffer] : [];
    const res = await runExportOp('export', { input: ownedInput }, 180000, transfer);
    if (res.error) throw new Error(res.error);
    await replayExportSideChannels(res);
    return await finishExportResult(res, input);
  } catch (workerError) {
    // E-01 — log the fallback honestly before re-running the sync core: a
    // multi-MB document that just fell back to the main thread is a
    // user-observable latency event, and a timeout additionally means the
    // worker path is now latched off for the whole session. The reason (a
    // distinguishable ExportWorkerTimeoutError message, or the op's error)
    // lands verbatim in the Bug & Crash Capture trail.
    logAction(
      'export-worker-failed',
      input.fileName,
      workerError instanceof Error ? workerError.message : String(workerError),
    );
    const { exportModifiedPdfCore } = await import('./pdfExporter');
    const coreRes = await exportModifiedPdfCore(input);
    const res: ExportWorkerOk = coreRes.pendingBurn
      ? { id: 0, pendingBurn: coreRes.pendingBurn }
      : { id: 0, bytes: coreRes.bytes };
    return finishExportResult(res, input);
  }
}

/** Merge two PDFs (Quick Tools + Organize). Worker-first, sync fallback. */
export async function mergePdfBytes(
  baseBytes: Uint8Array,
  appendBytes: Uint8Array,
  appendName: string,
): Promise<{ bytes: Uint8Array; addedPages: PageInfo[]; startIndex: number }> {
  try {
    const ownedBase = baseBytes.slice();
    const ownedAppend = appendBytes.slice();
    const res = await runExportOp(
      'merge',
      { baseBytes: ownedBase, appendBytes: ownedAppend, appendName },
      120000,
      [ownedBase.buffer as ArrayBuffer, ownedAppend.buffer as ArrayBuffer],
    );
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return {
      bytes: res.bytes as Uint8Array,
      addedPages: (res.addedPages ?? []) as PageInfo[],
      startIndex: res.startIndex ?? 0,
    };
  } catch {
    const { mergePdfBytes: core } = await import('./pdfExporter');
    return core(baseBytes, appendBytes, appendName);
  }
}

/** Extract/split pages by source indices. Worker-first, sync fallback. */
export async function extractPagesBytes(
  sourceBytes: Uint8Array,
  indices: number[],
): Promise<Uint8Array> {
  try {
    const ownedSource = sourceBytes.slice();
    const res = await runExportOp('extract', { sourceBytes: ownedSource, indices }, 120000, [
      ownedSource.buffer as ArrayBuffer,
    ]);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { extractPagesBytes: core } = await import('./pdfExporter');
    return core(sourceBytes, indices);
  }
}

/** Images → PDF (Quick Tools). Worker-first, sync fallback. */
export async function imagesToPdfBytes(
  images: Array<{ dataUrl: string; mimeType: string }>,
): Promise<Uint8Array> {
  try {
    const res = await runExportOp('images', { images }, 120000);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { imagesToPdfBytes: core } = await import('./pdfExporter');
    return core(images);
  }
}

/** Blank US-Letter document (Quick Tools). Worker-first, sync fallback. */
export async function createBlankPdf(pageCount = 1): Promise<Uint8Array> {
  try {
    const res = await runExportOp('blank', { pageCount }, 30000);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { createBlankPdf: core } = await import('./pdfExporter');
    return core(pageCount);
  }
}

// ---------------------------------------------------------------------------
// Task 65 (v3.17.0) — office conversions off the main thread.
//
// Splits at the DOM boundary: every core here is PURE (pdf-lib / string / zip
// work) and the same module also runs inside the export worker; everything
// that needs DOMParser, canvas or pdf.js rendering stays on the main thread
// (convert.ts extractors, office/render.ts, ocrRecognize.ts). Fallbacks are
// the IDENTICAL cores, so a broken worker costs latency, never correctness.
// ---------------------------------------------------------------------------

/** Typeset lines onto A4 pages (text/md/csv/html/rtf/odt/pptx/xlsx/ods routes).
 *  Worker-first ('lines' op), textLayout core as sync fallback. */
export async function linesToPdfBytes(lines: TypeLine[]): Promise<Uint8Array> {
  try {
    const res = await runExportOp('lines', { lines }, 120000);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { linesToPdfBytesCore: core } = await import('./textLayout');
    return core(lines);
  }
}

/** Render a parsed DOCX model into a layout-faithful PDF. Worker-first
 *  ('docxpdf' op), office/docxToPdf core as sync fallback. The PARSE half
 *  (JSZip + DOMParser) stays on the main thread — see convert.ts. */
export async function renderDocxModelToPdf(
  model: DocxDocumentModel,
  onProgress?: (progress: number) => void,
): Promise<Uint8Array> {
  try {
    const res = await runExportOp('docxpdf', { model }, 180000);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { renderDocxModelToPdf: core } = await import('./office/docxToPdf');
    return core(model, onProgress);
  }
}

/** Package a PDF→DOCX conversion from extracted per-page words. Worker-first
 *  ('docxpack' op), office/pdfToDocx core as sync fallback. */
export async function buildDocxPackage(pagesWords: DocxPageWords): Promise<Uint8Array> {
  try {
    const res = await runExportOp('docxpack', { pagesWords }, 120000);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { buildDocxPackage: core } = await import('./office/pdfToDocx');
    return core(pagesWords);
  }
}

/** Package a PDF→EPUB conversion from extracted paragraphs. Worker-first
 *  ('epubpack' op), office/pdfToEpub core as sync fallback. */
export async function buildEpubPackage(
  paragraphsPerPage: string[][],
  meta: EpubBookMeta,
): Promise<Uint8Array> {
  try {
    const res = await runExportOp('epubpack', { paragraphsPerPage, meta }, 120000);
    if (res.error) throw new Error(res.error);
    replayAudit(res);
    return res.bytes as Uint8Array;
  } catch {
    const { buildEpubPackage: core } = await import('./office/pdfToEpub');
    return core(paragraphsPerPage, meta);
  }
}
