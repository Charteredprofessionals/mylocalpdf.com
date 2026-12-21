// rasterize + text-edit burn — MAIN-THREAD-ONLY export passes (Task 62, v3.14.0).
//
// WHY THIS MODULE EXISTS: the export worker (ADR-0010 discipline, exportWorker.ts)
// bundles pdfExporter.ts, which must therefore stay a pure pdf-lib module. Every
// pass that needs pdf.js page rendering or a canvas lives HERE instead:
//   - rasterizeToPdfBytes (Compress / Unlock) — pdf.js render loop, pixel math
//     off-thread via the imageops worker (ADR-0010).
//   - finishExportWithBurn — the text-edit WYSIWYG burn: renders the flagged
//     pages of the fully-vector intermediate through pdf.js (same engine as the
//     on-screen preview) and rebuilds the document with image pages.
// Callers reach these through @/engine/exportOps (worker-first wrappers) or
// direct import; none of it can run inside a worker.

import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import { ERROR_CODES, wrapError } from './errors';
import { logAction } from './audit';
import type { PdfDocumentProxy } from './pdfRenderer';
import { getPdfJs, renderPageToDataUrl, renderPageToImageData } from './pdfRenderer';
// Task 58 (ADR-0010): the rasterize pixel math lives in imageOpsCore.ts (ONE
// algorithm source) and runs in the imageops worker when healthy — the helpers
// below fall back to the identical main-thread core on any worker failure.
import { grayToBitPack, otsuThresholdFirstMax, rgbaToGray } from './imageOpsCore';
import { bwPackInWorker, isImageOpsWorkerAvailable, rgbaToGrayInWorker } from './imageOpsClient';
import { ensureFontFileLength1, resolveBurnDpi, resolveBurnQuality } from './pdfExporter';
// X-02 — the burn finisher re-applies the session attachments the core could
// not (its pendingBurn return precedes the core's attachment block).
import { applyAttachmentsToDoc, setLastAttachmentApply, type AttachmentRecord } from './attachments';
// S-01/S-02 — reachability GC before the finisher's final save (the copyPages
// rebuild drops the intermediate's orphans, this sweep is cheap insurance).
import { gcOrphansWithAudit } from './reachabilityGc';
import { savePdfBytes } from './pdfSave';
import type { PageInfo } from '@/state/types';

export type RasterizeColorMode = 'color' | 'gray' | 'bw';

export interface RasterizeOptions {
  dpi: number; // render resolution (72 = screen, 150 = print-ish)
  jpegQuality: number; // 0..1 (color mode only)
  /** color = JPEG per page (default). gray = 8-bit DeviceGray Flate. bw = 1-bit DeviceGray Flate (Otsu threshold). */
  mode?: RasterizeColorMode;
}

/** RGBA → 8-bit gray: imageops worker first (transferred buffer, zero-copy),
 *  identical main-thread core as fallback (ADR-0010). */
async function rgbaToGrayOffThread(data: Uint8ClampedArray): Promise<Uint8Array> {
  try {
    if (!isImageOpsWorkerAvailable()) throw new Error('imageops unavailable');
    const owned = new Uint8ClampedArray(data); // owned copy — data stays valid for the fallback
    const res = await rgbaToGrayInWorker(owned.buffer as ArrayBuffer);
    return new Uint8Array(res.buf);
  } catch {
    return rgbaToGray(data);
  }
}

/** RGBA → Otsu-thresholded 1-bit packed rows: imageops worker first, identical
 *  main-thread core as fallback (ADR-0010). */
