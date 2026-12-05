// pdfRenderer — pdf.js wrapper. Spec: docs/system-map.md, docs/ARCHITECTURE.md
// Worker asset resolution: /pdfjs/pdf.worker.min.mjs copied into public/ (see
// docs/invariants-and-gotchas.md — fragile area, do not change casually).

import { ERROR_CODES, PdfEditError, wrapError } from './errors';
import { logAction } from './audit';
import type { PageInfo, Rotation } from '@/state/types';

export type PdfJsLib = typeof import('pdfjs-dist');
export type PdfDocumentProxy = Awaited<ReturnType<PdfJsLib['getDocument']>>['promise'] extends Promise<infer T>
  ? T
  : never;

let pdfjsCache: PdfJsLib | null = null;

export async function getPdfJs(): Promise<PdfJsLib> {
  if (pdfjsCache) return pdfjsCache;
  const lib = await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  pdfjsCache = lib;
  return lib;
}

export interface LoadedDocument {
  pdfDoc: PdfDocumentProxy;
  pages: PageInfo[];
}

/**
 * R1 (audit §9.1): hard page ceiling. PageInfo enumeration is O(n) getPage
 * calls and the editor builds per-page UI state for every entry — a hostile
 * or merely huge document (10k+ pages) previously froze the tab and ballooned
 * memory before the first paint. Documents above the ceiling are refused with
 * an explanatory error instead.
 */
export const MAX_PAGES = 2000;

/** Yield to the event loop every N pages while enumerating. */
const PAGE_ENUM_YIELD = 32;

export async function loadDocument(
  bytes: Uint8Array,
  preserveRotations?: Rotation[],
  password?: string,
): Promise<LoadedDocument> {
  try {
    const pdfjs = await getPdfJs();
    const copy = new Uint8Array(bytes); // pdf.js transfers the buffer — keep caller's copy safe
    const pdfDoc = await pdfjs.getDocument({
      data: copy,
      password,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      // SEC-A8 note: pdfjs-dist 6 no longer has ANY eval path (zero `new
      // Function` call sites in the build; the old isEvalSupported knob was
      // removed upstream) — PostScript functions always run in the interpreter.
    }).promise;

    if (pdfDoc.numPages > MAX_PAGES) {
      throw new PdfEditError(
        ERROR_CODES.PDF_LOAD_FAILED,
        `Document has ${pdfDoc.numPages} pages — the editor supports up to ${MAX_PAGES}. ` +
          'Split the document first (e.g. extract a page range) and open the parts separately.',
      );
    }

    const pages: PageInfo[] = [];
    for (let i = 0; i < pdfDoc.numPages; i++) {
      // Keep the main thread responsive on large-but-allowed documents:
      // hand control back to the event loop every PAGE_ENUM_YIELD pages.
      if (i > 0 && i % PAGE_ENUM_YIELD === 0) await new Promise((r) => setTimeout(r, 0));
      const page = await pdfDoc.getPage(i + 1);
      const view = page.view; // [x1, y1, x2, y2]
      const width = Math.ceil(view[2] - view[0]);
      const height = Math.ceil(view[3] - view[1]);
      const baseRotation = ((((page.rotate % 360) + 360) % 360) || 0) as Rotation;
      const userExtra = preserveRotations?.[i] ?? 0;
      pages.push({
        index: i,
        originalIndex: i,
        width,
        height,
        baseRotation,
        rotation: (((baseRotation + userExtra) % 360) as Rotation),
        isBlank: false,
        // Bug-Hunt A3 — CropBox/MediaBox lower-left: every display→user mapping
        // at export time must translate by this origin (0 for most pages).
        viewX: view[0],
        viewY: view[1],
      });
    }
    docEpoch++; // new document → old rasters must never be reused
    clearRenderCache();
    logAction('open', 'document', `${pdfDoc.numPages} pages`);
    return { pdfDoc, pages };
  } catch (error) {
    // Password-protected source: rethrow UNWRAPPED so the caller can detect
    // error.name === 'PasswordException' and open the unlock password gate.
    if (error instanceof Error && error.name === 'PasswordException') throw error;
    throw wrapError(ERROR_CODES.PDF_LOAD_FAILED, error, 'loadDocument');
  }
}

export interface RenderTarget {
  canvas: HTMLCanvasElement;
  pageIndex: number; // original index (1-based page number = pageIndex+1)
  zoom: number;
  rotation: Rotation; // total effective rotation
}

