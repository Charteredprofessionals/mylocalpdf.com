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

export async function savePdfNow(): Promise<void> {
  flushActiveTextEditor();
  const s = store.getSnapshot();
  if (!s.docLoaded) return;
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
  const task = { id: `img-${Date.now()}`, label: `Exporting ${format.toUpperCase()} images`, progress: 0, startedAt: Date.now() };
  store.setBackgroundTask(task);
  try {
    const { default: JSZip } = await import('jszip');
    const { renderPageToDataUrl, clampScale } = await import('@/engine/pdfRenderer');
    const zip = new JSZip();
    const base = s.fileName.replace(/\.pdf$/i, '') || 'page';
    const ext = format === 'png' ? 'png' : 'jpg';
    for (let i = 0; i < s.pages.length; i++) {
      const page = s.pages[i];
      const source = page.isBlank ? -1 : page.originalIndex;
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
      if (source < 0) {
        // blank page stays a white canvas
      } else {
        const dataUrl = await renderPageToDataUrl(s.pdfDoc, source, page.rotation, pxW);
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
      store.updateBackgroundTaskProgress(task.id, (i + 1) / s.pages.length);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    triggerAutoDownload(`${base}-${ext}-images.zip`, blob, 'application/zip');
    store.toast(`Pages exported as ${format.toUpperCase()} (zip)`);
    logAction('export-images', base, `${s.pages.length} pages ${ext}`);
  } catch (error) {
    store.toast(`Image export failed: ${error instanceof Error ? error.message : 'unknown'}`);
  } finally {
    store.setBackgroundTask(null);
  }
}

export async function extractAllTextToTxt(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc) return;
  try {
    const { extractPageText } = await import('@/engine/pdfRenderer');
    const parts: string[] = [];
    for (let i = 0; i < s.pages.length; i++) {
      const source = s.pages[i].isBlank ? -1 : s.pages[i].originalIndex;
      parts.push(`----- Page ${i + 1} -----\n`);
      if (source >= 0) parts.push(await extractPageText(s.pdfDoc, source));
      parts.push('\n\n');
    }
    const base = s.fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}-text.txt`, parts.join(''), 'text/plain');
    store.toast('Text extracted');
    logAction('extract-text', base);
  } catch {
    store.toast('Text extraction failed');
  }
}

async function collectPageText(): Promise<string[]> {
  const s = store.getSnapshot();
  const { extractPageText } = await import('@/engine/pdfRenderer');
  const out: string[] = [];
  for (let i = 0; i < s.pages.length; i++) {
    const source = s.pages[i].isBlank ? -1 : s.pages[i].originalIndex;
    out.push(source >= 0 ? await extractPageText(s.pdfDoc!, source) : '');
  }
  return out;
}

/** PDF → Markdown: page headings + text layer. Honest simple structure. */
export async function extractToMarkdown(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc) return;
  try {
    const texts = await collectPageText();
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
  try {
    const texts = await collectPageText();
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
  }
}

/**
 * Unlock helper — rebuilds the opened (password-unlocked) document as a NEW
 * unencrypted PDF and downloads it. Rasterize-based: pdf.js decrypts for
 * rendering, so the rebuilt copy has no password but no text layer either.
 * Honest labeling in the toolbar hint.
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

function pageInfosOf(s: ReturnType<typeof store.getSnapshot>) {
  return s.pages.map((p) => ({
    originalIndex: p.originalIndex,
    rotation: p.rotation,
    isBlank: p.isBlank,
  }));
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
  const task = { id: `docx-${Date.now()}`, label: 'Converting to Word (.docx)', progress: 0, startedAt: Date.now() };
  store.setBackgroundTask(task);
  try {
    const infos = pageInfosOf(s);
    const scanned = await countTextlessPages(s.pdfDoc, infos);
    if (scanned > 0) {
      store.toast(`Scanned document detected — auto-OCRing ${scanned} page${scanned === 1 ? '' : 's'} (${ocrLangLabel(s.ocrLanguage)}) before converting`);
      logAction('convert-autocr', s.fileName, `${scanned} textless page(s), lang ${s.ocrLanguage}`);
    }
    const { convertPdfToDocx } = await import('@/engine/office/pdfToDocx');
    const bytes = await convertPdfToDocx(s.pdfDoc, infos, {
      ocrLanguage: s.ocrLanguage,
      onProgress: (p, status) => {
        store.updateBackgroundTaskProgress(task.id, p);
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
    store.setBackgroundTask(null);
  }
}

/** PDF → EPUB 3.0 e-book. Scanned pages are OCR-recognized automatically. */
export async function convertToEpub(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.pdfDoc || !s.docLoaded) return;
  const task = { id: `epub-${Date.now()}`, label: 'Converting to EPUB', progress: 0, startedAt: Date.now() };
  store.setBackgroundTask(task);
  try {
    const infos = pageInfosOf(s);
    const scanned = await countTextlessPages(s.pdfDoc, infos);
    if (scanned > 0) {
      store.toast(`Scanned document detected — auto-OCRing ${scanned} page${scanned === 1 ? '' : 's'} (${ocrLangLabel(s.ocrLanguage)}) before converting`);
      logAction('convert-autocr', s.fileName, `${scanned} textless page(s), lang ${s.ocrLanguage}`);
    }
    const { convertPdfToEpub } = await import('@/engine/office/pdfToEpub');
    const bytes = await convertPdfToEpub(s.pdfDoc, infos, {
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
    store.setBackgroundTask(null);
  }
}

/** PDF/A-1b archival preflight — runs in-place, reports via toast. */
export async function checkPdfACompliance(): Promise<void> {
  const s = store.getSnapshot();
  if (!s.fileBytes || !s.docLoaded) return;
  const task = { id: `preflight-${Date.now()}`, label: 'Running PDF/A preflight', progress: -1, startedAt: Date.now() };
  store.setBackgroundTask(task);
  try {
    const { runPdfAPreflight } = await import('@/engine/office/preflight');
    const report = await runPdfAPreflight(s.fileBytes);
    store.setBackgroundTask(null);
    store.openModal('preflight');
    // report handed to the modal via store.linkTargetId-free channel:
    (window as unknown as Record<string, unknown>).__pdfeditPreflight = report;
    logAction('preflight-pdfa', s.fileName, report.isPdfA1bCompliant ? 'compliant' : `issues: ${report.issues.length}`);
  } catch (error) {
    store.setBackgroundTask(null);
    store.toast(`Preflight failed: ${error instanceof Error ? error.message : 'unknown'}`);
  }
}
