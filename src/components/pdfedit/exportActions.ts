'use client';

// Export / save actions shared by toolbar + keyboard shortcuts.

import { store } from '@/state/store';
// Task 62 (v3.14.0): heavy modules load LAZILY at call time — export ops via
// @/engine/exportOps (worker-first), rasterize via @/engine/rasterize, page
// renders via @/engine/pdfRenderer. Nothing pdf-lib/pdf.js-sized is statically
// pulled into this chunk anymore.
import { formatExportFileName, triggerAutoDownload } from '@/engine/storage';
import { logAction } from '@/engine/audit';
import { OCR_LANGS } from '@/engine/ocrLangs';
// Bug-Hunt 2026-12-05 (X-01): TYPE-ONLY imports (erased at build time — keep
// the Task 62 laziness discipline) for the exported-document gate below.
import type { LoadedDocument } from '@/engine/pdfRenderer';
import type { PageInfo } from '@/state/types';
import type { RasterizeOptions } from '@/engine/rasterize';
import { applyPageSelection } from '@/engine/pageSpec';
import type { AttachmentRecord } from '@/engine/attachments';

// Re-exported for consumers of the exported-state gate (modals, debugHook).
export type { LoadedDocument };

/**
 * Commit any open in-place text editor BEFORE the store snapshot for an
 * export is taken (Task 43). Blurring runs the editor's commit synchronously
 * (the zustand store updates inside the blur handler), so the snapshot read
 * right after always includes the draft the user just typed/deleted. Without
 * this, Ctrl+S while a line editor is focused exports the UNEDITED page —
 * the draft exists only in the focused DOM node until blur.
 */
export function flushActiveTextEditor(): void {
  const el = document.activeElement;
  if (el instanceof HTMLElement && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
    el.blur();
  }
}

/** Save the current document as <name>-edited.pdf. Task 90: when unapplied
 * redaction boxes exist, the save is routed through a confirmation modal
 * first — redactions are irreversible in the exported file (text removed,
 * page rasterized so image pixels are scrubbed), so an accidental Ctrl+S
 * must not burn them in silently. The modal re-enters with
 * skipRedactConfirm to perform the real save. */
export async function savePdfNow(opts: { skipRedactConfirm?: boolean } = {}): Promise<void> {
  flushActiveTextEditor();
  const s = store.getSnapshot();
  if (!s.docLoaded) return;
  if (!opts.skipRedactConfirm && s.annotations.some((a) => a.type === 'whiteout' && a.redact === true)) {
    store.openModal('redactconfirm');
    return;
  }
  store.setSaving(true);
  try {
    const [{ exportModifiedPdf }, { getLastAttachmentApply }] = await Promise.all([
      import('@/engine/exportOps'),
      import('@/engine/attachments'),
    ]);
    const bytes = await exportModifiedPdf({
      fileName: s.fileName,
      sourceBytes: s.fileBytes,
      pages: s.pages,
      annotations: s.annotations,
      bates: s.bates ?? undefined,
      watermark: s.watermark ?? undefined,
      headerFooter: s.headerFooter ?? undefined,
      flattenForms: s.flattenForms,
      flattenAnnotations: s.flattenAnnotations,
      imageReplacements: s.imageReplacements,
      attachments: s.attachments,
      attachmentsOpenOnLaunch: s.attachmentsOpenOnLaunch,
      outline: s.bookmarks.length > 0 ? s.bookmarks : undefined,
      burnDpi: s.prefs.burnDpi,
      burnJpegQuality: s.prefs.burnJpegQuality,
    });
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    // G4 (Unified Workflow close-out): the output name follows the user's
    // filenamePattern pref; the default '{name}-edited' preserves the
    // historical <base>-edited.pdf behavior byte-for-byte.
    triggerAutoDownload(`${formatExportFileName(s.prefs.filenamePattern, base)}.pdf`, bytes as unknown as BlobPart, 'application/pdf');
    // Task 56: honest reporting when a record could not be re-embedded
    const attStats = getLastAttachmentApply();
    if (attStats && attStats.dropped > 0) {
      store.toast(`PDF exported — ${attStats.dropped} attachment(s) could not be embedded`);
    } else {
      store.toast('PDF exported — check your downloads');
    }
  } catch (error) {
    store.toast(`Export failed: ${error instanceof Error ? error.message : 'unknown'}`);
  } finally {
    store.setSaving(false);
  }
}