// Browser canvas limits: Chrome caps a single side at 16384px and total area
// well below 2^28px. Malicious documents declare gigantic MediaBoxes (e.g.
// 1e6×1e6 pt) — unclamped dimensions produce instant failures or multi-GB
// allocations. Clamp both sides and total area.
const MAX_CANVAS_SIDE = 8192;
const MAX_CANVAS_PIXELS = 33_554_432; // 32 MP
/** Exported for the Export-as-images path (Bug-Hunt A6) — same limits everywhere. */
export function clampScale(w: number, h: number): number {
  const W = Math.max(1, w);
  const H = Math.max(1, h);
  return Math.min(
    1,
    MAX_CANVAS_SIDE / W,
    MAX_CANVAS_SIDE / H,
    Math.sqrt(MAX_CANVAS_PIXELS / (W * H)),
  );
}

// ---- page raster cache (see renderPageToCanvas) ----
// ~96 MP budget (≈ 24 pages at 1100×850@2x). LRU eviction by insertion order.
const RASTER_CACHE_MAX_PIXELS = 96_000_000;
const rasterCache = new Map<string, { canvas: HTMLCanvasElement; pixels: number }>();
let rasterCachePixels = 0;
// Bumped on every loadDocument — guarantees a NEW document can never satisfy a
// hit from the OLD document's rasters even at identical index/zoom/rotation.
let docEpoch = 0;

/** Drop every cached page raster. Called when the backing document changes. */
export function clearRenderCache(): void {
  rasterCache.clear();
  rasterCachePixels = 0;
}

/**
 * Monotonic id of the currently loaded document — bumped inside loadDocument
 * before the new doc reaches any component. Component-level caches keyed by
 * page index alone (thumbnails, text lines, …) MUST include this: PageCanvas
 * instances survive a document switch (key is sequenceIndex-based), so a
 * bare `${originalIndex}:${rotation}` key serves the PREVIOUS document's
 * data for the new one (Task 41: stale Edit-Text lines across files).
 */
export function currentDocEpoch(): number {
  return docEpoch;
}

/** Handle for one in-flight page raster (Bug-Hunt M-01). The caller cancels a
 * superseded request; its result is then discarded instead of painting over
 * the newer render ("last-completed wins" used to let a slow old zoom win). */
export interface PageRenderHandle {
  /** Resolves when the raster is painted — or REJECTS on a genuine
   * PAGE_RENDER_FAILED (cancels resolve silently). */
  promise: Promise<void>;
  /** Abort the render. Safe at any point (before/during/after completion):
   * it flips a synchronous stale flag checked after every await and cancels
   * the underlying pdf.js RenderTask mid-raster. */
  cancel(): void;
}

export function renderPageToCanvas(
  pdfDoc: PdfDocumentProxy,
  { canvas, pageIndex, zoom, rotation }: RenderTarget,
): PageRenderHandle {
  // `cancelled` is flipped SYNCHRONOUSLY by cancel() and re-checked after
  // every await resume, so an aborted request can never resize or paint the
  // visible canvas (a resize alone would blank a newer render's output).
  let cancelled = false;
  // pdf.js page.render() returns a RenderTask with .cancel() — typed
  // structurally here, matching the file's derived-type style.
  let task: { cancel: () => void; promise: Promise<void> } | null = null;
  // The epoch at request time: a document swap mid-flight must neither cache
  // this raster under the NEW epoch's key nor paint it onto a canvas the new
  // document already owns (same guard family as the cache key below).
  const epochAtStart = docEpoch;
  const promise = (async (): Promise<void> => {
    try {
      const page = await pdfDoc.getPage(pageIndex + 1);
      if (cancelled || docEpoch !== epochAtStart) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const base = page.getViewport({ scale: zoom * dpr, rotation });
      if (!(base.width > 0) || !(base.height > 0)) {
        throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, 'degenerate page box');
      }
      const k = clampScale(base.width, base.height);
      const viewport = page.getViewport({ scale: zoom * dpr * k, rotation });
      const w = Math.max(1, Math.floor(viewport.width));
      const h = Math.max(1, Math.floor(viewport.height));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, '2D context unavailable');
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
      canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

      // ---- raster cache: annotation edits / page revisits must not re-raster ----
      // Key covers every input that changes pixels (doc epoch, page, zoom, dpr,
      // rotation, size). Cache holds offscreen canvases; painting one onto the
      // visible canvas via drawImage is ~100× cheaper than a pdf.js raster pass.
      const key = `${epochAtStart}|${pageIndex}|${zoom}|${dpr}|${rotation}|${w}x${h}`;
      const hit = rasterCache.get(key);
      if (hit) {
        // LRU touch
        rasterCache.delete(key);
        rasterCache.set(key, hit);
        if (cancelled || docEpoch !== epochAtStart) return;
        context.drawImage(hit.canvas, 0, 0, w, h);
        return;
      }
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const offCtx = off.getContext('2d', { alpha: false });
      if (!offCtx) throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, '2D context unavailable');
      task = page.render({ canvas: off, canvasContext: offCtx, viewport });
      try {
        await task.promise;
      } finally {
        task = null;
      }
      // A COMPLETED raster stays cache-worthy even when its request was
      // superseded mid-flight — the offscreen buffer is not the visible
      // canvas, and the key is epoch-scoped so it can never satisfy a
      // different document. A rejected (cancelled/incomplete) render never
      // reaches this line, so partial output is never cached.
      rasterCache.set(key, { canvas: off, pixels: w * h });
      rasterCachePixels += w * h;
      while (rasterCache.size > 1 && rasterCachePixels > RASTER_CACHE_MAX_PIXELS) {
        const oldest = rasterCache.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        const evicted = rasterCache.get(oldest);
        rasterCache.delete(oldest);
        if (evicted) rasterCachePixels -= evicted.pixels;
      }
      // The visible canvas belongs to the newest request only.
      if (cancelled || docEpoch !== epochAtStart) return;
      context.drawImage(off, 0, 0, w, h);
    } catch (error) {
      // Aborted renders reject by design (RenderTask.cancel, destroyed worker
      // after a document swap) — stay silent; the hook's stale-token/epoch
      // guards own those. Only genuine failures propagate.
      if (cancelled || docEpoch !== epochAtStart) return;
      if (error instanceof PdfEditError) throw error;
      throw wrapError(ERROR_CODES.PAGE_RENDER_FAILED, error, `render page ${pageIndex + 1}`);
    }
  })();
  return {
    promise,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // the render may have already finished or failed — nothing to cancel
      }
      task = null;
    },
  };
}

