'use client';

// EraserAndWhiteout — renderers for the whiteout/redact cover and the raster
// content-eraser stroke (opaque paper-white brush). Extracted verbatim from
// PageCanvas.tsx.

import type { CSSProperties, ReactNode } from 'react';
import type { EraserAnnotation, WhiteoutAnnotation } from '@/state/types';

export function whiteoutView(ann: WhiteoutAnnotation): ReactNode {
  return <div className="ann-whiteout" style={{ background: ann.fill || '#ffffff' }} />;
}

export function eraserView(ann: EraserAnnotation, zoom: number, common: CSSProperties): ReactNode {
  // Raster/pixel eraser stroke — an opaque PAPER-WHITE brush that visually
  // hides the page content underneath (Sejda-style content eraser).
  // Z-ORDER: it renders in normal annotation z-order — annotations ABOVE
  // it are NOT erased (they paint over it); only the page content below
  // its z position is covered. Export burns the same white paint ops
  // (pdfExporter case 'eraser') so erased regions stay hidden in the file.
  const pts = ann.points;
  if (pts.length) {
    const pad = (ann.strokeWidth * zoom) / 2 + 2;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of pts) {
      if (q.x < minX) minX = q.x;
      if (q.x > maxX) maxX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.y > maxY) maxY = q.y;
    }
    const w = (maxX - minX) * zoom + pad * 2;
    const h = (maxY - minY) * zoom + pad * 2;
    Object.assign(common, {
      left: (minX - pad / zoom) * zoom,
      top: (minY - pad / zoom) * zoom,
      width: w,
      height: h,
    });
    return (
      <svg className="ann-shape-svg" viewBox={`0 0 ${w} ${h}`} style={{ width: w, height: h }}>
        {pts.length === 1 ? (
          <circle
            cx={(pts[0].x - minX) * zoom + pad}
            cy={(pts[0].y - minY) * zoom + pad}
            r={(ann.strokeWidth * zoom) / 2}
            fill="#ffffff"
          />
        ) : (
          <polyline
            points={pts.map((q) => `${(q.x - minX) * zoom + pad},${(q.y - minY) * zoom + pad}`).join(' ')}
            fill="none"
            stroke="#ffffff"
            strokeWidth={ann.strokeWidth * zoom}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    );
  }
  return null;
}
