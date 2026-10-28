'use client';

// usePageRender — Layer 1 of the page canvas: lazy visibility (Intersection
// Observer) + rasterized PDF.js background rendering (blank pages get a flat
// white fill). Extracted verbatim from PageCanvas.tsx (behavior-identical).

import { useEffect, useState } from 'react';
import { renderPageToCanvas, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { PageInfo } from '@/state/types';

interface PageRenderDeps {
  page: PageInfo;
  sequenceIndex: number;
  pdfDoc: PdfDocumentProxy;
  zoom: number;
  cssW: number;
  cssH: number;
  canvasRef: { current: HTMLCanvasElement | null };
  holderRef: { current: HTMLDivElement | null };
}

export function usePageRender(deps: PageRenderDeps) {
  const { page, sequenceIndex, pdfDoc, zoom, cssW, cssH, canvasRef, holderRef } = deps;
  const [visible, setVisible] = useState(sequenceIndex < 2);

  // lazy visibility
  useEffect(() => {
    if (visible || !holderRef.current) return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setVisible(true)),
      { root: null, rootMargin: '700px 0px' },
    );
    io.observe(holderRef.current);
    return () => io.disconnect();
  }, [visible]);

  // Layer 1: PDF render
  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (page.isBlank) {
      canvas.width = cssW;
      canvas.height = cssH;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cssW, cssH);
      }
      return;
    }
    renderPageToCanvas(pdfDoc, {
      canvas,
      pageIndex: page.originalIndex,
      zoom,
      rotation: page.rotation,
    }).catch(() => undefined);
  }, [visible, pdfDoc, page.originalIndex, page.isBlank, page.rotation, zoom, cssW, cssH]);
}
