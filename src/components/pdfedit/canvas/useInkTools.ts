'use client';

// useInkTools — the freehand ink pointer pipeline (pen + highlighter), the
// ink eraser (splits existing pen strokes live via eraseInkLive) and the
// raster/pixel content eraser (white brush strokes), including the
// rAF-coalesced live preview. Extracted verbatim from PageCanvas.tsx.

import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { store } from '@/state/store';
import { logAction } from '@/engine/audit';
import type { ToolDefaults } from '@/state/store';
import type { AnyAnnotation, ToolType } from '@/state/types';
import { type DragState, type Pt } from './shared';

interface InkToolsDeps {
  activeTool: ToolType;
  defaults: ToolDefaults;
  zoom: number;
  sequenceIndex: number;
  dragRef: { current: DragState | null };
  overlayRef: { current: HTMLDivElement | null };
  setPreview: (a: AnyAnnotation | null) => void;
  toDisplay: (e: { clientX: number; clientY: number }) => Pt;
}

export function useInkTools(deps: InkToolsDeps) {
  const { activeTool, defaults, zoom, sequenceIndex, dragRef, overlayRef, setPreview, toDisplay } = deps;
  // pending requestAnimationFrame id for the live freehand preview (pen/highlight)
  const previewRaf = useRef<number | null>(null);

  // eraser hover ring position (display pt) — visual only. Shared by BOTH
  // eraser tools: the ink eraser (defaults.eraserSize) and the raster/pixel
  // content eraser (defaults.eraserBrush).
  const [eraserRing, setEraserRing] = useState<{ x: number; y: number } | null>(null);
  const ringTool = activeTool === 'eraser' || activeTool === 'contenteraser';
  const ringSize = activeTool === 'contenteraser' ? defaults.eraserBrush : defaults.eraserSize;

  // cancel a pending freehand preview frame if the page unmounts mid-stroke
  useEffect(() => () => {
    if (previewRaf.current !== null) cancelAnimationFrame(previewRaf.current);
  }, []);

  /** Cancel a pending preview frame (first step of the overlay pointer-up). */
  const cancelPendingFrame = () => {
    if (previewRaf.current !== null) {
      cancelAnimationFrame(previewRaf.current);
      previewRaf.current = null;
    }
  };

  /** Down-branch for eraser / content-eraser / draw / highlight. */
  const onPointerDown = (pt: Pt, d: DragState): boolean => {
    if (activeTool === 'eraser') {
      dragRef.current = { mode: 'erase', startX: pt.x, startY: pt.y, erasePath: [pt], erasedAny: false };
      return true;
    }

    if (activeTool === 'contenteraser') {
      // Raster/pixel content eraser — paint an opaque white brush stroke over
      // the page (live preview, committed as an 'eraser' annotation on up).
      // NOT the ink eraser above: that one splits existing pen strokes via
      // eraseInkPass; this one covers whatever is underneath, raster-style.
      const draft: AnyAnnotation = {
        id: 'preview',
        type: 'eraser',
        pageIndex: sequenceIndex,
        x: 0, y: 0, width: 0, height: 0,
        points: [pt],
        strokeWidth: defaults.eraserBrush,
        created: Date.now(),
        _v: 1,
      };
      dragRef.current = { mode: 'create', startX: pt.x, startY: pt.y, moved: false, points: [pt], draft };
      setPreview(draft);
      return true;
    }

    if (activeTool === 'draw' || activeTool === 'highlight') {
      // freehand: seed the live preview immediately so ink appears under the
      // pointer tip on press (a single point renders as a round dot)
      const isHl = activeTool === 'highlight';
      d.points = [pt];
      d.draft = {
        id: 'preview',
        type: 'draw',
        pageIndex: sequenceIndex,
        x: 0, y: 0, width: 0, height: 0,
        tool: isHl ? 'highlight' : 'pen',
        color: isHl ? defaults.highlightColor : defaults.drawingColor,
        // highlighter honors the ink-toolbar size (clamped to a usable band);
        // pen uses the selected width directly
        strokeWidth: isHl ? Math.max(10, defaults.drawingStrokeWidth) : defaults.drawingStrokeWidth,
        style: isHl ? undefined : defaults.drawingStyle,
        points: [pt],
      };
      setPreview(d.draft);
      return true;
    }
    return false;
  };

  /** Move-branch: ink-eraser trail — coalesce samples, one live erase pass. */
  const onEraseMove = (e: ReactPointerEvent, pt: Pt, d: DragState) => {
    // eraser trail: coalesce raw samples this frame, then run one erase pass
    // over the page's ink strokes (live — history is committed once on up)
    const path = d.erasePath!;
    const pushPt = (x: number, y: number) => {
      const prev = path[path.length - 1];
      if (Math.abs(prev.x - x) < 0.05 && Math.abs(prev.y - y) < 0.05) return;
      path.push({ x, y });
    };
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
    if (evs.length > 1) {
      const rect = overlayRef.current!.getBoundingClientRect();
      for (const ce of evs) pushPt((ce.clientX - rect.left) / zoom, (ce.clientY - rect.top) / zoom);
    } else {
      pushPt(pt.x, pt.y);
    }
    d.moved = true;
    const touched = store.eraseInkLive(sequenceIndex, path, defaults.eraserSize / 2);
    if (touched > 0) d.erasedAny = true;
  };

  /** Move-branch: freehand ink tracks the tip via coalesced events + rAF. */
  const onFreehandMove = (e: ReactPointerEvent, pt: Pt, d: DragState) => {
    // freehand (pen / highlight / content-eraser brush): coalesce the raw
    // pointer samples this frame (high-frequency pens & mice emit several
    // events per displayed frame) and push React updates through
    // requestAnimationFrame — ink tracks the tip 1:1 without a re-render storm
    const push = (x: number, y: number) => {
      const prev = d.points![d.points!.length - 1];
      if (Math.abs(prev.x - x) < 0.05 && Math.abs(prev.y - y) < 0.05) return;
      d.points!.push({ x, y });
    };
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
    if (evs.length > 1) {
      const rect = overlayRef.current!.getBoundingClientRect();
      for (const ce of evs) push((ce.clientX - rect.left) / zoom, (ce.clientY - rect.top) / zoom);
    } else {
      push(pt.x, pt.y);
    }
    if (previewRaf.current === null) {
      previewRaf.current = requestAnimationFrame(() => {
        previewRaf.current = null;
        const dd = dragRef.current;
        if (dd?.points && (dd.draft?.type === 'draw' || dd.draft?.type === 'eraser')) {
          dd.draft = { ...dd.draft, points: [...dd.points] };
          setPreview(dd.draft);
        }
      });
    }
  };

  /** Up: final freehand flush — incorporate the release position. */
  const flushFreehand = (e: ReactPointerEvent | undefined, d: DragState) => {
    // final freehand flush — incorporate the release position (fast strokes
    // can outrun move events by a frame) so committed ink matches what was drawn
    const pts = d.points;
    const draft = d.draft;
    if (!pts || !draft || (draft.type !== 'draw' && draft.type !== 'eraser')) return;
    if (e) {
      const last = toDisplay(e);
      const prev = pts[pts.length - 1];
      if (Math.abs(prev.x - last.x) > 0.05 || Math.abs(prev.y - last.y) > 0.05) pts.push(last);
    }
    d.draft = { ...draft, points: [...pts] };
  };

  /** Up: commit finished pen/highlight ('draw') or content-eraser strokes. */
  const commitUp = (p: AnyAnnotation): boolean => {
    if (p.type === 'draw') {
      if (p.points!.length < 2) return true;
      const { id: _drop, ...rest } = p;
      void _drop;
      store.addAnnotation(rest);
      return true;
    }
    if (p.type === 'eraser') {
      // commit the painted white brush stroke (a single tap = a round dot).
      // x/y/width/height store the stroke bbox (centerline ± half brush width)
      // so selection, move and z-order behave like any other annotation.
      const pts = p.points!;
      if (!pts.length) return true;
      const half = p.strokeWidth / 2;
      const minX = Math.min(...pts.map((q) => q.x)) - half;
      const minY = Math.min(...pts.map((q) => q.y)) - half;
      const maxX = Math.max(...pts.map((q) => q.x)) + half;
      const maxY = Math.max(...pts.map((q) => q.y)) + half;
      const { id: _dropE, ...restE } = p;
      void _dropE;
      store.addAnnotation({ ...restE, x: minX, y: minY, width: maxX - minX, height: maxY - minY });
      logAction('add', 'eraser-stroke');
      return true;
    }
    return false;
  };

  /** Up: ink-eraser gesture finished — one history entry for the whole drag. */
  const finishErase = (d: DragState) => {
    // eraser gesture finished — one history entry for the whole drag
    if (d.erasedAny) {
      store.commitAnnotationHistory();
      logAction('erase-ink');
    }
    dragRef.current = null;
  };

  return {
    eraserRing,
    setEraserRing,
    ringTool,
    ringSize,
    cancelPendingFrame,
    onPointerDown,
    onEraseMove,
    onFreehandMove,
    flushFreehand,
    commitUp,
    finishErase,
  };
}