async function grayToBitPackOffThread(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<{ bytes: Uint8Array; threshold: number }> {
  try {
    if (!isImageOpsWorkerAvailable()) throw new Error('imageops unavailable');
    const owned = new Uint8ClampedArray(data);
    const res = await bwPackInWorker(owned.buffer as ArrayBuffer, width, height);
    return { bytes: new Uint8Array(res.buf), threshold: res.threshold };
  } catch {
    const gray = rgbaToGray(data);
    const threshold = otsuThresholdFirstMax(gray);
    return { bytes: grayToBitPack(gray, width, height, threshold), threshold };
  }
}

/**
 * Flate-compress via the browser's native CompressionStream (deflate =
 * RFC1950 zlib, exactly PDF FlateDecode). Returns null when unsupported —
 * callers then emit uncompressed samples, which is bigger but spec-valid.
 */
async function flateCompress(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const CS = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
    if (!CS) return null;
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new CS('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Rebuild the document from rendered page images — DESTRUCTIVE by design:
 * removes the text layer, scripts and structure; visually identical at the
 * chosen DPI. Powers Compress (rasterize preset) and Unlock (strip encryption).
 */
export async function rasterizeToPdfBytes(
  pdfDoc: PdfDocumentProxy,
  pages: PageInfo[],
  options: RasterizeOptions,
): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.create();
    const scale = options.dpi / 72;
    const mode: RasterizeColorMode = options.mode ?? 'color';
    for (const p of pages) {
      // Bug-Hunt A1 — pdf.js renders with the TOTAL rotation (effective-oriented
      // image: w/h swapped for /Rotate 90/270 pages), so the output page must
      // use the EFFECTIVE size and carry NO /Rotate. The old code kept the
      // physical box and drew the landscape render into a portrait page —
      // squashing every rotated page and silently dropping its rotation.
      const effW = p.rotation === 90 || p.rotation === 270 ? p.height : p.width;
      const effH = p.rotation === 90 || p.rotation === 270 ? p.width : p.height;
      const page = doc.addPage([effW, effH]);
      if (p.isBlank || p.originalIndex < 0) continue; // blank page stays blank
      const pxW = Math.max(64, Math.round(effW * scale));
      if (mode === 'color') {
        const dataUrl = await renderPageToDataUrl(
          pdfDoc,
          p.originalIndex,
          p.rotation,
          pxW,
          'image/jpeg',
          options.jpegQuality,
        );
        const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const img = await doc.embedJpg(bytes);
        page.drawImage(img, { x: 0, y: 0, width: effW, height: effH });
      } else {
        // gray / bw — raw pixel access, luma-convert, embed as DeviceGray
        const { data, width, height } = await renderPageToImageData(
          pdfDoc,
          p.originalIndex,
          p.rotation,
          pxW,
        );
        // pixel math runs in the imageops worker when available (ADR-0010)
        let payload: Uint8Array;
        let bpc: number;
        if (mode === 'bw') {
          const packed = await grayToBitPackOffThread(data, width, height);
          payload = packed.bytes;
          bpc = 1;
        } else {
          payload = await rgbaToGrayOffThread(data);
          bpc = 8;
        }
        const compressed = await flateCompress(payload);
        const name = `ImC${p.originalIndex}`;
        const stream = PDFRawStream.of(
          doc.context.obj({
            Type: 'XObject',
            Subtype: 'Image',
            Width: width,
            Height: height,
            ColorSpace: 'DeviceGray',
            BitsPerComponent: bpc,
            ...(compressed ? { Filter: 'FlateDecode' } : {}),
          }),
          compressed ?? payload,
        );
        // setXObject uses the EXACT name — newXObject() uniquifies the tag
        // (key would become /ImC0-<suffix>) and the /Do op would dangle
        page.node.setXObject(PDFName.of(name), doc.context.register(stream));
        page.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(effW, 0, 0, effH, 0, 0),
          drawObject(PDFName.of(name)),
          popGraphicsState(),
        );
      }
    }
    doc.setProducer('PdfEditor');
    const bytes = await savePdfBytes(doc);
    logAction('rasterize', mode, `${pages.length} pages @${options.dpi}dpi`);
    return bytes;
  } catch (error) {
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'rasterizeToPdfBytes');
  }
}

// ---- text-edit burn finisher (main thread; pdf.js render + rebuild) ----

/**
 * Complete an export whose core returned a pendingBurn intermediate: render the
 * flagged pages through pdf.js and rebuild the document with image pages, then
 * apply the FontFile2 /Length1 patch and serialize.
 *
 * Same contract as the pre-Task-62 inline pass: throws on canvas/render failure
 * and CALLERS MUST FAIL-OPEN (exportOps falls back to the vector intermediate),
 * because the burn is a WYSIWYG enhancement, never a correctness gate.
 *
 * X-02 (v3.17.0): the copyPages rebuild inside burnTextEditedPages drops the
 * /Names tree AGAIN (same as the core rebuild), so the session's document
 * attachments must be re-applied HERE — the core returns pendingBurn BEFORE
 * its own attachment block. `attachments`/`attachmentsOpenOnLaunch` mirror
 * ExportInput verbatim (exportOps.ts plumbs them in); fail-open like every
 * other step: an unreadable record is dropped with an audit row, the export
 * continues. S-01/S-02: a reachability GC sweeps any orphans before the save.
 */
