'use client';

// ShapeShapes — SVG renderer for 'shape' annotations: polyline/polygon
// vertices, revision-cloud arcs (shared builder — export parity with the PDF
// exporter), rectangle, ellipse and line/arrow with head. Extracted verbatim
// from PageCanvas.tsx.

import type { ReactNode } from 'react';
import { cloudPathData } from '@/engine/geometry';
import type { ShapeAnnotation } from '@/state/types';
import type { SelBox } from './shared';

export function shapeView(ann: ShapeAnnotation, zoom: number, bbox: SelBox): ReactNode {
  const W = bbox.w * zoom;
  const H = bbox.h * zoom;
  const sw = ann.strokeWidth * zoom;
  const stroke = ann.strokeColor;
  const flipX = ann.width < 0;
  const flipY = ann.height < 0;
  return (
    <svg className="ann-shape-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      {(ann.shape === 'polyline' || ann.shape === 'polygon') && (() => {
        const pts = ann.points ?? [];
        const path = pts.map((q) => `${(q.x - bbox.x) * zoom + sw / 2},${(q.y - bbox.y) * zoom + sw / 2}`).join(' ');
        const dash = ann.dashed ? `${6 * zoom} ${4 * zoom}` : undefined;
        return ann.shape === 'polygon' ? (
          <polygon
            points={path}
            fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
            fillOpacity={ann.opacity}
            stroke={sw > 0 ? stroke : 'none'}
            strokeWidth={sw}
            strokeDasharray={dash}
            strokeLinejoin="round"
          />
        ) : (
          <polyline
            points={path}
            fill="none"
            stroke={sw > 0 ? stroke : 'none'}
            strokeWidth={sw}
            strokeDasharray={dash}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })()}
      {ann.shape === 'cloud' && (() => {
        // Revision cloud: every polygon edge becomes a run of arcs bulging
        // toward the centroid. The arc geometry comes from the SHARED
        // builder (engine/geometry.ts cloudPathData) — the exact same path
        // data the PDF exporter feeds to drawSvgPath, so export parity is
        // guaranteed. (Vertex edit rides the polygon pipeline: vertices
        // translate on move, rescale on resize; arcs re-derive.)
        const pts = ann.points ?? [];
        const dPath = cloudPathData(
          pts.map((q) => ({ x: (q.x - bbox.x) * zoom + sw / 2, y: (q.y - bbox.y) * zoom + sw / 2 })),
          undefined,
          ann.bumpDensity,
        );
        if (!dPath) return null;
        const dash = ann.dashed ? `${6 * zoom} ${4 * zoom}` : undefined;
        return (
          <path
            d={dPath}
            fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
            fillOpacity={ann.opacity}
            stroke={sw > 0 ? stroke : 'none'}
            strokeWidth={sw}
            strokeDasharray={dash}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })()}
      {ann.shape === 'rectangle' && (
        <rect
          x={sw / 2} y={sw / 2}
          width={Math.max(0, W - sw)} height={Math.max(0, H - sw)}
          fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
          fillOpacity={ann.opacity}
          stroke={sw > 0 ? stroke : 'none'}
          strokeWidth={sw}
          rx={2}
        />
      )}
      {ann.shape === 'ellipse' && (
        <ellipse
          cx={W / 2} cy={H / 2}
          rx={Math.max(1, W / 2 - sw / 2)} ry={Math.max(1, H / 2 - sw / 2)}
          fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
          fillOpacity={ann.opacity}
          stroke={sw > 0 ? stroke : 'none'}
          strokeWidth={sw}
        />
      )}
      {(ann.shape === 'line' || ann.shape === 'arrow') && (() => {
        const x1 = flipX ? W : 0;
        const y1 = flipY ? H : 0;
        const x2 = flipX ? 0 : W;
        const y2 = flipY ? 0 : H;
        return (
          <>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
            {ann.shape === 'arrow' && (() => {
              const ang = Math.atan2(y2 - y1, x2 - x1);
              const head = Math.max(10, sw * 4);
              const s = Math.PI / 7;
              return (
                <>
                  <line x1={x2} y1={y2} x2={x2 + head * Math.cos(ang + Math.PI - s)} y2={y2 + head * Math.sin(ang + Math.PI - s)} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
                  <line x1={x2} y1={y2} x2={x2 + head * Math.cos(ang + Math.PI + s)} y2={y2 + head * Math.sin(ang + Math.PI + s)} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
                </>
              );
            })()}
          </>
        );
      })()}
    </svg>
  );
}