export async function exportPagesToImages(format: 'png' | 'jpeg' = 'png'): Promise<void> {
  const s = store.getSnapshot();
  if (!s.docLoaded || !s.pdfDoc) return;
  let fresh: LoadedDocument | null = null;
  try {
    // X-01 follow-up: render the images from the EXPORTED (redacted, edited)
    // document — the live doc carries no annotation covers (redaction/whiteout
    // boxes are painted only at export time), so live rasters would ship
    // unredacted pixels and omit the user's markups entirely. Fail-closed:
    // an export failure aborts the zip, never falls back to live rasters.
    fresh = await loadExportedDoc('Preparing secure export…');
    const task = { id: `img-${Date.now()}`, label: `Exporting ${format.toUpperCase()} images`, progress: 0, startedAt: Date.now() };
    store.setBackgroundTask(task);
    const { default: JSZip } = await import('jszip');
    const { renderPageToDataUrl, clampScale } = await import('@/engine/pdfRenderer');
    const zip = new JSZip();
    const base = s.fileName.replace(/\.pdf$/i, '') || 'page';
    const ext = format === 'png' ? 'png' : 'jpg';
    const infos = exportedPageInfos(fresh, s.pages);
    for (let i = 0; i < infos.length; i++) {
      const page = infos[i];
      const eff = page.rotation === 90 || page.rotation === 270 ? { w: page.height, h: page.width } : { w: page.width, h: page.height };
      // Bug-Hunt A6 — clamp the 2× render target to the browser canvas limits
      // (8192/side, 32 MP): poster/CAD pages used to silently export BLANK.
      // Also fixes the rotated-page basis: render width follows the EFFECTIVE
      // width (pdf.js renders with total rotation), not the physical one.
      const k = clampScale(eff.w * 2, eff.h * 2);
      const pxW = Math.max(64, Math.round(eff.w * 2 * k));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(eff.w * 2 * k));
      canvas.height = Math.max(1, Math.round(eff.h * 2 * k));
      const ctx = canvas.getContext('2d');
      // JPEG has no alpha — every page needs an opaque white background
      if (ctx && format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      if (!page.isBlank) {
        const dataUrl = await renderPageToDataUrl(fresh.pdfDoc, page.originalIndex, page.rotation, pxW);
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
          img.src = dataUrl;
        });
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      const out = canvas.toDataURL(format === 'png' ? 'image/png' : 'image/jpeg', 0.9);
      zip.file(`${base}-page-${String(i + 1).padStart(3, '0')}.${ext}`, out.split(',')[1], { base64: true });
      store.updateBackgroundTaskProgress(task.id, (i + 1) / infos.length);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    triggerAutoDownload(`${base}-${ext}-images.zip`, blob, 'application/zip');
    store.toast(`Pages exported as ${format.toUpperCase()} (zip)`);
    logAction('export-images', base, `${infos.length} pages ${ext}`);
  } catch (error) {
    store.toast(`Image export failed: ${error instanceof Error ? error.message : 'unknown'}`);
  } finally {
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
    store.setBackgroundTask(null);
  }
}

