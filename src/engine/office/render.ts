// Render helper for the conversion engines — draws a PDF page into an
// offscreen <canvas> at a chosen pixel width and reports the exact
// pixels-per-point scale so OCR word boxes can be mapped back to PDF points.

import type { PdfDocumentProxy } from '../pdfRenderer';
import type { Rotation } from '@/state/types';
import { loadImageFromUrl } from '@/engine/ocrEngine';

export interface RenderedPageCanvas {
  canvas: HTMLCanvasElement;
  /** canvas pixels per PDF point. */
  scale: number;
}

/** Hard cap on the long edge — keeps OCR/convert canvases memory-safe. */
const MAX_EDGE_PX = 2400;

export async function renderPageToCanvasEl(
  pdfDoc: PdfDocumentProxy,
  originalIndex: number,
  rotation: Rotation,
  targetWidthPx = 1600,
): Promise<RenderedPageCanvas> {
  const page = await pdfDoc.getPage(originalIndex + 1);
  const base = page.getViewport({ scale: 1, rotation });
  if (!(base.width > 0) || !(base.height > 0)) {
    throw new Error('convert: degenerate page box');
  }
  let scale = targetWidthPx / base.width;
  const maxEdge = Math.max(base.width, base.height) * scale;
  if (maxEdge > MAX_EDGE_PX) scale *= MAX_EDGE_PX / maxEdge;
  const viewport = page.getViewport({ scale, rotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('convert: 2D context unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return { canvas, scale: canvas.width / base.width };
}
