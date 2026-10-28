'use client';

// useShapeTools — drag-created vector pipelines: shapes (incl. revision cloud
// + polyline/polygon click-to-place), whiteout/redact covers, review-tab
// markup bars (text-line snapped) and callouts, plus their commit logic.
// Extracted verbatim from PageCanvas.tsx (behavior-identical move).

import { useEffect, useState } from 'react';
import { store } from '@/state/store';
import { collectIntersectedLines, snappedBarRect, type TextLine } from '@/engine/textEdit';
import { logAction } from '@/engine/audit';
import type { ToolDefaults } from '@/state/store';
import type { AnyAnnotation, ToolType } from '@/state/types';
import { MIN_SIZE, type DragState, type Pt } from './shared';

const markupStyleOf = (t: ToolType): 'underline' | 'strikethrough' | 'squiggle' | 'highlight' =>
  t === 'hltext' ? 'highlight' : (t as 'underline' | 'strikethrough' | 'squiggle');

interface ShapeToolsDeps {
  activeTool: ToolType;
  defaults: ToolDefaults;
  zoom: number;
  sequenceIndex: number;
  dragRef: { current: DragState | null };
  setPreview: (a: AnyAnnotation | null) => void;
  setEditingId: (id: string | null) => void;
  ensureLines: () => Promise<TextLine[]>;
  polyTool: boolean;
  markupTool: boolean;
  coverTool: boolean;
  coverDefaultFill: string;
}