export async function extractAllTextToTxt(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc) return;
  let fresh: LoadedDocument | null = null;
  try {
    // X-01 follow-up: extract the EXPORTED (redacted, edited) document, never
    // the live one — redacted text still lives in the live content streams.
    fresh = await loadExportedDoc('Preparing secure export…');
    const { extractPageText } = await import('@/engine/pdfRenderer');
    const infos = exportedPageInfos(fresh, s.pages);
    const parts: string[] = [];
    for (let i = 0; i < infos.length; i++) {
      parts.push(`----- Page ${i + 1} -----\n`);
      if (!infos[i].isBlank) parts.push(await extractPageText(fresh.pdfDoc, infos[i].originalIndex));
      parts.push('\n\n');
    }
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}-text.txt`, parts.join(''), 'text/plain');
    store.toast('Text extracted');
    logAction('extract-text', base);
  } catch {
    store.toast('Text extraction failed');
  } finally {
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
  }
}

async function collectPageText(
  pdfDoc: NonNullable<ReturnType<typeof store.getSnapshot>['pdfDoc']>,
  pageInfos: Array<{ originalIndex: number; isBlank?: boolean }>,
): Promise<string[]> {
  const { extractPageText } = await import('@/engine/pdfRenderer');
  const out: string[] = [];
  for (const info of pageInfos) {
    out.push(info.isBlank ? '' : await extractPageText(pdfDoc, info.originalIndex));
  }
  return out;
}

/** PDF → Markdown: page headings + text layer. Honest simple structure. */
export async function extractToMarkdown(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc) return;
  let fresh: LoadedDocument | null = null;
  try {
    // X-01 follow-up: read the EXPORTED (redacted, edited) state — see extractAllTextToTxt.
    fresh = await loadExportedDoc('Preparing secure export…');
    const texts = await collectPageText(fresh.pdfDoc, exportedPageInfos(fresh, s.pages));
    const title = s.fileName.replace(/\.pdf$/i, '') || 'Document';
    const parts: string[] = [`# ${title}\n`];
    texts.forEach((t, i) => {
      parts.push(`\n## Page ${i + 1}\n\n${t.trim() || '*(no text layer on this page)*'}\n`);
    });
    const base = title;
    triggerAutoDownload(`${base}.md`, parts.join(''), 'text/markdown');
    store.toast('Markdown exported');
    logAction('export-markdown', base);
  } catch {
    store.toast('Markdown export failed');
  } finally {
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
  }
}

/** Escape text for the RTF body (\, {, } and non-ASCII as \uN). */
function rtfEscape(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 63;
    if (ch === '\\' || ch === '{' || ch === '}') out += `\\${ch}`;
    else if (code > 0xff) out += `\\u${code > 32767 ? code - 65536 : code}?`;
    else out += ch;
  }
  return out;
}