/**
 * Tear down a pdf.js document proxy (worker + parsed data) — Bug-Hunt M-04:
 * without this, every document swap leaked the previous document's parsed
 * structures and worker for the rest of the session. Best-effort by design:
 * destroy() rejects while renders are still in flight, and those rejections
 * are expected (the render hook's cancel/stale-token handling treats them as
 * cancellation), so cleanup must never fail or delay the swap. Swap sites
 * call this AFTER the new proxy is assigned: the outgoing doc is already
 * unreferenced by state, and any late paint from it is discarded by the
 * epoch guard above.
 */
export function destroyPdfDoc(doc: PdfDocumentProxy | null | undefined): void {
  if (!doc) return;
  try {
    const done = (doc as { destroy?: () => Promise<void> }).destroy?.();
    if (done && typeof done.catch === 'function') done.catch(() => undefined);
  } catch {
    // a broken proxy must never break the swap
  }
}

export async function renderPageToDataUrl(
  pdfDoc: PdfDocumentProxy,
  pageIndex: number,
  rotation: Rotation,
  targetWidthPx = 400,
  format: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = 0.72,
): Promise<string> {
  const page = await pdfDoc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1, rotation });
  if (!(base.width > 0) || !(base.height > 0)) {
    throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, 'degenerate page box');
  }
  const k = clampScale(base.width * (targetWidthPx / base.width), base.height * (targetWidthPx / base.width));
  const scale = (targetWidthPx / base.width) * k;
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext('2d');
  if (!context) throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, '2D context unavailable');
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  return canvas.toDataURL(format, quality);
}

export interface PageImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Render a page to raw RGBA pixels at the requested width — no DPR scaling,
 * no style sizing, no raster cache (one-shot offscreen render). Exists for the
 * grayscale / black-and-white compress pipeline, which needs direct pixel
 * access to luma-convert and bit-pack; the JPEG path keeps using
 * renderPageToDataUrl.
 */
export async function renderPageToImageData(
  pdfDoc: PdfDocumentProxy,
  pageIndex: number,
  rotation: Rotation,
  targetWidthPx = 400,
): Promise<PageImageData> {
  const page = await pdfDoc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1, rotation });
  if (!(base.width > 0) || !(base.height > 0)) {
    throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, 'degenerate page box');
  }
  const k = clampScale(base.width * (targetWidthPx / base.width), base.height * (targetWidthPx / base.width));
  const scale = (targetWidthPx / base.width) * k;
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new PdfEditError(ERROR_CODES.PAGE_RENDER_FAILED, '2D context unavailable');
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  return { data: image.data, width: image.width, height: image.height };
}

