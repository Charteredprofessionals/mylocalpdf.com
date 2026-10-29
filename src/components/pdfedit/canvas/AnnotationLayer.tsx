'use client';

// AnnotationLayer — render helpers for the annotation overlay: the per-
// annotation dispatch + selection wrapper (bbox, z-order, move/resize/callout-
// point wiring, double-click behaviors) plus the overlay-level gizmos (eraser
// hover ring, replaced embedded images). Per-type bodies live in the sibling
// view modules. Extracted verbatim from PageCanvas.tsx (behavior-identical).

import type { CSSProperties, ReactNode } from 'react';
import { sanitizeLinkUrl } from '@/engine/sanitize';
import { store } from '@/state/store';
import type { AnyAnnotation } from '@/state/types';
import { selBbox, type AnnotationCtx } from './shared';
import { cornerHandles } from './handles';
import { shapeView } from './ShapeShapes';
import { inkView } from './InkShapes';
import { markupView } from './MarkupBars';
import { whiteoutView, eraserView } from './EraserAndWhiteout';
import { textView, stickyView } from './TextAndSticky';
import { calloutView } from './CalloutView';
import { stampView } from './StampView';
import { linkView, formFieldView } from './FormAndLink';

/** Eraser hover ring — brush footprint cursor (visual only, no hit area). */
export function eraserRingGizmo(
  ring: { x: number; y: number },
  ringSize: number,
  zoom: number,
): ReactNode {
  // Any non-finite input would render NaN left/top/width/height styles
  // ("NaN is an invalid value for the `left` css style property"). A visual
  // gizmo must never crash-render — suppress it instead.
  if (![ring.x, ring.y, ringSize, zoom].every(Number.isFinite)) return null;
  return (
    <div
      data-testid="eraser-ring"
      style={{
        position: 'absolute',
        left: ring.x * zoom - (ringSize * zoom) / 2,
        top: ring.y * zoom - (ringSize * zoom) / 2,
        width: ringSize * zoom,
        height: ringSize * zoom,
        borderRadius: '50%',
        border: '1.5px solid var(--accent, #4c8dff)',
        background: 'rgba(76,141,255,0.12)',
        pointerEvents: 'none',
        zIndex: 998,
      }}
    />
  );
}

/** Replaced embedded images (Task 26) — painted under all annotations. */
export function replacedImageOverlays(
  replacements: Array<{ id: string; dataUrl: string; bbox: { x: number; y: number; width: number; height: number } }>,
  zoom: number,
): ReactNode {
  return replacements.map((r) => (
    <img
      key={r.id}
      src={r.dataUrl}
      alt="replaced image"
      draggable={false}
      style={{
        position: 'absolute',
        left: r.bbox.x * zoom,
        top: r.bbox.y * zoom,
        width: r.bbox.width * zoom,
        height: r.bbox.height * zoom,
        zIndex: 0,
        pointerEvents: 'none',
      }}
    />
  ));
}

export function renderAnnotation(ann: AnyAnnotation, idx: number, ctx: AnnotationCtx): ReactNode {
  const { zoom, activeTool, selectedAnnotationId, coverTool, handlers } = ctx;
  const selected = ann.id === selectedAnnotationId;
  const coverAdjust = coverTool && ann.type === 'whiteout';
  const interactive = activeTool === 'select' || coverAdjust;
  const bbox = selBbox(ann);
  const common: CSSProperties = {
    left: bbox.x * zoom,
    top: bbox.y * zoom,
    width: Math.max(1, bbox.w * zoom),
    height: Math.max(1, bbox.h * zoom),
    zIndex: idx + 1,
  };

  let inner: ReactNode = null;
  let pointHandles: ReactNode = null; // callout tip/knee drag dots

  if (ann.type === 'text') {
    inner = textView(ann, ctx);
  } else if (ann.type === 'shape') {
    inner = shapeView(ann, zoom, bbox);
  } else if (ann.type === 'draw') {
    inner = inkView(ann, zoom, common);
  } else if (ann.type === 'markup') {
    inner = markupView(ann, zoom, bbox, common);
  } else if (ann.type === 'whiteout') {
    inner = whiteoutView(ann);
  } else if (ann.type === 'eraser') {
    inner = eraserView(ann, zoom, common);
  } else if (ann.type === 'image' || ann.type === 'signature') {
    inner = <img className="ann-img" src={ann.dataUrl} alt={ann.type === 'signature' ? 'Signature' : 'Image'} draggable={false} />;
  } else if (ann.type === 'link') {
    inner = linkView(ann);
  } else if (ann.type === 'formfield') {
    inner = formFieldView(ann, selected);
  } else if (ann.type === 'stamp') {
    inner = stampView(ann, zoom);
  } else if (ann.type === 'callout') {
    ({ inner, pointHandles } = calloutView(ann, ctx, bbox, common));
  } else if (ann.type === 'sticky') {
    inner = stickyView(ann, ctx);
  }

  return (
    <div
      key={ann.id}
      className={`ann ${interactive ? 'selectable' : ''} ${selected ? 'selected' : ''}`}
      style={common}
      onPointerDown={(e) => handlers.beginMove(e, ann)}
      onPointerMove={handlers.onMovePointerMove}
      onPointerUp={handlers.endMove}
      onDoubleClick={() => {
        if (ann.type === 'text') ctx.setEditingId(ann.id);
        if (ann.type === 'sticky') ctx.setEditingId(ann.id);
        if (ann.type === 'callout') ctx.setEditingId(ann.id);
        if (ann.type === 'whiteout' && coverTool) store.select(ann.id); // open Properties (cover color) on demand
        if (ann.type === 'link') {
          const u = sanitizeLinkUrl(ann.url);
          if (u) window.open(u, '_blank', 'noopener');
        }
        if (ann.type === 'formfield') store.openModal('link', ann.id);
      }}
    >
      {inner}
      {selected && interactive && (
        <>
          {cornerHandles(ann, handlers)}
          {pointHandles}
        </>
      )}
    </div>
  );
}
