'use client';

// handles — selection gizmo JSX: the four corner resize handles and the
// callout tip/knee leader dots. Extracted verbatim from PageCanvas.tsx.

import type { ReactNode } from 'react';
import type { AnyAnnotation, CalloutAnnotation } from '@/state/types';
import type { AnnotationHandlers } from './shared';

/** Corner resize handles (nw/ne/sw/se) rendered on the selection wrapper. */
export function cornerHandles(ann: AnyAnnotation, handlers: AnnotationHandlers): ReactNode {
  return (['nw', 'ne', 'sw', 'se'] as const).map((dir) => (
    <div
      key={dir}
      className={`handle ${dir}`}
      onPointerDown={(e) => handlers.beginResize(e, ann, dir)}
      onPointerMove={handlers.onMovePointerMove}
      onPointerUp={handlers.endMove}
    />
  ));
}

/** Callout leader drag dots — arrow tip + elbow, rendered when selected. */
export function calloutPointHandles(
  ann: CalloutAnnotation,
  handlers: AnnotationHandlers,
  pts: { tx: number; ty: number; kx: number; ky: number },
): ReactNode {
  return (
    <>
      <div
        className="handle point"
        style={{ left: pts.tx - 5, top: pts.ty - 5 }}
        title="Arrow tip — drag to point at content"
        onPointerDown={(e) => handlers.beginPointDrag(e, ann, 'tip')}
        onPointerMove={handlers.onMovePointerMove}
        onPointerUp={handlers.endMove}
      />
      <div
        className="handle point"
        style={{ left: pts.kx - 5, top: pts.ky - 5 }}
        title="Leader elbow — drag to bend the leader"
        onPointerDown={(e) => handlers.beginPointDrag(e, ann, 'knee')}
        onPointerMove={handlers.onMovePointerMove}
        onPointerUp={handlers.endMove}
      />
    </>
  );
}