export async function finishExportWithBurn(
  intermediate: Uint8Array,
  pages: PageInfo[],
  editedPages: Set<number>,
  fileName: string,
  dpiOption?: number,
  qualityOption?: number,
  attachments?: AttachmentRecord[],
  attachmentsOpenOnLaunch?: boolean,
  /** Task 90 — subset of editedPages whose burn is FAIL-CLOSED: pages with
   *  redact rects. Only used for the audit row here (the fail-closed abort
   *  lives in exportOps, which owns the fail-open salvage policy); passed
   *  through so the audit states exactly which pages were pixel-scrubbed. */
  redactedPages?: Set<number>,
): Promise<Uint8Array> {
  const dpi = resolveBurnDpi(dpiOption);
  const jpegQuality = resolveBurnQuality(qualityOption);
  // pdf-lib cannot mutate a serialized copy directly — reload the intermediate.
  const doc = await PDFDocument.load(intermediate, { ignoreEncryption: true });
  const burned = await burnTextEditedPages(doc, intermediate, pages, editedPages, fileName, dpi, jpegQuality, redactedPages);

  // X-02 — re-apply the session attachments to the rebuilt document (the
  // rebuild's copyPages dropped the /Names tree again). Mirrors the core's
  // TASK 56 block one-to-one: same fail-open, same stats hook, same audit row.
  if (attachments) {
    try {
      const attStats = applyAttachmentsToDoc(
        burned,
        attachments,
        attachmentsOpenOnLaunch ?? false,
      );
      setLastAttachmentApply(attStats);
      if (attStats.embedded > 0 || attStats.dropped > 0) {
        logAction(
          'attachment-apply',
          fileName,
          `embedded:${attStats.embedded} dropped:${attStats.dropped}${attStats.openOnLaunch ? ' openOnLaunch' : ''}`,
        );
      }
    } catch (attachError) {
      setLastAttachmentApply({ embedded: 0, dropped: attachments.length, openOnLaunch: false });
      logAction(
        'attachment-apply-failed',
        fileName,
        attachError instanceof Error ? attachError.message : String(attachError),
      );
    }
  }

  // S-01/S-02 — sweep unreachable objects before the final serialize (the
  // rebuild copies only reachable subtrees, so this is cheap insurance that
  // also covers anything the attachment apply itself orphaned). Fail-open.
  gcOrphansWithAudit(burned, fileName, 'burn-finish');
  await ensureFontFileLength1(burned); // Acrobat: FontFile2 needs /Length1
  return savePdfBytes(burned);
}

/**
 * Replace every text-edited page with a full-page raster image of itself and
 * keep all other pages verbatim (page-level burn, not whole-document).
 *
 * How: materialize the fully-vector intermediate (all markups, forms,
 * redactions already applied by the caller), re-render ONLY the flagged
 * pages through pdf.js — the same engine that drew the on-screen preview,
 * so the pixels match what the user saw, including fonts our subsets only
 * approximate — and rebuild the document: flagged pages become a fresh
 * MediaBox + one DCTDecode image; unflagged pages are copyPages'd verbatim
 * (fonts/links/structure intact). Rebuilding (instead of mutating /Contents
 * in place) is what drops the ORIGINAL glyphs: orphaned content streams and
 * the edited pages' font programs never reach the output.
 *
 * Task 65 (v3.17.0) streaming discipline: pdf.js reads the CALLER'S
 * intermediate bytes directly (one owned copy for the transfer — pdf.js
 * detaches its input) instead of re-serializing the just-loaded pdf-lib
 * document, which duplicated the ENTIRE document bytes on every Edit-Text
 * export. Unflagged pages are copied in batches of consecutive runs (each
 * batch's copier is fresh; the intermediate's page objects are distinct per
 * index, so no duplicate-object sharing is possible here).
 *
 * The new page box is the pdf.js scale-1 viewport (CropBox + effective
 * rotation baked into the image), so cropped and rotated pages burn 1:1.
 * Callers must fail-open: this throws on canvas/render failure (e.g.
 * non-browser environments) and the export keeps its vector form.
 */
