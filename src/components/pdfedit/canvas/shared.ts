'use client';

// shared — canvas-local constants + tiny utilities + the contracts shared by
// the PageCanvas module family (hooks, renderers, previews). Extracted
// verbatim from PageCanvas.tsx (behavior-identical move).

import type { PointerEvent as ReactPointerEvent } from 'react';
import type { AnyAnnotation, ToolType } from '@/state/types';

/** Locate-mode cap: pages denser than this render hover-only (perf guard). */
export const LOCATE_MAX = 140;

/** Stable empty slice for pages without annotations (referential identity). */
export const EMPTY_ANNOTATIONS: AnyAnnotation[] = [];

/** Minimum drag size (display pt) before a creation gesture commits. */
export const MIN_SIZE = 4;

/** A point in display space (page top-left origin, PDF user units). */
export interface Pt {
  x: number;
  y: number;
}

/** Effective page size (width/height swapped for 90/270 rotations). */
export interface PageEff {
  w: number;
  h: number;
}

/** Normalized selection bbox (tolerates negative width/height — line/arrow). */
export interface SelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function selBbox(a: AnyAnnotation): SelBox {
  // bbox that tolerates negative width/height (line/arrow)
  const x2 = a.x + a.width;
  const y2 = a.y + a.height;
  return {
    x: Math.min(a.x, x2),
    y: Math.min(a.y, y2),
    w: Math.abs(a.width),
    h: Math.abs(a.height),
  };
}

/** Put the text caret at the end of a contentEditable element. */
export function placeCaretEnd(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Capture the pointer on the element that started a body/handle drag. */
export function capturePointer(e: ReactPointerEvent) {
  try {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  } catch {
    // synthetic pointers
  }
}

export type ResizeDir = 'nw' | 'ne' | 'sw' | 'se';

/** Mutable drag descriptor shared by the creation + manipulation pipelines. */
export interface DragState {
  mode: 'create' | 'move' | 'resize' | 'erase' | 'point';
  point?: 'tip' | 'knee'; // callout leader handle being dragged
  startX: number;
  startY: number;
  orig?: AnyAnnotation;
  dir?: ResizeDir;
  points?: Array<{ x: number; y: number }>;
  draft?: AnyAnnotation | null; // mutable commit source (state mirror may be stale)
  moved?: boolean;
  selectOnUp?: boolean; // open the properties panel on pointerup (post-drag — never mid-drag, see Bug-Hunt B4)
  erasePath?: Array<{ x: number; y: number }>; // eraser gesture trail (display pt)
  erasedAny?: boolean;
}

/** Pointer handlers the per-type annotation renderers wire onto the DOM. */
export interface AnnotationHandlers {
  beginMove: (e: ReactPointerEvent, ann: AnyAnnotation) => void;
  beginResize: (e: ReactPointerEvent, ann: AnyAnnotation, dir: ResizeDir) => void;
  onMovePointerMove: (e: ReactPointerEvent) => void;
  endMove: () => void;
  beginPointDrag: (e: ReactPointerEvent, ann: AnyAnnotation, point: 'tip' | 'knee') => void;
}

/** Everything the per-type annotation renderers need from the orchestrator. */
export interface AnnotationCtx {
  zoom: number;
  activeTool: ToolType;
  selectedAnnotationId: string | null;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  coverTool: boolean;
  handlers: AnnotationHandlers;
}
