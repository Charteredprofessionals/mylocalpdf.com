'use client';

// PageCanvas — one page of the multi-layer viewport. Spec: docs/ARCHITECTURE.md §1
//   Layer 1: rasterized PDF.js background canvas
//   Layer 2: annotation overlay (HTML/SVG, positioned in display space)
//   Layer 3: selection gizmos (move/resize handles) + creation previews

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { store, useAppSelector } from '@/state/store';
import { renderPageToCanvas, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import { sanitizeLinkUrl } from '@/engine/sanitize';
import { getPageTextLines, hitTestLine, sampleLineColors, type TextLine } from '@/engine/textEdit';
import { logAction } from '@/engine/audit';
import { setCursor } from '@/state/cursorStore';
import { FONT_FAMILY_CSS, type AnyAnnotation, type CropRect, type PageInfo } from '@/state/types';

type ToolType = import('@/state/types').ToolType;

/** Locate-mode cap: pages denser than this render hover-only (perf guard). */
const LOCATE_MAX = 140;

/** Stable empty slice for pages without annotations (referential identity). */
const EMPTY_ANNOTATIONS: AnyAnnotation[] = [];

interface Props {
  page: PageInfo;
  sequenceIndex: number;
  pdfDoc: PdfDocumentProxy;
}

const MIN_SIZE = 4;

function selBbox(a: AnyAnnotation) {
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

// memo: re-renders ONLY when its own props (page/sequenceIndex/pdfDoc) or its
// SELECTED state slices change — not on unrelated store updates (perf: editing
// page 1 must not re-render page 2; keystroke cost is independent of the
// total annotation count). See useAppSelector in src/state/store.ts.
export const PageCanvas = memo(function PageCanvas({ page, sequenceIndex, pdfDoc }: Props) {
  const zoom = useAppSelector((s) => s.zoom);
  const activeTool = useAppSelector((s) => s.activeTool);
  const selectedAnnotationId = useAppSelector((s) => s.selectedAnnotationId);
  const defaults = useAppSelector((s) => s.defaults);
  const propertiesOpen = useAppSelector((s) => s.propertiesOpen);
  const cropMarginsPreview = useAppSelector((s) => s.cropMarginsPreview);
  // Per-page slice: stable array ref unless THIS page's annotations changed.
  const pageAnnotations = useAppSelector(
    (s) => s.annotationsByPage.get(sequenceIndex) ?? EMPTY_ANNOTATIONS,
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(sequenceIndex < 2);
  const [preview, setPreview] = useState<AnyAnnotation | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // edit-existing-text (B4)
  const [hoverLine, setHoverLine] = useState<TextLine | null>(null);
  const [editDraft, setEditDraft] = useState<{ line: TextLine; color: string; background: string } | null>(null);
  // Sejda "locate mode": dashed outlines on every detected line while a text
  // tool is active (capped so pathologically dense pages stay smooth)
  const [locateLines, setLocateLines] = useState<TextLine[]>([]);
  const linesCache = useRef<Map<string, TextLine[]>>(new Map());
  const linesLoading = useRef<Set<string>>(new Set());
  const lastHoverTs = useRef(0);
  const skipCommitRef = useRef(false);
  // crop tool
  const [cropDraft, setCropDraft] = useState<CropRect | null>(null);
  const cropDraftRef = useRef<CropRect | null>(null);
  const [cropConfirm, setCropConfirm] = useState<CropRect | null>(null);
  // pending requestAnimationFrame id for the live freehand preview (pen/highlight)
  const previewRaf = useRef<number | null>(null);
  const drag = useRef<{
    mode: 'create' | 'move' | 'resize';
    startX: number;
    startY: number;
    orig?: AnyAnnotation;
    dir?: 'nw' | 'ne' | 'sw' | 'se';
    points?: Array<{ x: number; y: number }>;
    draft?: AnyAnnotation | null; // mutable commit source (state mirror may be stale)
    moved?: boolean;
  } | null>(null);

  const eff = page.rotation === 90 || page.rotation === 270
    ? { w: page.height, h: page.width }
    : { w: page.width, h: page.height };
  const cssW = Math.round(eff.w * zoom);
  const cssH = Math.round(eff.h * zoom);

  // lazy visibility
  useEffect(() => {
    if (visible || !holderRef.current) return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setVisible(true)),
      { root: null, rootMargin: '700px 0px' },
    );
    io.observe(holderRef.current);
    return () => io.disconnect();
  }, [visible]);

  // Layer 1: PDF render
  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (page.isBlank) {
      canvas.width = cssW;
      canvas.height = cssH;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cssW, cssH);
      }
      return;
    }
    renderPageToCanvas(pdfDoc, {
      canvas,
      pageIndex: page.originalIndex,
      zoom,
      rotation: page.rotation,
    }).catch(() => undefined);
  }, [visible, pdfDoc, page.originalIndex, page.isBlank, page.rotation, zoom, cssW, cssH]);

  const toDisplay = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const rect = overlayRef.current!.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) / zoom,
        y: (e.clientY - rect.top) / zoom,
      };
    },
    [zoom],
  );

  const creating = ['text', 'shape', 'draw', 'highlight', 'underline', 'strikethrough', 'whiteout', 'redact', 'link', 'formfield', 'sticky'].includes(activeTool);

  // Redact & Whiteout share the whiteout annotation (a fill-colored opaque
  // cover) — the tool only decides the DEFAULT color. Boxes stay directly
  // editable (drag = move, handles = resize) even while the cover tool is
  // active, so users never have to bounce to Select to fix a placement.
  const coverTool = activeTool === 'whiteout' || activeTool === 'redact';
  const coverDefaultFill = activeTool === 'redact' ? defaults.redactColor : defaults.whiteoutColor;

  // ---------- edit-existing-text helpers (B4) ----------

  const ensureLines = useCallback(async (): Promise<TextLine[]> => {
    if (page.isBlank) return [];
    const key = `${page.originalIndex}:${page.rotation}`;
    const cached = linesCache.current.get(key);
    if (cached) return cached;
    if (linesLoading.current.has(key)) return [];
    linesLoading.current.add(key);
    try {
      const lines = await getPageTextLines(pdfDoc, page.originalIndex, page.rotation);
      linesCache.current.set(key, lines);
      return lines;
    } catch {
      return [];
    } finally {
      linesLoading.current.delete(key);
    }
  }, [pdfDoc, page.originalIndex, page.rotation, page.isBlank]);

  // Sejda locate mode: pre-detect lines as soon as a text tool activates so
  // (a) the dashed outlines render before the first click and (b) the hit
  // test on click is served from a warm cache.
  useEffect(() => {
    if (activeTool !== 'edittext' && activeTool !== 'text') return;
    let cancelled = false;
    void ensureLines().then((lines) => {
      if (!cancelled) setLocateLines(lines.slice(0, LOCATE_MAX));
    });
    return () => {
      cancelled = true;
    };
  }, [activeTool, ensureLines]);

  const commitTextEdit = (raw: string) => {
    const draft = editDraft;
    setEditDraft(null);
    setHoverLine(null);
    if (!draft || skipCommitRef.current) return;
    const newText = raw.replace(/\n+$/, '');
    const line = draft.line;
    if (newText === line.text) return; // unchanged — no-op
    const pad = 1.5;
    const cover = {
      type: 'whiteout' as const,
      pageIndex: sequenceIndex,
      x: line.rect.x - pad,
      y: line.rect.y - pad,
      width: line.rect.width + pad * 2,
      height: line.rect.height + pad * 2,
      fill: draft.background,
    };
    if (!newText.trim()) {
      store.addAnnotation(cover); // erase original text
      store.setTool('select');
      logAction('erase-text', `page ${sequenceIndex + 1}`);
      return;
    }
    const w = Math.max(
      30,
      Math.min(
        eff.w - line.rect.x - 4,
        Math.max(line.rect.width + line.fontSize * 2, newText.length * line.fontSize * 0.55),
      ),
    );
    store.addAnnotations([
      cover,
      {
        type: 'text',
        pageIndex: sequenceIndex,
        x: line.rect.x + 1,
        y: line.baselineY - line.fontSize * 0.85,
        width: w,
        height: line.fontSize * 1.6,
        text: newText,
        fontSize: Math.round(line.fontSize * 10) / 10,
        fontFamily: line.fontFamily,
        color: draft.color,
        bold: line.bold,
        italic: line.italic,
        align: 'left',
      },
    ]);
    store.setTool('select');
    logAction('edit-text', `page ${sequenceIndex + 1}`);
  };

  // Sejda guard: below ~5 css px the replacement text cannot visually match
  // the original glyphs — ask the user to zoom first.
  const openLineEditorFromHit = (hit: TextLine) => {
    if (hit.fontSize * zoom < 5) {
      store.toast('Text is too small to edit. Please zoom in and try again');
      return;
    }
    const colors = sampleLineColors(canvasRef.current, hit.rect, zoom)
      ?? { text: '#111111', background: '#ffffff' };
    skipCommitRef.current = false;
    setEditDraft({ line: hit, color: colors.text, background: colors.background });
  };

  // "add new text" half of the dual-mode Text tool (empty-space click)
  const createTextAt = (pt: { x: number; y: number }) => {
    const ann = store.addAnnotation({
      type: 'text',
      pageIndex: sequenceIndex,
      x: pt.x,
      y: pt.y,
      width: Math.max(60, Math.min(220, eff.w - pt.x - 8)),
      height: defaults.textFontSize * 1.6,
      text: '',
      fontSize: defaults.textFontSize,
      fontFamily: defaults.textFontFamily,
      color: defaults.textColor,
      bold: defaults.textBold,
      italic: defaults.textItalic,
      align: defaults.textAlign,
    });
    setEditingId(ann.id);
    store.setTool('select', { selectedAnnotationId: ann.id });
  };

  // Escape cancels active text edit / crop confirmation
  useEffect(() => {
    if (!cropConfirm && !editDraft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editDraft) {
        skipCommitRef.current = true;
        setEditDraft(null);
      }
      setCropConfirm(null);
      setCropDraft(null);
      cropDraftRef.current = null;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cropConfirm, editDraft]);

  // clear tool-local state when leaving edittext/crop.
  // Reset-during-render pattern (react.dev/learn/you-might-not-need-an-effect):
  // the previous effect called setState synchronously in an effect body, which
  // the react-hooks v6 lint (set-state-in-effect) rightly flags as cascading.
  const [prevTool, setPrevTool] = useState(activeTool);
  if (prevTool !== activeTool) {
    setPrevTool(activeTool);
    if (activeTool !== 'edittext' && activeTool !== 'text') {
      setHoverLine(null);
      setEditDraft(null);
      setLocateLines([]);
    }
    if (activeTool !== 'crop') {
      setCropDraft(null);
      setCropConfirm(null);
    }
  }
  // mirror ref stays in sync outside of render (react-hooks/refs)
  useEffect(() => {
    if (activeTool !== 'crop') cropDraftRef.current = null;
  }, [activeTool]);

  // cancel a pending freehand preview frame if the page unmounts mid-stroke
  useEffect(() => () => {
    if (previewRaf.current !== null) cancelAnimationFrame(previewRaf.current);
  }, []);

  // ---------- creation interactions ----------

  const onOverlayPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const pt = toDisplay(e);
    if (activeTool === 'select') {
      store.select(null);
      return;
    }
    if (cropConfirm) {
      // any click outside the confirm bar dismisses the pending crop
      setCropConfirm(null);
      return;
    }
    e.preventDefault();
    try {
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      // synthetic pointers (tests/automation) have no active pointer id
    }

    if (activeTool === 'edittext' || activeTool === 'text') {
      // Sejda dual-mode Text tool: click existing text to edit it in place,
      // click empty space to add a new text box (Edit Text itself only edits
      // — an empty click there explains why nothing opened).
      void ensureLines().then((lines) => {
        const hit = hitTestLine(lines, pt.x, pt.y);
        if (hit) {
          openLineEditorFromHit(hit);
          return;
        }
        if (activeTool === 'edittext') {
          store.toast('No editable text here — scanned pages need OCR first (Protect → Advanced OCR)');
          return;
        }
        createTextAt(pt);
      });
      drag.current = null;
      return;
    }
    if (activeTool === 'crop') {
      const rect: CropRect = { x: pt.x, y: pt.y, width: 0, height: 0 };
      cropDraftRef.current = rect;
      setCropDraft(rect);
      drag.current = { startX: pt.x, startY: pt.y, mode: 'create', moved: false };
      return;
    }

    const d: NonNullable<typeof drag.current> = { startX: pt.x, startY: pt.y, mode: 'create', moved: false };
    drag.current = d;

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
        strokeWidth: isHl ? 14 : defaults.drawingStrokeWidth,
        points: [pt],
      };
      setPreview(d.draft);
    }
    // shape/whiteout preview created on first move; link/formfield/sticky on down
    if (activeTool === 'link') {
      const ann = store.addAnnotation({
        type: 'link',
        pageIndex: sequenceIndex,
        x: pt.x,
        y: pt.y,
        width: 140,
        height: 24,
        url: 'https://',
      });
      store.setTool('select');
      store.openModal('link', ann.id);
      drag.current = null;
      return;
    }
    if (activeTool === 'formfield') {
      const n = store.getSnapshot().annotations.filter((a) => a.type === 'formfield').length + 1;
      const isCheck = defaults.formFieldType === 'checkbox';
      store.addAnnotation({
        type: 'formfield',
        pageIndex: sequenceIndex,
        x: pt.x,
        y: pt.y,
        width: isCheck ? 18 : 150,
        height: isCheck ? 18 : 24,
        fieldType: defaults.formFieldType,
        name: `field_${n}`,
        value: defaults.formFieldType === 'checkbox' ? false : '',
        options: defaults.formFieldType === 'dropdown' ? ['Option 1', 'Option 2'] : undefined,
        fontSize: 12,
        color: '#111111',
      });
      store.setTool('select');
      drag.current = null;
      return;
    }
    if (activeTool === 'sticky') {
      const ann = store.addAnnotation({
        type: 'sticky',
        pageIndex: sequenceIndex,
        x: pt.x,
        y: pt.y,
        width: 150,
        height: 100,
        text: '',
        color: '#fde68a',
      });
      setEditingId(ann.id);
      store.setTool('select', { selectedAnnotationId: ann.id });
      drag.current = null;
      return;
    }
    if (activeTool === 'underline' || activeTool === 'strikethrough') {
      setPreview({
        id: 'preview',
        type: 'markup',
        pageIndex: sequenceIndex,
        x: pt.x, y: pt.y, width: 0, height: 2,
        style: activeTool,
        color: defaults.markupColor,
        thickness: 2,
      });
    }
  };

  const onOverlayPointerMove = (e: React.PointerEvent) => {
    const pt = toDisplay(e);
    setCursor({ x: pt.x, y: pt.y, active: true });
    const d = drag.current;

    if ((activeTool === 'edittext' || activeTool === 'text') && !editDraft && !d) {
      const now = performance.now();
      if (now - lastHoverTs.current > 80) {
        lastHoverTs.current = now;
        void ensureLines().then((lines) => setHoverLine(hitTestLine(lines, pt.x, pt.y)));
      }
      return;
    }
    if (!d) return;
    if (d.mode !== 'create') return;
    d.moved = true;

    if (activeTool === 'crop') {
      const rect: CropRect = {
        x: Math.min(d.startX, pt.x),
        y: Math.min(d.startY, pt.y),
        width: Math.abs(pt.x - d.startX),
        height: Math.abs(pt.y - d.startY),
      };
      cropDraftRef.current = rect;
      setCropDraft(rect);
      return;
    }

    if (d.points && d.draft?.type === 'draw') {
      // freehand (pen / highlight): coalesce the raw pointer samples this frame
      // (high-frequency pens & mice emit several events per displayed frame)
      // and push React updates through requestAnimationFrame — ink tracks the
      // tip 1:1 without a re-render storm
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
          const dd = drag.current;
          if (dd?.points && dd.draft?.type === 'draw') {
            dd.draft = { ...dd.draft, points: [...dd.points] };
            setPreview(dd.draft);
          }
        });
      }
      return;
    }

    const x = Math.min(d.startX, pt.x);
    const y = Math.min(d.startY, pt.y);
    const w = Math.abs(pt.x - d.startX);
    const h = Math.abs(pt.y - d.startY);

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
      };
      d.draft = draft;
      setPreview(draft);
    } else if (coverTool) {
      const draft: AnyAnnotation = { id: 'preview', type: 'whiteout', pageIndex: sequenceIndex, x, y, width: w, height: h, fill: coverDefaultFill, redact: activeTool === 'redact' };
      d.draft = draft;
      setPreview(draft);
    } else if (activeTool === 'underline' || activeTool === 'strikethrough') {
      const draft: AnyAnnotation = {
        id: 'preview',
        type: 'markup',
        pageIndex: sequenceIndex,
        x: d.startX, y: d.startY,
        width: pt.x - d.startX, height: 2,
        style: activeTool,
        color: defaults.markupColor,
        thickness: 2,
      };
      d.draft = draft;
      setPreview(draft);
    }
  };

  const onOverlayPointerUp = (e?: React.PointerEvent) => {
    if (previewRaf.current !== null) {
      cancelAnimationFrame(previewRaf.current);
      previewRaf.current = null;
    }
    const d = drag.current;
    drag.current = null;
    setPreview(null);
    if (activeTool === 'crop') {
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
      return;
    }
    if (!d || d.mode !== 'create' || !d.draft) return;
    if (d.points && d.draft.type === 'draw') {
      // final freehand flush — incorporate the release position (fast strokes
      // can outrun move events by a frame) so committed ink matches what was drawn
      if (e) {
        const last = toDisplay(e);
        const prev = d.points[d.points.length - 1];
        if (Math.abs(prev.x - last.x) > 0.05 || Math.abs(prev.y - last.y) > 0.05) d.points.push(last);
      }
      d.draft = { ...d.draft, points: [...d.points] };
    }
    const p = d.draft;
    if (p.type === 'shape' && (Math.abs(p.width) < MIN_SIZE || Math.abs(p.height) < MIN_SIZE) && p.shape !== 'line' && p.shape !== 'arrow') return;
    if (p.type === 'whiteout' && (p.width < MIN_SIZE || p.height < MIN_SIZE)) return;
    if (p.type === 'markup' && Math.abs(p.width) < MIN_SIZE) return;
    if (p.type === 'draw') {
      if (p.points!.length < 2) return;
      const { id: _drop, ...rest } = p;
      void _drop;
      store.addAnnotation(rest);
      return;
    }
    const { id: _drop2, ...rest2 } = p;
    void _drop2;
    const created = store.addAnnotation(rest2);
    if (p.type === 'whiteout') store.selectSilent(created.id); // handles appear immediately — drag body to move, handles to resize
    if (p.type === 'shape') logAction('add', `shape:${p.shape}`);
  };

  // ---------- move / resize ----------

  const beginMove = (e: React.PointerEvent, ann: AnyAnnotation) => {
    if (e.button !== 0) return;
    // Select moves anything; the cover tools move their own boxes in place
    // (Sejda-style direct manipulation — no tool round-trip needed).
    const coverAdjust = coverTool && ann.type === 'whiteout';
    if (activeTool !== 'select' && !coverAdjust) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select, [data-no-drag]')) return;
    e.stopPropagation();
    if (coverAdjust) store.selectSilent(ann.id);
    else store.select(ann.id);
    const pt = toDisplay(e);
    drag.current = { mode: 'move', startX: pt.x, startY: pt.y, orig: { ...ann } };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // synthetic pointers
    }
  };

  const beginResize = (e: React.PointerEvent, ann: AnyAnnotation, dir: 'nw' | 'ne' | 'sw' | 'se') => {
    e.stopPropagation();
    const pt = toDisplay(e);
    drag.current = { mode: 'resize', startX: pt.x, startY: pt.y, orig: { ...ann }, dir };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // synthetic pointers
    }
  };

  const onMovePointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !d.orig) return;
    const pt = toDisplay(e);
    if (d.mode === 'move') {
      const dx = pt.x - d.startX;
      const dy = pt.y - d.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      store.updateAnnotationLive(d.orig.id, {
        x: d.orig.x + dx,
        y: d.orig.y + dy,
        ...(d.orig.type === 'draw'
          ? {
              points: d.orig.points.map((q) => ({
                x: q.x + dx,
                y: q.y + dy,
              })),
            }
          : {}),
      } as Partial<AnyAnnotation>);
    } else if (d.mode === 'resize') {
      const dx = pt.x - d.startX;
      const dy = pt.y - d.startY;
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
      store.updateAnnotationLive(o.id, { x, y, width, height } as Partial<AnyAnnotation>);
    }
  };

  const endMove = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.moved) store.commitAnnotationHistory();
  };

  // ---------- annotation element ----------

  const renderAnnotation = (ann: AnyAnnotation, idx: number) => {
    const selected = ann.id === selectedAnnotationId;
    const coverAdjust = coverTool && ann.type === 'whiteout';
    const interactive = activeTool === 'select' || coverAdjust;
    const bbox = selBbox(ann);
    const common: React.CSSProperties = {
      left: bbox.x * zoom,
      top: bbox.y * zoom,
      width: Math.max(1, bbox.w * zoom),
      height: Math.max(1, bbox.h * zoom),
      zIndex: idx + 1,
    };

    let inner: React.ReactNode = null;

    if (ann.type === 'text') {
      const isEditing = editingId === ann.id;
      inner = (
        <div
          className={`ann-text ${isEditing ? 'editing' : ''}`}
          style={{
            fontFamily: FONT_FAMILY_CSS[ann.fontFamily],
            fontSize: ann.fontSize * zoom,
            color: ann.color,
            fontWeight: ann.bold ? 700 : 400,
            fontStyle: ann.italic ? 'italic' : 'normal',
            textAlign: ann.align,
            minHeight: ann.fontSize * 1.35 * zoom,
            lineHeight: 1.25,
            transform: 'translateY(-15%)',
          }}
          contentEditable={isEditing}
          suppressContentEditableWarning
          ref={(el) => {
            if (el && isEditing && !el.dataset.focused) {
              el.dataset.focused = '1';
              el.focus();
              placeCaretEnd(el);
            }
            if (el && !isEditing) delete el.dataset.focused;
          }}
          onInput={(e) =>
            store.updateAnnotationLive(ann.id, {
              text: (e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, ''),
            } as Partial<AnyAnnotation>)
          }
          onBlur={(e) => {
            const text = (e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, '');
            setEditingId(null);
            if (!text.trim()) store.deleteAnnotation(ann.id);
            else store.commitAnnotationHistory();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.currentTarget as HTMLDivElement).blur();
            e.stopPropagation();
          }}
        >
          {ann.text}
        </div>
      );
    } else if (ann.type === 'shape') {
      const W = bbox.w * zoom;
      const H = bbox.h * zoom;
      const sw = ann.strokeWidth * zoom;
      const stroke = ann.strokeColor;
      const flipX = ann.width < 0;
      const flipY = ann.height < 0;
      inner = (
        <svg className="ann-shape-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {ann.shape === 'rectangle' && (
            <rect
              x={sw / 2} y={sw / 2}
              width={Math.max(0, W - sw)} height={Math.max(0, H - sw)}
              fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
              fillOpacity={ann.opacity}
              stroke={sw > 0 ? stroke : 'none'}
              strokeWidth={sw}
              rx={2}
            />
          )}
          {ann.shape === 'ellipse' && (
            <ellipse
              cx={W / 2} cy={H / 2}
              rx={Math.max(1, W / 2 - sw / 2)} ry={Math.max(1, H / 2 - sw / 2)}
              fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
              fillOpacity={ann.opacity}
              stroke={sw > 0 ? stroke : 'none'}
              strokeWidth={sw}
            />
          )}
          {(ann.shape === 'line' || ann.shape === 'arrow') && (() => {
            const x1 = flipX ? W : 0;
            const y1 = flipY ? H : 0;
            const x2 = flipX ? 0 : W;
            const y2 = flipY ? 0 : H;
            return (
              <>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
                {ann.shape === 'arrow' && (() => {
                  const ang = Math.atan2(y2 - y1, x2 - x1);
                  const head = Math.max(10, sw * 4);
                  const s = Math.PI / 7;
                  return (
                    <>
                      <line x1={x2} y1={y2} x2={x2 + head * Math.cos(ang + Math.PI - s)} y2={y2 + head * Math.sin(ang + Math.PI - s)} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
                      <line x1={x2} y1={y2} x2={x2 + head * Math.cos(ang + Math.PI + s)} y2={y2 + head * Math.sin(ang + Math.PI + s)} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
                    </>
                  );
                })()}
              </>
            );
          })()}
        </svg>
      );
    } else if (ann.type === 'draw') {
      const xs = ann.points.map((p) => p.x);
      const ys = ann.points.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      const isHl = ann.tool === 'highlight';
      const pad = (ann.strokeWidth * zoom) / 2 + 2;
      const w = (maxX - minX) * zoom + pad * 2;
      const h = (maxY - minY) * zoom + pad * 2;
      Object.assign(common, {
        left: (minX - pad / zoom) * zoom,
        top: (minY - pad / zoom) * zoom,
        width: w,
        height: h,
        pointerEvents: 'none' as const,
      });
      inner = (
        <svg
          className="ann-shape-svg"
          viewBox={`0 0 ${w} ${h}`}
          style={{ width: w, height: h, mixBlendMode: isHl ? 'multiply' : undefined }}
        >
          <polyline
            points={ann.points.map((p) => `${(p.x - minX) * zoom + pad},${(p.y - minY) * zoom + pad}`).join(' ')}
            fill="none"
            stroke={ann.color}
            strokeWidth={ann.strokeWidth * zoom}
            strokeOpacity={isHl ? 0.4 : 1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    } else if (ann.type === 'markup') {
      const y = ann.style === 'underline' ? bbox.h - ann.thickness / 2 : bbox.h / 2;
      inner = (
        <svg className="ann-shape-svg" viewBox={`0 0 ${common.width} ${common.height}`} preserveAspectRatio="none" style={{ mixBlendMode: 'multiply' }}>
          <line x1={0} y1={y * zoom} x2={common.width} y2={y * zoom} stroke={ann.color} strokeWidth={Math.max(1.5, ann.thickness * zoom)} strokeLinecap="round" />
        </svg>
      );
    } else if (ann.type === 'whiteout') {
      inner = <div className="ann-whiteout" style={{ background: ann.fill || '#ffffff' }} />;
    } else if (ann.type === 'image' || ann.type === 'signature') {
      inner = <img className="ann-img" src={ann.dataUrl} alt={ann.type === 'signature' ? 'Signature' : 'Image'} draggable={false} />;
    } else if (ann.type === 'link') {
      inner = (
        <div
          className="ann-link"
          onDoubleClick={() => {
            const u = sanitizeLinkUrl(ann.url);
            if (u) window.open(u, '_blank', 'noopener');
          }}
          title={`${ann.url} — double-click to open`}
        >
          <Link2 size={13} />
        </div>
      );
    } else if (ann.type === 'formfield') {
      if (ann.fieldType === 'checkbox') {
        inner = (
          <input
            type="checkbox"
            className="ann-formfield"
            checked={ann.value === true}
            onChange={(e) => store.updateAnnotation(ann.id, { value: e.target.checked } as Partial<AnyAnnotation>)}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={ann.name}
          />
        );
      } else if (ann.fieldType === 'dropdown') {
        inner = (
          <select
            className="ann-formfield"
            value={String(ann.value ?? '')}
            onChange={(e) => store.updateAnnotation(ann.id, { value: e.target.value } as Partial<AnyAnnotation>)}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={ann.name}
          >
            {(ann.options ?? []).map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        );
      } else {
        inner = (
          <input
            type="text"
            className="ann-formfield"
            value={String(ann.value ?? '')}
            placeholder={selected ? 'Field value…' : ann.name}
            onChange={(e) => store.updateAnnotationLive(ann.id, { value: e.target.value } as Partial<AnyAnnotation>)}
            onBlur={() => store.commitAnnotationHistory()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={ann.name}
          />
        );
      }
    } else if (ann.type === 'sticky') {
      inner =
        editingId === ann.id ? (
          <textarea
            className="pe-scroll"
            defaultValue={ann.text}
            autoFocus
            onBlur={(e) => {
              const text = e.currentTarget.value;
              setEditingId(null);
              store.updateAnnotation(ann.id, { text } as Partial<AnyAnnotation>);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();
              e.stopPropagation();
            }}
          />
        ) : (
          <div style={{ whiteSpace: 'pre-wrap', color: '#43330a', fontFamily: 'inherit' }}>
            {ann.text || <span style={{ opacity: 0.5 }}>Click to add note…</span>}
          </div>
        );
    }

    return (
      <div
        key={ann.id}
        className={`ann ${interactive ? 'selectable' : ''} ${selected ? 'selected' : ''}`}
        style={common}
        onPointerDown={(e) => beginMove(e, ann)}
        onPointerMove={onMovePointerMove}
        onPointerUp={endMove}
        onDoubleClick={() => {
          if (ann.type === 'text') setEditingId(ann.id);
          if (ann.type === 'sticky') setEditingId(ann.id);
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
            {(['nw', 'ne', 'sw', 'se'] as const).map((dir) => (
              <div
                key={dir}
                className={`handle ${dir}`}
                onPointerDown={(e) => beginResize(e, ann, dir)}
                onPointerMove={onMovePointerMove}
                onPointerUp={endMove}
              />
            ))}
          </>
        )}
      </div>
    );
  };
  void propertiesOpen;
  const creatingTool = creating && activeTool !== 'select';
  const overlayInteractive = creatingTool || activeTool === 'select' || activeTool === 'edittext' || activeTool === 'crop';

  // crop rect shown: draft during drag > pending confirm > committed page crop;
  // the margins-crop panel streams a visual-only preview for its current page
  const marginShown =
    cropMarginsPreview && cropMarginsPreview.pageIndex === sequenceIndex ? cropMarginsPreview.rect : null;
  const cropShown = cropDraft ?? marginShown ?? cropConfirm ?? page.crop ?? null;

  return (
    <div className="page-wrap" ref={holderRef} data-page={sequenceIndex}>
      <canvas ref={canvasRef} style={{ width: cssW, height: cssH }} />
      {cropShown && (() => {
        const rx = Math.max(0, cropShown.x) * zoom;
        const ry = Math.max(0, cropShown.y) * zoom;
        const rw = Math.min(cssW - rx, cropShown.width * zoom);
        const rh = Math.min(cssH - ry, cropShown.height * zoom);
        const dim = { position: 'absolute' as const, background: 'rgba(15,18,25,0.45)', pointerEvents: 'none' as const };
        return (
          <>
            <div style={{ ...dim, left: 0, top: 0, width: '100%', height: Math.max(0, ry) }} />
            <div style={{ ...dim, left: 0, top: ry + rh, width: '100%', height: Math.max(0, cssH - ry - rh) }} />
            <div style={{ ...dim, left: 0, top: ry, width: Math.max(0, rx), height: rh }} />
            <div style={{ ...dim, left: rx + rw, top: ry, width: Math.max(0, cssW - rx - rw), height: rh }} />
            <div
              style={{
                position: 'absolute', left: rx, top: ry, width: rw, height: rh,
                border: '1.5px dashed var(--accent, #4c8dff)', pointerEvents: 'none', zIndex: 60,
              }}
            />
          </>
        );
      })()}
      <div
        ref={overlayRef}
        className={`annotation-layer ${overlayInteractive ? 'creating' : ''} ${creatingTool ? 'tool-active' : ''}`}
        style={{ width: cssW, height: cssH, pointerEvents: overlayInteractive ? 'auto' : 'none' }}
        onPointerDown={onOverlayPointerDown}
        onPointerMove={onOverlayPointerMove}
        onPointerUp={onOverlayPointerUp}
        onPointerLeave={() => {
          setCursor({ x: 0, y: 0, active: false });
          setHoverLine(null);
        }}
      >
        {pageAnnotations.map(renderAnnotation)}
        {(activeTool === 'edittext' || activeTool === 'text') && !editDraft && (
          <>
            {locateLines.map((ln, i) => (
              <div
                key={`locate-${i}`}
                className="edittext-locate"
                style={{
                  left: ln.rect.x * zoom,
                  top: ln.rect.y * zoom,
                  width: ln.rect.width * zoom,
                  height: ln.rect.height * zoom,
                }}
              />
            ))}
            {hoverLine && (
              <div
                className="edittext-hover"
                style={{
                  left: hoverLine.rect.x * zoom,
                  top: hoverLine.rect.y * zoom,
                  width: hoverLine.rect.width * zoom,
                  height: hoverLine.rect.height * zoom,
                }}
              />
            )}
          </>
        )}
        {editDraft && (
          <div
            className="edittext-editor"
            contentEditable
            suppressContentEditableWarning
            style={{
              left: editDraft.line.rect.x * zoom,
              top: editDraft.line.rect.y * zoom,
              minWidth: Math.max(30, editDraft.line.rect.width * zoom + 24),
              fontSize: editDraft.line.fontSize * zoom,
              lineHeight: `${editDraft.line.fontSize * zoom}px`,
              fontFamily: FONT_FAMILY_CSS[editDraft.line.fontFamily],
              fontWeight: editDraft.line.bold ? 700 : 400,
              fontStyle: editDraft.line.italic ? 'italic' : 'normal',
              color: editDraft.color,
              background: editDraft.background,
            }}
            ref={(el) => {
              if (el && !el.dataset.init) {
                el.dataset.init = '1';
                el.innerText = editDraft.line.text;
                el.focus();
                placeCaretEnd(el);
              }
            }}
            onBlur={(e) => commitTextEdit((e.currentTarget as HTMLDivElement).innerText)}
            onInput={() => {
              if (skipCommitRef.current) skipCommitRef.current = false;
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                (e.currentTarget as HTMLDivElement).blur();
              }
              if (e.key === 'Escape') {
                skipCommitRef.current = true;
                (e.currentTarget as HTMLDivElement).blur();
              }
            }}
          />
        )}
        {preview?.type === 'draw' && (() => {
          // live freehand ink — same geometry math as the committed draw
          // annotation (renderAnnotation) so the stroke never jumps on commit
          let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
          for (const q of preview.points) {
            if (q.x < minX) minX = q.x;
            if (q.x > maxX) maxX = q.x;
            if (q.y < minY) minY = q.y;
            if (q.y > maxY) maxY = q.y;
          }
          const isHl = preview.tool === 'highlight';
          const pad = (preview.strokeWidth * zoom) / 2 + 2;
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
                {preview.points.length === 1 ? (
                  <circle
                    cx={pad}
                    cy={pad}
                    r={(preview.strokeWidth * zoom) / 2}
                    fill={preview.color}
                    fillOpacity={isHl ? 0.4 : 1}
                  />
                ) : (
                  <polyline
                    points={preview.points.map((q) => `${(q.x - minX) * zoom + pad},${(q.y - minY) * zoom + pad}`).join(' ')}
                    fill="none"
                    stroke={preview.color}
                    strokeWidth={preview.strokeWidth * zoom}
                    strokeOpacity={isHl ? 0.4 : 1}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </svg>
            </div>
          );
        })()}
        {preview && preview.type !== 'draw' && (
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
              <div style={{ width: '100%', height: 2, background: defaults.markupColor, marginTop: 0 }} />
            )}
          </div>
        )}
      </div>
      {cropConfirm && (
        <div className="crop-confirm" data-no-drag>
          <span className="crop-confirm-label">
            Crop {Math.round(cropConfirm.width)} × {Math.round(cropConfirm.height)} pt
          </span>
          <button
            className="btn small primary"
            onClick={() => {
              store.setPageCrop(sequenceIndex, cropConfirm);
              setCropConfirm(null);
              store.setTool('select');
              logAction('crop', `page ${sequenceIndex + 1}`);
            }}
          >
            This page
          </button>
          <button
            className="btn small"
            onClick={() => {
              store.setAllPagesCrop(cropConfirm);
              setCropConfirm(null);
              store.setTool('select');
              logAction('crop-all', `${store.getSnapshot().pages.length} pages`);
            }}
          >
            All pages
          </button>
          <button className="btn small ghost" onClick={() => setCropConfirm(null)}>Cancel</button>
        </div>
      )}
    </div>
  );
});

function placeCaretEnd(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}