async function burnTextEditedPages(
  doc: PDFDocument,
  intermediate: Uint8Array,
  pages: PageInfo[],
  editedPages: Set<number>,
  fileName: string,
  dpi: number,
  jpegQuality: number,
  redactedPages?: Set<number>,
): Promise<PDFDocument> {
  const pdfjs = await getPdfJs();
  // pdf.js transfers the data buffer to its worker — hand it a copy
  const renderTask = pdfjs.getDocument({
    data: new Uint8Array(intermediate),
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  });
  const rendered = await renderTask.promise;

  // Task 90 — REDACT PIXEL BURN, narrowed to image-only pages. The core adds
  // every page carrying redact rects to the burn set (fail-closed bias), but
  // rasterizing a TEXT page would strip selectability from everything else on
  // it for zero safety gain: applyTrueRedaction already REMOVED the covered
  // glyphs from its content streams. Only redacted pages WITHOUT a real text
  // layer (scans — the covered content is image pixels that would otherwise
  // ship recoverable inside the image XObject) keep their burn flag. The
  // chars threshold mirrors textEdit's SCAN_TEXT_CHARS semantics (>= 20
  // non-whitespace chars = a usable text layer). Unreadable text content
  // fails CLOSED: the page stays in the burn set (rasterized = certain scrub).
  const burnSet = new Set<number>();
  for (const i of editedPages) {
    if (!redactedPages?.has(i)) {
      burnSet.add(i);
      continue;
    }
    try {
      const pg = await rendered.getPage(i + 1);
      const tc = await pg.getTextContent();
      let chars = 0;
      for (const raw of tc.items as Array<{ str?: string }>) {
        chars += (raw.str ?? '').replace(/\s/g, '').length;
      }
      if (chars >= 20) continue; // text-rich redacted page — surgery suffices, stays vector
    } catch {
      // text content unavailable — keep the burn flag (fail-closed)
    }
    burnSet.add(i);
  }

  const isBurnable = (i: number): boolean => {
    const p = pages[i];
    return burnSet.has(i) && !p.isBlank && p.originalIndex >= 0;
  };

  try {
    const out = await PDFDocument.create();
    let i = 0;
    while (i < pages.length) {
      if (!isBurnable(i)) {
        // Copy the longest consecutive run of verbatim pages in one call
        // (each index is a DISTINCT page object of the intermediate, so
        // batching cannot make two target pages share a page dict).
        let j = i;
        while (j < pages.length && !isBurnable(j)) j++;
        const copied = await out.copyPages(doc, Array.from({ length: j - i }, (_, k) => i + k));
        for (const cp of copied) out.addPage(cp);
        i = j;
        continue;
      }
      const p = pages[i];
      const rpage = await rendered.getPage(i + 1);
      // scale-1 viewport = the exact display box the editor showed
      // (CropBox-applied, effective rotation applied)
      const base = rpage.getViewport({ scale: 1, rotation: p.rotation });
      if (!(base.width > 0) || !(base.height > 0)) {
        throw new Error(`burn: degenerate page box on page ${i + 1}`);
      }
      // renderPageToDataUrl clamps to browser canvas limits internally
      const dataUrl = await renderPageToDataUrl(
        rendered,
        i,
        p.rotation,
        Math.round(base.width * (dpi / 72)),
        'image/jpeg',
        jpegQuality,
      );
      const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = await out.embedJpg(bytes);
      const page = out.addPage([base.width, base.height]);
      page.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
      i++;
    }
    out.setProducer('PdfEditor');
    out.setModificationDate(new Date());
    const burnedRedacted = redactedPages ? [...redactedPages].filter((n) => burnSet.has(n)) : [];
    logAction(
      'burn-textedit',
      fileName,
      `pages:${[...editedPages].sort((a, b) => a - b).map((n) => n + 1).join(',')} @${dpi}dpi q${jpegQuality.toFixed(2)}`
        + (burnedRedacted.length > 0
          ? ` redact-burned:${burnedRedacted.sort((a, b) => a - b).map((n) => n + 1).join(',')}`
          : ''),
    );
    return out;
  } finally {
    // destroy the LOADING TASK (PDFDocumentProxy has no destroy) — tears the
    // one-shot worker transport down; never fails the burn itself
    try {
      await renderTask.destroy();
    } catch {
      // already destroyed / worker gone
    }
  }
}
