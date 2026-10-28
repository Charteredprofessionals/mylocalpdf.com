'use client';

// CalloutView — renderer for 'callout' annotations: combined SVG leader
// (box → knee → arrow tip) + DOM text box. The extent container spans
// box ∪ knee ∪ tip so the leader can reach outside; the text box sits at
// its own offset inside. Tip & knee expose round drag handles when selected.
// Extracted verbatim from PageCanvas.tsx.

import type { CSSProperties, ReactNode } from 'react';
import { store } from '@/state/store';
import type { AnyAnnotation, CalloutAnnotation } from '@/state/types';
import { placeCaretEnd, type AnnotationCtx, type SelBox } from './shared';
import { calloutPointHandles } from './handles';

export function calloutView(
  ann: CalloutAnnotation,
  ctx: AnnotationCtx,
  bbox: SelBox,
  common: CSSProperties,
): { inner: ReactNode; pointHandles: ReactNode } {
  const { zoom, editingId, setEditingId, handlers } = ctx;
  const pad = 14; // arrowhead breathing room beyond the extent
  const ex1 = Math.min(bbox.x, ann.kneeX, ann.tipX) - pad;
  const ey1 = Math.min(bbox.y, ann.kneeY, ann.tipY) - pad;
  const ex2 = Math.max(bbox.x + bbox.w, ann.kneeX, ann.tipX) + pad;
  const ey2 = Math.max(bbox.y + bbox.h, ann.kneeY, ann.tipY) + pad;
  Object.assign(common, {
    left: ex1 * zoom,
    top: ey1 * zoom,
    width: (ex2 - ex1) * zoom,
    height: (ey2 - ey1) * zoom,
  });
  const bx = (bbox.x - ex1) * zoom;
  const by = (bbox.y - ey1) * zoom;
  const bw = bbox.w * zoom;
  const bh = bbox.h * zoom;
  const kx = (ann.kneeX - ex1) * zoom;
  const ky = (ann.kneeY - ey1) * zoom;
  const tx = (ann.tipX - ex1) * zoom;
  const ty = (ann.tipY - ey1) * zoom;
  // leader anchors on the box perimeter point nearest the knee
  const ax = Math.max(bx, Math.min(kx, bx + bw));
  const ay = Math.max(by, Math.min(ky, by + bh));
  const lw = Math.max(1, ann.borderWidth * zoom);
  const ang = Math.atan2(ty - ky, tx - kx);
  const head = Math.max(9, lw * 4);
  const sp = Math.PI / 7;
  const isEditing = editingId === ann.id;
  const inner: ReactNode = (
    <>
      <svg className="ann-shape-svg" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible' }}>
        <polyline points={`${ax},${ay} ${kx},${ky} ${tx},${ty}`} fill="none" stroke={ann.strokeColor} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round" />
        <line x1={tx} y1={ty} x2={tx + head * Math.cos(ang + Math.PI - sp)} y2={ty + head * Math.sin(ang + Math.PI - sp)} stroke={ann.strokeColor} strokeWidth={lw} strokeLinecap="round" />
        <line x1={tx} y1={ty} x2={tx + head * Math.cos(ang + Math.PI + sp)} y2={ty + head * Math.sin(ang + Math.PI + sp)} stroke={ann.strokeColor} strokeWidth={lw} strokeLinecap="round" />
      </svg>
      <div
        className="ann-callout-box"
        style={{
          left: bx, top: by, width: bw, height: bh,
          background: ann.fillColor,
          border: `${lw}px solid ${ann.strokeColor}`,
          color: ann.textColor,
          fontSize: ann.fontSize * zoom,
        }}
        onPointerDown={(e) => {
          if (isEditing) e.stopPropagation(); // caret placement, not drag
        }}
      >
        {isEditing ? (
          <div
            contentEditable
            suppressContentEditableWarning
            data-no-drag
            ref={(el) => {
              if (el && !el.dataset.focused) {
                el.dataset.focused = '1';
                el.focus();
                placeCaretEnd(el);
              }
            }}
            onInput={(e) =>
              store.updateAnnotationLive(ann.id, {
                text: (e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, ''),
              } as Partial<AnyAnnotation>)
            }
            onBlur={(e) => {
              const text = (e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, '');
              setEditingId(null);
              store.commitAnnotationHistory();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (e.currentTarget as HTMLDivElement).blur();
              e.stopPropagation();
            }}
            style={{ width: '100%', height: '100%', outline: 'none', overflow: 'auto' }}
          >
            {ann.text}
          </div>
        ) : (
          <div style={{ whiteSpace: 'pre-wrap', width: '100%', pointerEvents: 'none' }}>
            {ann.text || <span style={{ opacity: 0.5 }}>Double-click to add text…</span>}
          </div>
        )}
      </div>
    </>
  );
  const pointHandles: ReactNode = calloutPointHandles(ann, handlers, { tx, ty, kx, ky });
  return { inner, pointHandles };
}