/** PDF → RTF: plain text in a minimal RTF wrapper (no styling reconstruction). */
export async function extractToRtf(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc) return;
  let fresh: LoadedDocument | null = null;
  try {
    // X-01 follow-up: read the EXPORTED (redacted, edited) state — see extractAllTextToTxt.
    fresh = await loadExportedDoc('Preparing secure export…');
    const texts = await collectPageText(fresh.pdfDoc, exportedPageInfos(fresh, s.pages));
    const body: string[] = [];
    texts.forEach((t, i) => {
      const escaped = rtfEscape(t).replace(/\n/g, '\\par\n');
      body.push(`\\pard\\f0\\fs22 Page ${i + 1}\\par\\par\n${escaped || '(empty page)'}\\par\\page`);
    });
    const rtf = `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\n${body.join('\n')}\n}`;
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}.rtf`, rtf, 'application/rtf');
    store.toast('Rich text (RTF) exported');
    logAction('export-rtf', base);
  } catch {
    store.toast('RTF export failed');
  } finally {
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
  }
}

/**
 * Unlock helper — rebuilds the opened (password-unlocked) document as a NEW
 * unencrypted PDF and downloads it. Rasterize-based: pdf.js decrypts for
 * rendering, so the rebuilt copy has no password but no text layer either.
 * Honest labeling in the toolbar hint.
 *
 * X-01 follow-up: deliberately NOT routed through getExportedStateBytes.
 * Its only caller is Protect → "Download a copy without a password", whose
 * whole purpose is decrypting the ORIGINAL — pdf-lib cannot decrypt
 * (exportModifiedPdf fails loudly on encrypted sources via the exporter's
 * assertNotEncrypted guard), so the pdf.js-decrypted view IS the required
 * input and no exported state exists for an encrypted document (protect.ts
 * even directs users here first). Residual risk, coordinator aware: the
 * button is not gated on encryption, so on an UNENCRYPTED, redacted document
 * the rasterized copy omits covers/markups — gating belongs in
 * ProtectToolbar (outside this file's scope).
 */
export async function rebuildDecryptedCopy(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc || !s.docLoaded) return;
  const task = { id: `unlock-${Date.now()}`, label: 'Rebuilding decrypted copy', progress: 0, startedAt: Date.now() };
  store.setBackgroundTask(task);
  try {
    const { rasterizeToPdfBytes } = await import('@/engine/rasterize');
    const bytes = await rasterizeToPdfBytes(s.pdfDoc, s.pages, { dpi: 150, jpegQuality: 0.85 });
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}-unlocked.pdf`, bytes as unknown as BlobPart, 'application/pdf');
    store.toast('Decrypted copy downloading (rasterized — text not selectable)');
    logAction('unlock-rebuild', s.fileName, `${s.pages.length} pages`);
  } catch (error) {
    store.toast(`Rebuild failed: ${error instanceof Error ? error.message : 'unknown'}`);
  } finally {
    store.setBackgroundTask(null);
  }
}

export const EXPORT_TOOLBAR_IDS = ['save', 'images', 'text'] as const;

/* ------------------- office conversion (reference engines) ------------------- */

/**
 * Bug-Hunt 2026-12-05 (X-01, P0): true redaction (applyTrueRedaction) runs
 * ONLY inside exportModifiedPdf, so every derived-format export (office
 * conversion, searchable OCR) MUST start from the EXPORTED document — the
 * live s.pdfDoc / raw source bytes still carry redacted-but-extractable text
 * and pages deleted afterwards. Fail-closed by design: if the export pass
 * fails, the error propagates and the caller aborts — a failed conversion is
 * correct, a leaked (unredacted) one is not. NEVER fall back to raw bytes.
 *
 * Runs under its own background task so the user sees the "Preparing secure
 * export…" phase before the caller's "Converting…" phase.
 */
export async function getExportedStateBytes(label: string): Promise<Uint8Array> {
  const task = { id: `secure-export-${Date.now()}`, label, progress: -1, startedAt: Date.now() };
  store.setBackgroundTask(task);
  try {
    // Mirrors savePdfNow: commit any open text editor BEFORE the snapshot,
    // then run the IDENTICAL export pipeline. exportModifiedPdf resolves the
    // pendingBurn variant internally — the return is always the final bytes.
    flushActiveTextEditor();
    const s = store.getSnapshot();
    const { exportModifiedPdf } = await import('@/engine/exportOps');
    return await exportModifiedPdf({
      fileName: s.fileName,
      sourceBytes: s.fileBytes,
      pages: s.pages,
      annotations: s.annotations,
      bates: s.bates ?? undefined,
      watermark: s.watermark ?? undefined,
      headerFooter: s.headerFooter ?? undefined,
      flattenForms: s.flattenForms,
      flattenAnnotations: s.flattenAnnotations,
      imageReplacements: s.imageReplacements,
      attachments: s.attachments,
      attachmentsOpenOnLaunch: s.attachmentsOpenOnLaunch,
      outline: s.bookmarks.length > 0 ? s.bookmarks : undefined,
      burnDpi: s.prefs.burnDpi,
      burnJpegQuality: s.prefs.burnJpegQuality,
    });
  } catch (error) {
    throw new Error(
      `secure export failed: ${error instanceof Error ? error.message : 'unknown'}`,
    );
  } finally {
    store.setBackgroundTask(null);
  }
}

