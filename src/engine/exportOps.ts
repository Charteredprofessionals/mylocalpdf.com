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
  if ('attachmentApply' in res) {
    setLastAttachmentApply(res.attachmentApply as Parameters<typeof setLastAttachmentApply>[0]);
  }
}

/** Shared by the worker path and the synchronous fallback: complete a core
 *  result on the main thread (burn pass when flagged), fail-open on burn
 *  failure exactly like the pre-Task-62 inline pass. */
async function finishExportResult(res: ExportWorkerOk, input: ExportInput): Promise<Uint8Array> {
  if (res.pendingBurn) {
    try {
      const { finishExportWithBurn } = await import('./rasterize');
      const bytes = await finishExportWithBurn(
        res.pendingBurn.intermediate,
        input.pages,
        new Set(res.pendingBurn.editedPages),
        input.fileName,
        input.burnDpi,
        input.burnJpegQuality,
      );
      logAction('export', input.fileName, `${input.pages.length} pages (burn finished on main thread)`);
      return bytes;
    } catch (burnError) {
      logAction(
        'burn-textedit-failed',
        input.fileName,
        burnError instanceof Error ? burnError.message : String(burnError),
      );
      // Fail-open: the vector intermediate is a complete, valid export.
      return res.pendingBurn.intermediate;
    }
  }
  return res.bytes as Uint8Array;
}

/**
 * Save/export the modified document. Worker path: the core runs off-thread and
 * returns either final bytes or a pendingBurn intermediate (finished here on
 * the main thread). Falls back to the identical synchronous pipeline on any
 * worker failure.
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
  } catch {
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