export function useShapeTools(deps: ShapeToolsDeps) {
  const {
    activeTool, defaults, zoom, sequenceIndex, dragRef, setPreview, setEditingId,
    ensureLines, polyTool, markupTool, coverTool, coverDefaultFill,
  } = deps;

  // polyline/polygon click-to-place draft (display-space vertices) + hover tip
  const [polyDraft, setPolyDraft] = useState<Array<{ x: number; y: number }> | null>(null);
  const [polyHover, setPolyHover] = useState<{ x: number; y: number } | null>(null);

  // ---------- polyline / polygon commit ----------

  /** Merge consecutive near-duplicate vertices (double-click adds two). */
  const commitPoly = (raw: Array<{ x: number; y: number }>) => {
    setPolyDraft(null);
    setPolyHover(null);
    const pts: Array<{ x: number; y: number }> = [];
    for (const q of raw) {
      const prev = pts[pts.length - 1];
      if (prev && Math.hypot(prev.x - q.x, prev.y - q.y) < 0.75) continue;
      pts.push(q);
    }
    if (pts.length < (defaults.shapeType === 'polygon' ? 3 : 2)) return;
    const xs = pts.map((q) => q.x);
    const ys = pts.map((q) => q.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    store.addAnnotation({
      type: 'shape',
      pageIndex: sequenceIndex,
      x, y,
      width: Math.max(...xs) - x,
      height: Math.max(...ys) - y,
      shape: defaults.shapeType === 'polygon' ? 'polygon' : 'polyline',
      strokeColor: defaults.shapeStrokeColor,
      strokeWidth: defaults.shapeStrokeWidth,
      fillColor: defaults.shapeFillColor,
      opacity: 1,
      dashed: defaults.shapeDashed,
      points: pts,
    });
    logAction('add', `shape:${defaults.shapeType}`);
  };

  // Enter commits the vertex run, Escape cancels it (polyline/polygon).
  // Re-subscribed per render on purpose — commitPoly closes over live defaults.
  useEffect(() => {
    if (!polyTool) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && polyDraft && polyDraft.length >= 2) {
        commitPoly(polyDraft);
      } else if (e.key === 'Escape') {
        setPolyDraft(null);
        setPolyHover(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** Down-branch: polygon-close click, vertex placement, markup bar seed. */
  const onPointerDown = (pt: Pt, d: DragState): boolean => {
    if (polyTool) {
      // click-to-place vertices — drag creation does not apply
      dragRef.current = null;
      if (polyDraft && defaults.shapeType === 'polygon' && polyDraft.length >= 3 &&
          Math.hypot(pt.x - polyDraft[0].x, pt.y - polyDraft[0].y) < 10 / zoom) {
        commitPoly(polyDraft); // click on the first vertex closes the polygon
        return true;
      }
      setPolyDraft([...(polyDraft ?? []), pt]);
      return true;
    }

    if (markupTool) {
      setPreview({
        id: 'preview',
        type: 'markup',
        pageIndex: sequenceIndex,
        x: pt.x, y: pt.y, width: 0, height: 2,
        style: markupStyleOf(activeTool),
        color: activeTool === 'hltext' ? defaults.highlightColor : defaults.markupColor,
        thickness: 2,
      });
      return true;
    }
    return false;
  };

  /** Move-branch: live draft for shape / cover / markup / callout. */
  const onDraftMove = (pt: Pt, d: DragState) => {
    if (activeTool === 'shape') {
      const draft: AnyAnnotation = {
        id: 'preview',
        type: 'shape',
        pageIndex: sequenceIndex,
        x: d.startX, y: d.startY,
        width: pt.x - d.startX,
        height: pt.y - d.startY,
        shape: defaults.shapeType,
        strokeColor: defaults.shapeStrokeColor,
        strokeWidth: defaults.shapeStrokeWidth,
        fillColor: defaults.shapeFillColor,
        opacity: 1,
        dashed: defaults.shapeDashed,
      };
      if (defaults.shapeType === 'cloud') {
        // revision cloud: the drag bbox IS the base polygon (four corners);
        // the preview renders the full scalloped arc path live
        const bx0 = Math.min(d.startX, pt.x);
        const by0 = Math.min(d.startY, pt.y);
        const bx1 = Math.max(d.startX, pt.x);
        const by1 = Math.max(d.startY, pt.y);
        draft.points = [
          { x: bx0, y: by0 }, { x: bx1, y: by0 }, { x: bx1, y: by1 }, { x: bx0, y: by1 },
        ];
      }
      d.draft = draft;
      setPreview(draft);
    } else if (coverTool) {
      const draft: AnyAnnotation = { id: 'preview', type: 'whiteout', pageIndex: sequenceIndex, x: Math.min(d.startX, pt.x), y: Math.min(d.startY, pt.y), width: Math.abs(pt.x - d.startX), height: Math.abs(pt.y - d.startY), fill: coverDefaultFill, redact: activeTool === 'redact' };
      d.draft = draft;
      setPreview(draft);
    } else if (markupTool) {
      const draft: AnyAnnotation = {
        id: 'preview',
        type: 'markup',
        pageIndex: sequenceIndex,
        x: d.startX, y: d.startY,
        width: pt.x - d.startX, height: pt.y - d.startY,
        style: markupStyleOf(activeTool),
        color: activeTool === 'hltext' ? defaults.highlightColor : defaults.markupColor,
        thickness: 2,
      };
      d.draft = draft;
      setPreview(draft);
    } else if (activeTool === 'callout') {
      // box drag-created; leader (knee + tip) defaults below-left, both
      // draggable afterwards via their own handles
      const draft: AnyAnnotation = {
        id: 'preview',
        type: 'callout',
        pageIndex: sequenceIndex,
        x: d.startX, y: d.startY,
        width: pt.x - d.startX, height: pt.y - d.startY,
        tipX: d.startX - 40, tipY: pt.y + 48,
        kneeX: d.startX - 20, kneeY: pt.y + 24,
        text: '',
        fontSize: defaults.textFontSize,
        textColor: defaults.textColor,
        fillColor: defaults.calloutFillColor,
        strokeColor: defaults.calloutStrokeColor,
        borderWidth: 1.5,
      };
      d.draft = draft;
      setPreview(draft);
    }
  };

  /** Up-branch: min-size guards + shape/cover/markup/callout commits. */
  const commitUp = (p: AnyAnnotation) => {
    if (p.type === 'shape' && (Math.abs(p.width) < MIN_SIZE || Math.abs(p.height) < MIN_SIZE) && p.shape !== 'line' && p.shape !== 'arrow' && p.shape !== 'polyline' && p.shape !== 'polygon') return;
    if (p.type === 'whiteout' && (p.width < MIN_SIZE || p.height < MIN_SIZE)) return;
    if (p.type === 'callout' && (p.width < MIN_SIZE || p.height < MIN_SIZE)) return;
    if (p.type === 'markup' && Math.abs(p.width) < MIN_SIZE) return;
    if (p.type === 'markup') {
      // Review-tab snap: one bar per detected text line the drag crossed
      // (trimmed to the intersection). Fallback = the raw drag bar, so scans
      // and blank areas still get a manual markup.
      const dragRect = {
        x: Math.min(p.x, p.x + p.width),
        y: Math.min(p.y, p.y + p.height),
        width: Math.abs(p.width),
        height: Math.abs(p.height),
      };
      void ensureLines().then((lines) => {
        const hits = collectIntersectedLines(lines, dragRect);
        if (!hits.length) {
          store.addAnnotation({
            type: 'markup', pageIndex: sequenceIndex,
            x: dragRect.x, y: dragRect.y,
            width: dragRect.width, height: Math.max(2, dragRect.height),
            style: p.style, color: p.color, thickness: p.thickness,
          });
          return;
        }
        const bars = hits.map((ln) => snappedBarRect(ln, dragRect));
        const ux = Math.min(...bars.map((b) => b.x));
        const uy = Math.min(...bars.map((b) => b.y));
        const ux2 = Math.max(...bars.map((b) => b.x + b.width));
        const uy2 = Math.max(...bars.map((b) => b.y + b.height));
        store.addAnnotation({
          type: 'markup', pageIndex: sequenceIndex,
          x: ux, y: uy, width: ux2 - ux, height: uy2 - uy,
          style: p.style, color: p.color, thickness: p.thickness,
          lines: bars,
        });
      });
      logAction('add', `markup:${p.style}`);
      return;
    }
    if (p.type === 'callout') {
      // normalize the box; leader defaults below-left — tip & knee are
      // immediately draggable via their round handles
      const bx = Math.min(p.x, p.x + p.width);
      const by = Math.min(p.y, p.y + p.height);
      const bw = Math.abs(p.width);
      const bh = Math.abs(p.height);
      const created = store.addAnnotation({
        type: 'callout', pageIndex: sequenceIndex,
        x: bx, y: by, width: bw, height: bh,
        tipX: bx + bw / 2 - 40, tipY: by + bh + 48,
        kneeX: bx + bw / 2, kneeY: by + bh + 20,
        text: '', fontSize: p.fontSize, textColor: p.textColor,
        fillColor: p.fillColor, strokeColor: p.strokeColor, borderWidth: p.borderWidth,
      });
      setEditingId(created.id);
      store.setTool('select', { selectedAnnotationId: created.id });
      logAction('add', 'callout');
      return;
    }
    if (p.type === 'shape' && p.shape === 'cloud') {
      // revision cloud: normalize the drag rect; the committed base polygon is
      // the four bbox corners (vertices translate on move, rescale on resize
      // through the shared shape pipeline). Arcs derive from these vertices at
      // render/export time — only the bumpDensity knob is stored alongside.
      const bx = Math.min(p.x, p.x + p.width);
      const by = Math.min(p.y, p.y + p.height);
      const bw = Math.abs(p.width);
      const bh = Math.abs(p.height);
      store.addAnnotation({
        type: 'shape', pageIndex: sequenceIndex,
        x: bx, y: by, width: bw, height: bh,
        shape: 'cloud',
        strokeColor: p.strokeColor, strokeWidth: p.strokeWidth,
        fillColor: p.fillColor, opacity: p.opacity, dashed: p.dashed,
        bumpDensity: 1,
        points: [
          { x: bx, y: by }, { x: bx + bw, y: by }, { x: bx + bw, y: by + bh }, { x: bx, y: by + bh },
        ],
      });
      logAction('add', 'shape:cloud');
      return;
    }
    const { id: _drop2, ...rest2 } = p;
    void _drop2;
    const created = store.addAnnotation(rest2);
    if (p.type === 'whiteout') store.selectSilent(created.id); // handles appear immediately — drag body to move, handles to resize
    if (p.type === 'shape') logAction('add', `shape:${p.shape}`);
  };

  return {
    polyDraft,
    polyHover,
    setPolyDraft,
    setPolyHover,
    commitPoly,
    onPointerDown,
    onDraftMove,
    commitUp,
  };
}