/**
 * X-01 follow-up: shared front half of every derived-format flow — the
 * exported (redacted, edited) bytes, then a temporary pdf.js document over
 * them. Callers own the teardown (loadingTask.destroy(), see convertToDocx).
 * Flows that also need the bytes themselves (searchable-OCR burn) call
 * getExportedStateBytes directly instead.
 */
export async function loadExportedDoc(label: string): Promise<LoadedDocument> {
  const exported = await getExportedStateBytes(label);
  const { loadDocument } = await import('@/engine/pdfRenderer');
  return await loadDocument(exported);
}

/**
 * Bug-Hunt 2026-12-05 (X-01): page infos for a derived-format run over the
 * EXPORTED document. The export rebuild iterates pages[] in store order, so
 * store pages and exported pages correspond 1:1 by position — the blank flag
 * carries over (blank export pages are real white pages, which loadDocument
 * reports as non-blank; keeping the flag skips them exactly as before instead
 * of pointlessly auto-OCRing them). Returns FULL PageInfo copies (searchable
 * OCR needs width/height/viewX/viewY for origin-correct placement); shared by
 * the converters, the text-dump flows, TextExtractModal and the debug hooks.
 */
export function exportedPageInfos(fresh: LoadedDocument, pages: PageInfo[]): PageInfo[] {
  return fresh.pages.map((p, i) => ({
    ...p,
    isBlank: pages[i]?.isBlank ?? false,
  }));
}

/**
 * X-01 follow-up: rasterize the EXPORTED (redacted, edited) state for the
 * Compress image-PDF presets. rasterizeToPdfBytes renders whatever doc the
 * caller hands it, and the live doc carries no annotation covers (redaction
 * boxes are painted only at export time), so live rasters would ship
 * unredacted pixels and omit the user's markups entirely. Fail-closed: an
 * export failure throws — including for encrypted sources, which the exporter
 * refuses (assertNotEncrypted); the intentional live-doc exception for that
 * case is the Unlock rebuild (see rebuildDecryptedCopy). The temporary pdf.js
 * document is torn down internally.
 *
 * NOTE: the sole rasterize-preset caller is CompressModal in
 * AdvancedModals.tsx (it keeps a live-doc carve-out for ENCRYPTED sources,
 * which the exporter refuses — same reasoning as rebuildDecryptedCopy).
 */
export async function rasterizeExportedState(
  pages: PageInfo[],
  options: RasterizeOptions,
  attachments?: AttachmentRecord[],
  attachmentsOpenOnLaunch?: boolean,
  select?: number[],
): Promise<Uint8Array> {
  const fresh = await loadExportedDoc('Preparing secure export…');
  try {
    const { rasterizeToPdfBytes } = await import('@/engine/rasterize');
    const infos = exportedPageInfos(fresh, pages);
    // Online2PDF parity — Compress page scope: the exported infos correspond
    // 1:1 with store positions, so a parsePageSpec() selection reorders and
    // subsets them here; -1 markers materialize as synthetic blank pages.
    const targetInfos = select && select.length > 0 ? applyPageSelection(infos, select) : infos;
    let bytes = await rasterizeToPdfBytes(fresh.pdfDoc, targetInfos, options);
    // The raster rebuild creates a fresh document (covers, markups and
    // redaction baked in) but, like every copyPages-style rebuild, it drops
    // the /Names tree — re-embed the session's document-level attachments so
    // the compress presets don't silently lose them (same discipline as the
    // text-edit burn finisher). Fail-open: an unreadable record is dropped
    // with an audit row, never fails the compression.
    if (attachments && attachments.length > 0) {
      try {
        const { PDFDocument } = await import('pdf-lib');
        const out = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const { applyAttachmentsToDoc, setLastAttachmentApply } = await import('@/engine/attachments');
        const attStats = applyAttachmentsToDoc(out, attachments, attachmentsOpenOnLaunch ?? false);
        setLastAttachmentApply(attStats);
        if (attStats.embedded > 0 || attStats.dropped > 0) {
          logAction(
            'attachment-apply',
            store.getSnapshot().fileName,
            `embedded:${attStats.embedded} dropped:${attStats.dropped}${attachmentsOpenOnLaunch ? ' openOnLaunch' : ''}`,
          );
        }
        bytes = await out.save({ useObjectStreams: true });
      } catch (attachError) {
        const { setLastAttachmentApply } = await import('@/engine/attachments');
        setLastAttachmentApply({ embedded: 0, dropped: attachments.length, openOnLaunch: false });
        logAction(
          'attachment-apply-failed',
          store.getSnapshot().fileName,
          attachError instanceof Error ? attachError.message : String(attachError),
        );
      }
    }
    return bytes;
  } finally {
    try {
      await fresh.pdfDoc.loadingTask.destroy();
    } catch {
      // destroy best-effort
    }
  }
}

