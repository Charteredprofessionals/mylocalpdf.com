'use client';

// InkShapes — renderer for 'draw' annotations (pen + highlighter). Polished
// strokes use the perfect-freehand filled outline (engine/ink.ts); dashed /
// wavy styles and degenerate 1-point strokes keep the classic stylizeInk
// polyline pipeline. Extracted verbatim from PageCanvas.tsx.

import type { CSSProperties, ReactNode } from 'react';
import { inkOutlinePath, markerStrokeOptions, penStrokeOptions, stylizeInk } from '@/engine/ink';
import type { DrawAnnotation } from '@/state/types';

export function inkView(ann: DrawAnnotation, zoom: number, common: CSSProperties): ReactNode {
  const isHl = ann.tool === 'highlight';
  // Polished vector-ink path (pen + marker, solid style): perfect-freehand
  // filled outline. Dashed/wavy styles and degenerate 1-point strokes keep
  // the classic stylizeInk polyline pipeline below.
  const ink = ann.points.length > 1 && (ann.style ?? 'solid') === 'solid'
    ? inkOutlinePath(ann.points, isHl ? markerStrokeOptions(ann.strokeWidth) : penStrokeOptions(ann.strokeWidth))
    : null;
  if (ink) {
    const pad = (ann.strokeWidth * zoom) / 2 + 2;
    const w = (ink.maxX - ink.minX) * zoom + pad * 2;
    const h = (ink.maxY - ink.minY) * zoom + pad * 2;
    Object.assign(common, {
      left: (ink.minX - pad / zoom) * zoom,
      top: (ink.minY - pad / zoom) * zoom,
      width: w,
      height: h,
      pointerEvents: 'none' as const,
    });
    return (
      <svg
        className="ann-shape-svg"
        viewBox={`0 0 ${w} ${h}`}
        style={{ width: w, height: h, mixBlendMode: isHl ? 'multiply' : undefined }}
      >
        <path
          d={ink.d}
          transform={`translate(${pad} ${pad}) scale(${zoom})`}
          fill={ann.color}
          fillOpacity={isHl ? 0.4 : 1}
        />
      </svg>
    );
  }
  const styl = stylizeInk(ann.points, ann.style, ann.strokeWidth);
  const allPts = [...styl.polyline, ...styl.segments.flat()];
  const xs = allPts.length ? allPts.map((p) => p.x) : ann.points.map((p) => p.x);
  const ys = allPts.length ? allPts.map((p) => p.y) : ann.points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  const isWavy = (ann.style ?? 'solid') === 'wavy';
  const pad = (ann.strokeWidth * zoom) / 2 + 2 + (isWavy ? ann.strokeWidth * 0.4 * zoom : 0);
  const w = (maxX - minX) * zoom + pad * 2;
  const h = (maxY - minY) * zoom + pad * 2;
  Object.assign(common, {
    left: (minX - pad / zoom) * zoom,
    top: (minY - pad / zoom) * zoom,
    width: w,
    height: h,
    pointerEvents: 'none' as const,
  });
  const toView = (p: { x: number; y: number }) => `${(p.x - minX) * zoom + pad},${(p.y - minY) * zoom + pad}`;
  return (
    <svg
      className="ann-shape-svg"
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: w, height: h, mixBlendMode: isHl ? 'multiply' : undefined }}
    >
      {styl.segments.map(([a, b], i) => (
        <line
          key={`seg-${i}`}
          x1={(a.x - minX) * zoom + pad}
          y1={(a.y - minY) * zoom + pad}
          x2={(b.x - minX) * zoom + pad}
          y2={(b.y - minY) * zoom + pad}
          stroke={ann.color}
          strokeWidth={ann.strokeWidth * zoom}
          strokeOpacity={isHl ? 0.4 : 1}
          strokeLinecap="round"
        />
      ))}
      {styl.polyline.length > 1 && (
        <polyline
          points={styl.polyline.map(toView).join(' ')}
          fill="none"
          stroke={ann.color}
          strokeWidth={ann.strokeWidth * zoom}
          strokeOpacity={isHl ? 0.4 : 1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {styl.polyline.length === 1 && styl.segments.length === 0 && (
        <circle
          cx={(styl.polyline[0].x - minX) * zoom + pad}
          cy={(styl.polyline[0].y - minY) * zoom + pad}
          r={(ann.strokeWidth * zoom) / 2}
          fill={ann.color}
          fillOpacity={isHl ? 0.4 : 1}
        />
      )}
    </svg>
  );
}
