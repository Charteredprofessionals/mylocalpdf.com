'use client';

// MarkupBars — renderer for review-tab 'markup' annotations: snapped bars
// (one per touched text line) or the legacy bbox bar — underline = bottom
// edge, strike = vertical center, squiggle = sine wave along the bottom,
// highlight = translucent full-line fill. Extracted verbatim from
// PageCanvas.tsx.

import type { CSSProperties, ReactNode } from 'react';
import type { MarkupAnnotation } from '@/state/types';
import type { SelBox } from './shared';

export function markupView(ann: MarkupAnnotation, zoom: number, bbox: SelBox, common: CSSProperties): ReactNode {
  const bars = ann.lines ?? [{ x: bbox.x, y: bbox.y, width: bbox.w, height: Math.max(bbox.h, 2) }];
  const ux = Math.min(...bars.map((b) => b.x));
  const uy = Math.min(...bars.map((b) => b.y));
  const ux2 = Math.max(...bars.map((b) => b.x + b.width));
  const uy2 = Math.max(...bars.map((b) => b.y + b.height));
  Object.assign(common, {
    left: ux * zoom,
    top: uy * zoom,
    width: (ux2 - ux) * zoom,
    height: (uy2 - uy) * zoom,
  });
  const th = Math.max(1.5, ann.thickness * zoom);
  const isHlBar = ann.style === 'highlight';
  const isSquig = ann.style === 'squiggle';
  return (
    <svg className="ann-shape-svg" viewBox={`0 0 ${common.width} ${common.height}`} preserveAspectRatio="none" style={{ mixBlendMode: 'multiply' }}>
      {bars.map((b, i) => {
        const bx = (b.x - ux) * zoom;
        const by = (b.y - uy) * zoom;
        const bw = b.width * zoom;
        const bh = Math.max(2, b.height * zoom);
        if (isHlBar) {
          return <rect key={i} x={bx} y={by} width={bw} height={bh} fill={ann.color} fillOpacity={0.35} />;
        }
        const yLine = ann.style === 'underline' || isSquig ? by + bh - th / 2 : by + bh / 2;
        if (isSquig) {
          const amp = Math.max(1.6, th * 1.3);
          const wl = Math.max(5, th * 3);
          let dPath = `M ${bx} ${yLine}`;
          for (let x = bx; x < bx + bw - 0.5; x += wl) {
            const mX = Math.min(x + wl / 2, bx + bw);
            const eX = Math.min(x + wl, bx + bw);
            dPath += ` Q ${x + wl / 4} ${yLine - amp} ${mX} ${yLine} Q ${x + (3 * wl) / 4} ${yLine + amp} ${eX} ${yLine}`;
          }
          return <path key={i} d={dPath} fill="none" stroke={ann.color} strokeWidth={th} strokeLinecap="round" />;
        }
        return <line key={i} x1={bx} y1={yLine} x2={bx + bw} y2={yLine} stroke={ann.color} strokeWidth={th} strokeLinecap="round" />;
      })}
    </svg>
  );
}
