'use client';

// previews — live drag previews rendered inside the annotation layer during
// creation gestures: rAF-coalesced freehand ink, the content-eraser brush,
// the polyline/polygon rubber-band, and the rect-ish drafts (whiteout cover,
// shape incl. live revision-cloud arcs, markup bar, callout stub). Extracted
// verbatim from PageCanvas.tsx (behavior-identical move).

import type { ReactNode } from 'react';
import { inkOutlinePath, markerStrokeOptions, penStrokeOptions, stylizeInk } from '@/engine/ink';
import { cloudPathData } from '@/engine/geometry';
import type { ToolDefaults } from '@/state/store';
import type { AnyAnnotation, DrawAnnotation, EraserAnnotation } from '@/state/types';
import type { Pt } from './shared';

/** Live freehand ink — identical geometry to the committed draw annotation. */
export function drawPreview(preview: DrawAnnotation, zoom: number): ReactNode {
  // live freehand ink — identical geometry to the committed draw
  // annotation (same inkOutlinePath pass) so the stroke never jumps on commit
  const isHl = preview.tool === 'highlight';
  const ink = preview.points.length > 1 && (preview.style ?? 'solid') === 'solid'
    ? inkOutlinePath(preview.points, isHl ? markerStrokeOptions(preview.strokeWidth) : penStrokeOptions(preview.strokeWidth))
    : null;
  if (ink) {
    const pad = (preview.strokeWidth * zoom) / 2 + 2;
    const w = (ink.maxX - ink.minX) * zoom + pad * 2;
    const h = (ink.maxY - ink.minY) * zoom + pad * 2;
    return (
      <div
        className="ann"
        style={{
          left: ink.minX * zoom - pad,
          top: ink.minY * zoom - pad,
          width: w,
          height: h,
          pointerEvents: 'none',
          zIndex: 999,
        }}
      >
        <svg
          className="ann-shape-svg"
          viewBox={`0 0 ${w} ${h}`}
          style={{ width: w, height: h, mixBlendMode: isHl ? 'multiply' : undefined }}
        >
          <path
            d={ink.d}
            transform={`translate(${pad} ${pad}) scale(${zoom})`}
            fill={preview.color}
            fillOpacity={isHl ? 0.4 : 1}
          />
        </svg>
      </div>
    );
  }
  const styl = stylizeInk(preview.points, preview.style, preview.strokeWidth);
  const allPts = [...styl.polyline, ...styl.segments.flat()];
  const src = allPts.length ? allPts : preview.points;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const q of src) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
  }
  const isWavy = (preview.style ?? 'solid') === 'wavy';
  const pad = (preview.strokeWidth * zoom) / 2 + 2 + (isWavy ? preview.strokeWidth * 0.4 * zoom : 0);
  const w = (maxX - minX) * zoom + pad * 2;
  const h = (maxY - minY) * zoom + pad * 2;
  return (
    <div
      className="ann"
      style={{
        left: minX * zoom - pad,
        top: minY * zoom - pad,
        width: w,
        height: h,
        pointerEvents: 'none',
        zIndex: 999,
      }}
    >
      <svg
        className="ann-shape-svg"
        viewBox={`0 0 ${w} ${h}`}
        style={{ width: w, height: h, mixBlendMode: isHl ? 'multiply' : undefined }}
      >
        {preview.points.length === 1 && styl.segments.length === 0 && styl.polyline.length <= 1 ? (
          <circle
            cx={pad}
            cy={pad}
            r={(preview.strokeWidth * zoom) / 2}
            fill={preview.color}
            fillOpacity={isHl ? 0.4 : 1}
          />
        ) : (
          <>
            {styl.segments.map(([a, b], i) => (
              <line
                key={`pv-seg-${i}`}
                x1={(a.x - minX) * zoom + pad}
                y1={(a.y - minY) * zoom + pad}
                x2={(b.x - minX) * zoom + pad}
                y2={(b.y - minY) * zoom + pad}
                stroke={preview.color}
                strokeWidth={preview.strokeWidth * zoom}
                strokeOpacity={isHl ? 0.4 : 1}
                strokeLinecap="round"
              />
            ))}
            {styl.polyline.length > 1 && (
              <polyline
                points={styl.polyline.map((q) => `${(q.x - minX) * zoom + pad},${(q.y - minY) * zoom + pad}`).join(' ')}
                fill="none"
                stroke={preview.color}
                strokeWidth={preview.strokeWidth * zoom}
                strokeOpacity={isHl ? 0.4 : 1}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </>
        )}
      </svg>
    </div>
  );
}

/** Live content-eraser brush — identical geometry to the committed stroke. */
export function eraserPreview(preview: EraserAnnotation, zoom: number): ReactNode {
  // live content-eraser brush — identical geometry to the committed
  // 'eraser' annotation (opaque white, round caps) so the stroke never
  // jumps on commit. The hover ring above shows the brush footprint.
  const pts = preview.points;
  const pad = (preview.strokeWidth * zoom) / 2 + 2;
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
  return (
    <div
      className="ann"
      style={{
        left: minX * zoom - pad,
        top: minY * zoom - pad,
        width: w,
        height: h,
        pointerEvents: 'none',
        zIndex: 999,
      }}
    >
      <svg className="ann-shape-svg" viewBox={`0 0 ${w} ${h}`} style={{ width: w, height: h }}>
        {pts.length === 1 ? (
          <circle
            cx={pad}
            cy={pad}
            r={(preview.strokeWidth * zoom) / 2}
            fill="#ffffff"
          />
        ) : (
          <polyline
            points={pts.map((q) => `${(q.x - minX) * zoom + pad},${(q.y - minY) * zoom + pad}`).join(' ')}
            fill="none"
            stroke="#ffffff"
            strokeWidth={preview.strokeWidth * zoom}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </div>
  );
}

/** Rubber-band vertex preview: placed vertices + segment to the pointer. */
export function polyPreview(opts: {
  polyDraft: Array<Pt>;
  polyHover: Pt | null;
  defaults: ToolDefaults;
  zoom: number;
}): ReactNode {
  const { polyDraft, polyHover, defaults, zoom } = opts;
  const pts = [...polyDraft, ...(polyHover ? [polyHover] : [])];
  const view = pts.map((q) => `${q.x * zoom},${q.y * zoom}`).join(' ');
  const closing = defaults.shapeType === 'polygon' && polyDraft.length >= 3 && polyHover &&
    Math.hypot(polyHover.x - polyDraft[0].x, polyHover.y - polyDraft[0].y) < 10 / zoom;
  const dash = defaults.shapeDashed ? `${6 * zoom} ${4 * zoom}` : undefined;
  return (
    <svg className="ann-shape-svg" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none', zIndex: 999 }}>
      {defaults.shapeType === 'polygon' ? (
        <polygon
          points={view}
          fill={defaults.shapeFillColor === 'transparent' ? 'rgba(37,99,235,0.08)' : defaults.shapeFillColor}
          stroke={defaults.shapeStrokeColor}
          strokeWidth={defaults.shapeStrokeWidth * zoom}
          strokeDasharray={dash}
          strokeLinejoin="round"
        />
      ) : (
        <polyline
          points={view}
          fill="none"
          stroke={defaults.shapeStrokeColor}
          strokeWidth={defaults.shapeStrokeWidth * zoom}
          strokeDasharray={dash}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {closing && <circle cx={polyDraft[0].x * zoom} cy={polyDraft[0].y * zoom} r={5} fill={defaults.shapeStrokeColor} />}
      {polyDraft.map((q, i) => (
        <circle key={`v-${i}`} cx={q.x * zoom} cy={q.y * zoom} r={2.5} fill={defaults.shapeStrokeColor} />
      ))}
    </svg>
  );
}

/** Rect-ish draft preview: whiteout cover, shape (cloud/line/arrow/other),
 *  markup bar or callout stub. */
export function rectPreview(preview: AnyAnnotation, zoom: number, defaults: ToolDefaults): ReactNode {
  return (
    <div
      className="ann"
      style={{
        left: Math.min(preview.x, preview.x + preview.width) * zoom,
        top: Math.min(preview.y, preview.y + preview.height) * zoom,
        width: Math.abs(preview.width) * zoom,
        height: Math.max(2, Math.abs(preview.height)) * zoom,
        pointerEvents: 'none',
        zIndex: 999,
      }}
    >
      {preview.type === 'whiteout' && <div className="ann-whiteout" style={{ background: preview.fill || '#ffffff', opacity: 0.85 }} />}
      {preview.type === 'shape' && (() => {
        if (preview.shape === 'cloud') {
          // revision cloud drag preview — full scalloped path live (the
          // shared builder guarantees the committed/exported shape matches)
          const pts = preview.points ?? [];
          const bx0 = Math.min(preview.x, preview.x + preview.width);
          const by0 = Math.min(preview.y, preview.y + preview.height);
          const psw = defaults.shapeStrokeWidth * zoom;
          const dPath = cloudPathData(
            pts.map((q) => ({ x: (q.x - bx0) * zoom + psw / 2, y: (q.y - by0) * zoom + psw / 2 })),
          );
          if (dPath) {
            return (
              <svg
                className="ann-shape-svg"
                viewBox={`0 0 ${Math.max(2, Math.abs(preview.width) * zoom)} ${Math.max(2, Math.abs(preview.height) * zoom)}`}
                style={{ width: '100%', height: '100%' }}
              >
                <path
                  d={dPath}
                  fill={defaults.shapeFillColor === 'transparent' ? 'none' : defaults.shapeFillColor}
                  stroke={defaults.shapeStrokeColor}
                  strokeWidth={psw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            );
          }
          return null;
        }
        if (preview.shape === 'line' || preview.shape === 'arrow') {
          const W = Math.abs(preview.width) * zoom;
          const H = Math.max(2, Math.abs(preview.height)) * zoom;
          const x1 = preview.width < 0 ? W : 0;
          const y1 = preview.height < 0 ? H : 0;
          const x2 = preview.width < 0 ? 0 : W;
          const y2 = preview.height < 0 ? 0 : H;
          return (
            <svg className="ann-shape-svg" viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: '100%' }}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={defaults.shapeStrokeColor} strokeWidth={defaults.shapeStrokeWidth * zoom} strokeLinecap="round" />
            </svg>
          );
        }
        return (
          <div
            style={{
              width: '100%', height: '100%',
              border: `${defaults.shapeStrokeWidth}px solid ${defaults.shapeStrokeColor}`,
              background: defaults.shapeFillColor === 'transparent' ? 'transparent' : defaults.shapeFillColor,
              borderRadius: defaults.shapeType === 'ellipse' ? '50%' : 2,
              pointerEvents: 'none',
            }}
          />
        );
      })()}
      {preview.type === 'markup' && (
        <div style={{ width: '100%', height: 2, background: preview.color, marginTop: 0 }} />
      )}
      {preview.type === 'callout' && (() => {
        // dashed box + leader stub to the default tip position
        const bx0 = Math.min(preview.x, preview.x + preview.width);
        const by0 = Math.min(preview.y, preview.y + preview.height);
        const k = { x: (preview.kneeX - bx0) * zoom, y: (preview.kneeY - by0) * zoom };
        const t = { x: (preview.tipX - bx0) * zoom, y: (preview.tipY - by0) * zoom };
        return (
          <svg className="ann-shape-svg" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible' }}>
            <rect
              x={0} y={0}
              width={Math.abs(preview.width) * zoom}
              height={Math.abs(preview.height) * zoom}
              fill={preview.fillColor}
              stroke={preview.strokeColor}
              strokeWidth={Math.max(1, 1.5 * zoom)}
              strokeDasharray={`${5 * zoom} ${3 * zoom}`}
            />
            <polyline
              points={`0,${k.y} ${k.x},${k.y} ${t.x},${t.y}`}
              fill="none"
              stroke={preview.strokeColor}
              strokeWidth={Math.max(1, 1.5 * zoom)}
              strokeLinecap="round"
            />
          </svg>
        );
      })()}
    </div>
  );
}
