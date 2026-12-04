'use client';

// useManipulate — move / resize / callout-leader-point drag pipelines and the
// history commit on release. Attach beginMove to annotation bodies and
// beginResize/beginPointDrag to their handles. Extracted verbatim from
// PageCanvas.tsx (behavior-identical move).

import type { PointerEvent as ReactPointerEvent } from 'react';
import { store } from '@/state/store';
import type { AnyAnnotation, ToolType } from '@/state/types';
import { capturePointer, type DragState, type Pt } from './shared';

interface ManipulateDeps {
  activeTool: ToolType;
  coverTool: boolean;
  dragRef: { current: DragState | null };
  toDisplay: (e: { clientX: number; clientY: number }) => Pt;
}

export function useManipulate(deps: ManipulateDeps) {
  const { activeTool, coverTool, dragRef, toDisplay } = deps;

  const beginPointDrag = (e: ReactPointerEvent, ann: AnyAnnotation, point: 'tip' | 'knee') => {
    if (e.button !== 0 || ann.type !== 'callout') return;
    e.stopPropagation();
    const pt = toDisplay(e);
    dragRef.current = { mode: 'point', point, startX: pt.x, startY: pt.y, orig: { ...ann } };
    capturePointer(e);
  };

  // ---------- move / resize ----------

  const beginMove = (e: ReactPointerEvent, ann: AnyAnnotation) => {
    if (e.button !== 0) return;
    // Select moves anything; the cover tools move their own boxes in place
    // (Sejda-style direct manipulation — no tool round-trip needed).
    const coverAdjust = coverTool && ann.type === 'whiteout';
    if (activeTool !== 'select' && !coverAdjust) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select, [data-no-drag]')) return;
    e.stopPropagation();
    // selectSilent at pointerdown: mounting the properties panel mid-drag
    // re-centers the viewport and teleports the annotation (Bug-Hunt B4).
    // The panel opens on pointerup instead (endMove), after the drag settles.
    store.selectSilent(ann.id);
    const pt = toDisplay(e);
    dragRef.current = { mode: 'move', startX: pt.x, startY: pt.y, orig: { ...ann }, selectOnUp: !coverAdjust };
    capturePointer(e);
  };

  const beginResize = (e: ReactPointerEvent, ann: AnyAnnotation, dir: 'nw' | 'ne' | 'sw' | 'se') => {
    if (e.button !== 0) return; // Bug-Hunt B10 — siblings guard; context-menu/middle-click must not drag
    e.stopPropagation();
    const pt = toDisplay(e);
    dragRef.current = { mode: 'resize', startX: pt.x, startY: pt.y, orig: { ...ann }, dir };
    capturePointer(e);
  };

  const onMovePointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || !d.orig) return;
    const pt = toDisplay(e);
    if (d.mode === 'move') {
      const dx = pt.x - d.startX;
      const dy = pt.y - d.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      const o = d.orig;
      const patch: Record<string, unknown> = { x: o.x + dx, y: o.y + dy };
      if (o.type === 'draw' || o.type === 'shape' || o.type === 'eraser') {
        // vertex/point-carrying annotations translate their geometry with the box
        if (o.points) patch.points = o.points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
      }
      if (o.type === 'callout') {
        // leader rides along with the box — tip & knee keep their offsets
        patch.tipX = o.tipX + dx;
        patch.tipY = o.tipY + dy;
        patch.kneeX = o.kneeX + dx;
        patch.kneeY = o.kneeY + dy;
      }
      store.updateAnnotationLive(o.id, patch as Partial<AnyAnnotation>);
    } else if (d.mode === 'point' && d.orig?.type === 'callout') {
      // callout leader handles: tip and elbow move independently of the box
      if (d.point === 'tip') {
        store.updateAnnotationLive(d.orig.id, { tipX: pt.x, tipY: pt.y } as Partial<AnyAnnotation>);
      } else {
        store.updateAnnotationLive(d.orig.id, { kneeX: pt.x, kneeY: pt.y } as Partial<AnyAnnotation>);
      }
      d.moved = true;
    } else if (d.mode === 'resize') {
      const dx = pt.x - d.startX;
      const dy = pt.y - d.startY;
      // Bug-Hunt B1 — resize MUST mark moved or the drag is never committed:
      // any later undo would silently revert the user's resize.
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      const o = d.orig;
      let { x, y, width, height } = o;
      if (d.dir === 'se') {
        width = o.width + dx;
        height = o.height + dy;
      } else if (d.dir === 'sw') {
        x = o.x + dx;
        width = o.width - dx;
        height = o.height + dy;
      } else if (d.dir === 'ne') {
        y = o.y + dy;
        width = o.width + dx;
        height = o.height - dy;
      } else {
        x = o.x + dx;
        y = o.y + dy;
        width = o.width - dx;
        height = o.height - dy;
      }
      const patch: Record<string, unknown> = { x, y, width, height };
      if ((o.type === 'shape' || o.type === 'eraser') && o.points?.length) {
        // polyline/polygon/cloud vertices (and content-eraser centerlines)
        // rescale with the bounding box
        const ob = { x: Math.min(o.x, o.x + o.width), y: Math.min(o.y, o.y + o.height), w: Math.abs(o.width), h: Math.abs(o.height) };
        const nb = { x: Math.min(x, x + width), y: Math.min(y, y + height), w: Math.abs(width), h: Math.abs(height) };
        if (ob.w > 0.01 && ob.h > 0.01 && nb.w > 0.01 && nb.h > 0.01) {
          patch.points = o.points.map((q) => ({
            x: nb.x + ((q.x - ob.x) / ob.w) * nb.w,
            y: nb.y + ((q.y - ob.y) / ob.h) * nb.h,
          }));
        }
      }
      store.updateAnnotationLive(o.id, patch as Partial<AnyAnnotation>);
    }
  };

  const endMove = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d && d.moved) store.commitAnnotationHistory();
    // Bug-Hunt B4 — panel opens after the drag settles (click = open, drag = open post-commit)
    if (d && d.selectOnUp && d.orig) store.select(d.orig.id);
  };

  return { beginPointDrag, beginMove, beginResize, onMovePointerMove, endMove };
}