export async function extractPageText(
  pdfDoc: PdfDocumentProxy,
  pageIndex: number,
): Promise<string> {
  try {
    const page = await pdfDoc.getPage(pageIndex + 1);
    const content = await page.getTextContent();
    let out = '';
    let lastY: number | null = null;
    for (const item of content.items) {
      if ('str' in item) {
        if (lastY !== null && Math.abs(item.transform[5] - lastY) > 2) out += '\n';
        out += item.str;
        if (item.hasEOL) out += '\n';
        lastY = item.transform[5];
      }
    }
    return out;
  } catch (error) {
    throw wrapError(ERROR_CODES.UNKNOWN, error, `extractText page ${pageIndex + 1}`);
  }
}

export interface ExtractedImage {
  dataUrl: string; // PNG data URL
  width: number;
  height: number;
}

interface RawImage {
  width?: number;
  height?: number;
  data?: Uint8ClampedArray | Uint8Array;
  bitmap?: ImageBitmap;
  kind?: number;
}

/**
 * Extract embedded raster images from a page via the operator list.
 * Handles XObject paints and inline images; returns PNG data URLs.
 */
export async function extractEmbeddedImages(
  pdfDoc: PdfDocumentProxy,
  pageIndex: number,
): Promise<ExtractedImage[]> {
  const page = await pdfDoc.getPage(pageIndex + 1);
  const ops = await page.getOperatorList();

  // Force image decode: pdf.js only populates page.objs when the operator
  // list is CONSUMED (render). A tiny offscreen render guarantees every
  // painted image is decoded and retrievable below.
  try {
    const tiny = page.getViewport({ scale: 32 / Math.max(1, page.getViewport({ scale: 1 }).width) });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(tiny.width));
    c.height = Math.max(1, Math.floor(tiny.height));
    const tc = c.getContext('2d');
    if (tc) await page.render({ canvas: c, canvasContext: tc, viewport: tiny }).promise;
  } catch {
    // decode warm-up best effort
  }

  const OPS = (await getPdfJs()).OPS;
  const paint = new Set<number>([
    OPS.paintImageXObject,
    OPS.paintImageXObjectRepeat,
    OPS.paintInlineImageXObject,
    OPS.paintInlineImageXObjectGroup,
  ]);
  const out: ExtractedImage[] = [];
  const seen = new Set<string>();
  const stores = [
    (page as unknown as { objs?: { get?: (id: string) => RawImage } }).objs,
    (page as unknown as { commonObjs?: { get?: (id: string) => RawImage } }).commonObjs,
  ];
  const getImg = (id: string): RawImage | null => {
    for (const store of stores) {
      try {
        if (!store?.get) continue;
        const img = store.get(id);
        if (img) return img;
      } catch {
        // object not resolved in this store — try the next
      }
    }
    return null;
  };

  const toPng = async (img: RawImage): Promise<ExtractedImage | null> => {
    try {
      const w = img.width ?? 0;
      const h = img.height ?? 0;
      if (!w || !h || w * h > 64_000_000) return null;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      if (img.bitmap) {
        ctx.drawImage(img.bitmap, 0, 0);
      } else if (img.data) {
        const rgba = new Uint8ClampedArray(w * h * 4);
        const src = img.data;
        const kind = img.kind ?? 3; // 1 gray, 2 rgb, 3 rgba
        for (let i = 0, j = 0; i < w * h; i++) {
          if (kind === 1) {
            const v = src[i];
            rgba[j] = v; rgba[j + 1] = v; rgba[j + 2] = v; rgba[j + 3] = 255;
            j += 4;
          } else if (kind === 2) {
            rgba[j] = src[i * 3]; rgba[j + 1] = src[i * 3 + 1]; rgba[j + 2] = src[i * 3 + 2]; rgba[j + 3] = 255;
            j += 4;
          } else {
            rgba[j] = src[i * 4]; rgba[j + 1] = src[i * 4 + 1]; rgba[j + 2] = src[i * 4 + 2]; rgba[j + 3] = src[i * 4 + 3] ?? 255;
            j += 4;
          }
        }
        ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
      } else {
        return null;
      }
      return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
    } catch {
      return null;
    }
  };

  for (let i = 0; i < ops.fnArray.length; i++) {
    if (!paint.has(ops.fnArray[i])) continue;
    const arg = ops.argsArray[i][0];
    try {
      if (typeof arg === 'string') {
        if (seen.has(arg)) continue;
        seen.add(arg);
        const img = getImg(arg);
        if (!img) continue;
        const png = await toPng(img);
        if (png) out.push(png);
      } else if (arg && typeof arg === 'object' && 'data' in (arg as RawImage)) {
        const png = await toPng(arg as RawImage);
        if (png) out.push(png);
      }
    } catch {
      // skip unresolvable image
    }
  }
  return out;
}