/**
 * Count textless (scanned) pages before an office conversion — the converters
 * auto-OCR those pages; this makes that visible to the user up front and lets
 * the run report honest numbers.
 */
async function countTextlessPages(
  pdfDoc: NonNullable<ReturnType<typeof store.getSnapshot>['pdfDoc']>,
  pageInfos: Array<{ originalIndex: number; isBlank?: boolean }>,
): Promise<number> {
  let textless = 0;
  for (const info of pageInfos) {
    if (info.isBlank) continue;
    try {
      const page = await pdfDoc.getPage(info.originalIndex + 1);
      const tc = await page.getTextContent();
      const items = tc.items as Array<{ str?: string }>;
      if (!items.map((i) => i.str || '').join('').trim()) textless++;
    } catch {
      textless++; // unreadable text layer → let OCR try
    }
  }
  return textless;
}

/** Human name for the persisted OCR language (falls back to the code). */
function ocrLangLabel(code: string): string {
  return OCR_LANGS.find((l) => l.code === code)?.name ?? code;
}

/** PDF → Word (.docx). Scanned pages are OCR-recognized automatically. */
export async function convertToDocx(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc || !s.docLoaded) return;
  let fresh: LoadedDocument | null = null;
  try {
    // X-01: convert the EXPORTED (redacted, edited) document, never the live one.
    fresh = await loadExportedDoc('Preparing secure export…');
    const task = { id: `docx-${Date.now()}`, label: 'Converting to Word (.docx)', progress: 0, startedAt: Date.now() };
    store.setBackgroundTask(task);
    const infos = exportedPageInfos(fresh, s.pages);
    const scanned = await countTextlessPages(fresh.pdfDoc, infos);
    if (scanned > 0) {
      store.toast(`Scanned document detected — auto-OCRing ${scanned} page${scanned === 1 ? '' : 's'} (${ocrLangLabel(s.ocrLanguage)}) before converting`);
      logAction('convert-autocr', s.fileName, `${scanned} textless page(s), lang ${s.ocrLanguage}`);
    }
    const { convertPdfToDocx } = await import('@/engine/office/pdfToDocx');
    const bytes = await convertPdfToDocx(fresh.pdfDoc, infos, {
      ocrLanguage: s.ocrLanguage,
      // U-12 (Bug-Hunt 2026-12-05): ONE progress write per tick — the
      // full-task form matches the EPUB path; pairing it with
      // updateBackgroundTaskProgress doubled the store churn (and the
      // re-render cost it amplifies) on every tick.
      onProgress: (p, status) => {
        store.setBackgroundTask({ ...task, progress: p, label: `Word: ${status}` });
      },
    });
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}.docx`, bytes as unknown as BlobPart, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    store.toast('Word document exported (.docx)');
    logAction('convert-docx', s.fileName, `${s.pages.length} pages`);
  } catch (error) {
    store.toast(`Word conversion failed: ${error instanceof Error ? error.message : 'unknown'}`);
    logAction('convert-docx-error', s.fileName, error instanceof Error ? error.message : String(error));
  } finally {
    // Release the temporary pdf.js document. pdfRenderer exposes no destroy
    // helper yet (gap reported) — loadingTask.destroy() is the typed public
    // teardown for the doc (PDFDocumentProxy.destroy is absent from the
    // pdfjs-dist 6 typings). Failure to release must never fail a finished
    // conversion.
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
    store.setBackgroundTask(null);
  }
}

/** PDF → EPUB 3.0 e-book. Scanned pages are OCR-recognized automatically. */
export async function convertToEpub(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc || !s.docLoaded) return;
  let fresh: LoadedDocument | null = null;
  try {
    // X-01: convert the EXPORTED (redacted, edited) document, never the live one.
    fresh = await loadExportedDoc('Preparing secure export…');
    const task = { id: `epub-${Date.now()}`, label: 'Converting to EPUB', progress: 0, startedAt: Date.now() };
    store.setBackgroundTask(task);
    const infos = exportedPageInfos(fresh, s.pages);
    const scanned = await countTextlessPages(fresh.pdfDoc, infos);
    if (scanned > 0) {
      store.toast(`Scanned document detected — auto-OCRing ${scanned} page${scanned === 1 ? '' : 's'} (${ocrLangLabel(s.ocrLanguage)}) before converting`);
      logAction('convert-autocr', s.fileName, `${scanned} textless page(s), lang ${s.ocrLanguage}`);
    }
    const { convertPdfToEpub } = await import('@/engine/office/pdfToEpub');
    const bytes = await convertPdfToEpub(fresh.pdfDoc, infos, {
      bookTitle: s.fileName.replace(/\.pdf$/i, '') || 'Untitled Book',
      ocrLanguage: s.ocrLanguage,
      onProgress: (p, status) => {
        store.setBackgroundTask({ ...task, progress: p, label: `EPUB: ${status}` });
      },
    });
    const base = s.fileName.replace(/\.pdf$/i, '') || 'book';
    triggerAutoDownload(`${base}.epub`, bytes as unknown as BlobPart, 'application/epub+zip');
    store.toast('EPUB e-book exported');
    logAction('convert-epub', s.fileName, `${s.pages.length} pages`);
  } catch (error) {
    store.toast(`EPUB conversion failed: ${error instanceof Error ? error.message : 'unknown'}`);
    logAction('convert-epub-error', s.fileName, error instanceof Error ? error.message : String(error));
  } finally {
    // Release the temporary pdf.js document (see convertToDocx).
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
    store.setBackgroundTask(null);
  }
}

/** PDF → Excel (.xlsx): one worksheet per page (positioned text clustered
 *  into table grids; numeric cells typed; header row bold), scanned pages
 *  OCR-recognized automatically. X-01 contract: converts the EXPORTED
 *  (redacted, edited) document, never the live one. */
export async function convertToXlsx(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc || !s.docLoaded) return;
  let fresh: LoadedDocument | null = null;
  try {
    fresh = await loadExportedDoc('Preparing secure export…');
    const task = { id: `xlsx-${Date.now()}`, label: 'Converting to Excel (.xlsx)', progress: 0, startedAt: Date.now() };
    store.setBackgroundTask(task);
    const infos = exportedPageInfos(fresh, s.pages);
    const scanned = await countTextlessPages(fresh.pdfDoc, infos);
    if (scanned > 0) {
      store.toast(`Scanned document detected — auto-OCRing ${scanned} page${scanned === 1 ? '' : 's'} (${ocrLangLabel(s.ocrLanguage)}) before converting`);
      logAction('convert-autocr', s.fileName, `${scanned} textless page(s), lang ${s.ocrLanguage}`);
    }
    const { convertPdfToXlsx } = await import('@/engine/office/pdfToXlsx');
    const bytes = await convertPdfToXlsx(fresh.pdfDoc, infos, {
      ocrLanguage: s.ocrLanguage,
      onProgress: (p, status) => {
        store.setBackgroundTask({ ...task, progress: p, label: `Excel: ${status}` });
      },
    });
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}.xlsx`, bytes as unknown as BlobPart, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    store.toast('Excel workbook exported (.xlsx)');
    logAction('convert-xlsx', s.fileName, `${s.pages.length} sheets`);
  } catch (error) {
    store.toast(`Excel conversion failed: ${error instanceof Error ? error.message : 'unknown'}`);
    logAction('convert-xlsx-error', s.fileName, error instanceof Error ? error.message : String(error));
  } finally {
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
    store.setBackgroundTask(null);
  }
}

