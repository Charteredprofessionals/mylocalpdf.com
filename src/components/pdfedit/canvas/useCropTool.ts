'use client';

// useCropTool — drag-to-draft crop rect + the pending crop confirmation
// state. Extracted verbatim from PageCanvas.tsx (behavior-identical move).

import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { CropRect, ToolType } from '@/state/types';
import type { DragState, Pt } from './shared';

interface CropToolDeps {
  activeTool: ToolType;
  dragRef: { current: DragState | null };
  toDisplay: (e: { clientX: number; clientY: number }) => Pt;
}

export function useCropTool(deps: CropToolDeps) {
  const { activeTool, dragRef, toDisplay } = deps;
  // crop tool
  const [cropDraft, setCropDraft] = useState<CropRect | null>(null);
  const cropDraftRef = useRef<CropRect | null>(null);
  const [cropConfirm, setCropConfirm] = useState<CropRect | null>(null);
  // Task 51: draft flushes to React state at most once per animation frame —
  // the ref (commit authority) stays synchronous, the overlay redraw is coalesced
  const rafRef = useRef<number | null>(null);
  const flushDraft = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setCropDraft(cropDraftRef.current);
    });
  };
  const cancelDraftFrame = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };
  // drop any pending frame on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // mirror ref stays in sync outside of render (react-hooks/refs)
  useEffect(() => {
    if (activeTool === 'crop') return;
    cropDraftRef.current = null;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, [activeTool]);

  /** Down-branch: seed the draft rect. Returns true when the crop tool handled it. */
  const onPointerDown = (pt: Pt): boolean => {
    if (activeTool !== 'crop') return false;
    const rect: CropRect = { x: pt.x, y: pt.y, width: 0, height: 0 };
    cropDraftRef.current = rect;
    setCropDraft(rect);
    dragRef.current = { startX: pt.x, startY: pt.y, mode: 'create', moved: false };
    return true;
  };

  /** Move-branch: live draft rect while dragging (crop tool, create mode). */
  const updateDraft = (pt: Pt, d: DragState) => {
    const rect: CropRect = {
      x: Math.min(d.startX, pt.x),
      y: Math.min(d.startY, pt.y),
      width: Math.abs(pt.x - d.startX),
      height: Math.abs(pt.y - d.startY),
    };
    cropDraftRef.current = rect;
    flushDraft();
  };

  /** Up-branch: finalize the draft; fast drags can outrun move events. */
  const onPointerUp = (e: ReactPointerEvent | undefined, d: DragState | null) => {
    cancelDraftFrame(); // never let a pending frame push a stale draft past the commit
    let rect = cropDraftRef.current;
    // incorporate the final release position (fast drags can outrun move events)
    if (d && e) {
      const pt = toDisplay(e);
      rect = {
        x: Math.min(d.startX, pt.x),
        y: Math.min(d.startY, pt.y),
        width: Math.abs(pt.x - d.startX),
        height: Math.abs(pt.y - d.startY),
      };
    }
    cropDraftRef.current = null;
    setCropDraft(null);
    if (rect && rect.width >= 12 && rect.height >= 12) setCropConfirm(rect);
  };

  return {
    cropDraft,
    cropConfirm,
    cropDraftRef,
    setCropDraft,
    setCropConfirm,
    onPointerDown,
    updateDraft,
    onPointerUp,
  };
}