/** PDF → PowerPoint (.pptx): one full-bleed high-resolution slide per page,
 *  original aspect ratio preserved via a custom slide size. Same secure-
 *  export discipline as every derived-format flow (X-01). */
export async function convertToPptx(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc || !s.docLoaded) return;
  let fresh: LoadedDocument | null = null;
  try {
    fresh = await loadExportedDoc('Preparing secure export…');
    const task = { id: `pptx-${Date.now()}`, label: 'Converting to PowerPoint (.pptx)', progress: 0, startedAt: Date.now() };
    store.setBackgroundTask(task);
    const infos = exportedPageInfos(fresh, s.pages);
    const { convertPdfToPptx } = await import('@/engine/office/pdfToPptx');
    const bytes = await convertPdfToPptx(fresh.pdfDoc, infos, {
      dpi: 200,
      onProgress: (p, status) => {
        store.setBackgroundTask({ ...task, progress: p, label: `PowerPoint: ${status}` });
      },
    });
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}.pptx`, bytes as unknown as BlobPart, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    store.toast('PowerPoint presentation exported (.pptx)');
    logAction('convert-pptx', s.fileName, `${s.pages.length} slides`);
  } catch (error) {
    store.toast(`PowerPoint conversion failed: ${error instanceof Error ? error.message : 'unknown'}`);
    logAction('convert-pptx-error', s.fileName, error instanceof Error ? error.message : String(error));
  } finally {
    if (fresh) {
      try {
        await fresh.pdfDoc.loadingTask.destroy();
      } catch {
        // destroy best-effort
      }
    }
    store.setBackgroundTask(null);
  }
}

/** PDF/A-1b archival preflight — exported-state verdict, reports via toast. */
export async function checkPdfACompliance(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.fileBytes || !s.docLoaded) return;
  // Launch context: when the check starts from INSIDE the preflight modal
  // (U-02 auto-run / manual re-run), completion must not force the modal back
  // open if the user closed it mid-check. Toolbar launches (no modal open at
  // launch) keep the open-on-completion behavior.
  const launchedFromModal = store.getSnapshot().modal === 'preflight';
  try {
    // Preflight the EXPORTED (redacted, edited) state — the verdict must
    // reflect what the user will actually download, not the raw original
    // (X-01 follow-up).
    const exported = await getExportedStateBytes('Preparing secure export…');
    const task = { id: `preflight-${Date.now()}`, label: 'Running PDF/A preflight', progress: -1, startedAt: Date.now() };
    store.setBackgroundTask(task);
    const { runPdfAPreflight } = await import('@/engine/office/preflight');
    const report = await runPdfAPreflight(exported);
    store.setBackgroundTask(null);
    // report handed to the modal via store.linkTargetId-free channel (set
    // BEFORE opening so the first render always sees it):
    (window as unknown as Record<string, unknown>).__pdfeditPreflight = report;
    if (!launchedFromModal) store.openModal('preflight');
    logAction('preflight-pdfa', s.fileName, report.isPdfA1bCompliant ? 'compliant' : `issues: ${report.issues.length}`);
  } catch (error) {
    store.setBackgroundTask(null);
    store.toast(`Preflight failed: ${error instanceof Error ? error.message : 'unknown'}`);
  }
}
