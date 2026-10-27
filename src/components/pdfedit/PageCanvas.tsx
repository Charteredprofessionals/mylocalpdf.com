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
import { collectIntersectedLines, getPageTextLines, hitTestLine, sampleLineColors, snappedBarRect, type TextLine } from '@/engine/textEdit';
import { logAction } from '@/engine/audit';
import { setCursor } from '@/state/cursorStore';
import { stylizeInk } from '@/engine/ink';
import { FONT_FAMILY_CSS, STAMP_PRESET_MAP, type AnyAnnotation, type CropRect, type PageInfo } from '@/state/types';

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
    mode: 'create' | 'move' | 'resize' | 'erase' | 'point';
    point?: 'tip' | 'knee'; // callout leader handle being dragged
    startX: number;
    startY: number;
    orig?: AnyAnnotation;
    dir?: 'nw' | 'ne' | 'sw' | 'se';
    points?: Array<{ x: number; y: number }>;
    draft?: AnyAnnotation | null; // mutable commit source (state mirror may be stale)
    moved?: boolean;
    erasePath?: Array<{ x: number; y: number }>; // eraser gesture trail (display pt)
    erasedAny?: boolean;
  } | null>(null);

  // eraser hover ring position (display pt) — visual only
  const [eraserRing, setEraserRing] = useState<{ x: number; y: number } | null>(null);

  // polyline/polygon click-to-place draft (display-space vertices) + hover tip
  const [polyDraft, setPolyDraft] = useState<Array<{ x: number; y: number }> | null>(null);
  const [polyHover, setPolyHover] = useState<{ x: number; y: number } | null>(null);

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

  const creating = ['text', 'shape', 'draw', 'highlight', 'underline', 'strikethrough', 'hltext', 'squiggle', 'callout', 'stamp', 'whiteout', 'redact', 'link', 'formfield', 'sticky'].includes(activeTool);

  // Review-tab markup tools — all four snap their bars onto detected text
  // lines (Drawboard parity); scans/blank areas fall back to the raw drag bar.
  const markupTool = activeTool === 'underline' || activeTool === 'strikethrough' || activeTool === 'hltext' || activeTool === 'squiggle';
  const markupStyleOf = (t: ToolType): 'underline' | 'strikethrough' | 'squiggle' | 'highlight' =>
    t === 'hltext' ? 'highlight' : (t as 'underline' | 'strikethrough' | 'squiggle');
  // polyline/polygon place vertices on click instead of drag
  const polyTool = activeTool === 'shape' && (defaults.shapeType === 'polyline' || defaults.shapeType === 'polygon');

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
    if (!(activeTool === 'shape' && (defaults.shapeType === 'polyline' || defaults.shapeType === 'polygon'))) {
      setPolyDraft(null);
      setPolyHover(null);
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

  const beginPointDrag = (e: React.PointerEvent, ann: AnyAnnotation, point: 'tip' | 'knee') => {
    if (e.button !== 0 || ann.type !== 'callout') return;
    e.stopPropagation();
    const pt = toDisplay(e);
    drag.current = { mode: 'point', point, startX: pt.x, startY: pt.y, orig: { ...ann } };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // synthetic pointers
    }
  };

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

    if (activeTool === 'eraser') {
      drag.current = { mode: 'erase', startX: pt.x, startY: pt.y, erasePath: [pt], erasedAny: false };
      return;
    }

    if (polyTool) {
      // click-to-place vertices — drag creation does not apply
      drag.current = null;
      if (polyDraft && defaults.shapeType === 'polygon' && polyDraft.length >= 3 &&
          Math.hypot(pt.x - polyDraft[0].x, pt.y - polyDraft[0].y) < 10 / zoom) {
        commitPoly(polyDraft); // click on the first vertex closes the polygon
        return;
      }
      setPolyDraft([...(polyDraft ?? []), pt]);
      return;
    }

    if (activeTool === 'stamp') {
      // Drawboard dynamic stamp — one click places the badge; the date is
      // frozen at insert so exports are deterministic
      const preset = STAMP_PRESET_MAP[defaults.stampPreset];
      const ann = store.addAnnotation({
        type: 'stamp',
        pageIndex: sequenceIndex,
        x: pt.x, y: pt.y,
        width: 150, height: defaults.stampIncludeDate ? 46 : 30,
        preset: defaults.stampPreset,
        color: preset.color,
        bg: '#ffffff',
        fontSize: 14,
        includeDate: defaults.stampIncludeDate,
        dateText: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      });
      store.selectSilent(ann.id);
      logAction('add', `stamp:${defaults.stampPreset}`);
      drag.current = null;
      return;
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
    }
  };

  const onOverlayPointerMove = (e: React.PointerEvent) => {
    const pt = toDisplay(e);
    setCursor({ x: pt.x, y: pt.y, active: true });
    if (activeTool === 'eraser') setEraserRing({ x: pt.x, y: pt.y });
    if (polyTool) {
      // live rubber-band from the last placed vertex to the pointer
      setPolyHover(pt);
      return;
    }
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
    if (d.mode === 'erase') {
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
      return;
    }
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
        dashed: defaults.shapeDashed,
      };
      d.draft = draft;
      setPreview(draft);
    } else if (coverTool) {
      const draft: AnyAnnotation = { id: 'preview', type: 'whiteout', pageIndex: sequenceIndex, x, y, width: w, height: h, fill: coverDefaultFill, redact: activeTool === 'redact' };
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
    if (!d || d.mode !== 'create' || !d.draft) {
      if (d?.mode === 'erase') {
        // eraser gesture finished — one history entry for the whole drag
        if (d.erasedAny) {
          store.commitAnnotationHistory();
          logAction('erase-ink');
        }
        drag.current = null;
      }
      return;
    }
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
    if (p.type === 'shape' && (Math.abs(p.width) < MIN_SIZE || Math.abs(p.height) < MIN_SIZE) && p.shape !== 'line' && p.shape !== 'arrow' && p.shape !== 'polyline' && p.shape !== 'polygon') return;
    if (p.type === 'whiteout' && (p.width < MIN_SIZE || p.height < MIN_SIZE)) return;
    if (p.type === 'callout' && (p.width < MIN_SIZE || p.height < MIN_SIZE)) return;
    if (p.type === 'markup' && Math.abs(p.width) < MIN_SIZE) return;
    if (p.type === 'draw') {
      if (p.points!.length < 2) return;
      const { id: _drop, ...rest } = p;
      void _drop;
      store.addAnnotation(rest);
      return;
    }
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
      const o = d.orig;
      const patch: Record<string, unknown> = { x: o.x + dx, y: o.y + dy };
      if (o.type === 'draw' || o.type === 'shape') {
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
      if (o.type === 'shape' && o.points?.length) {
        // polyline/polygon vertices rescale with the bounding box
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
    let pointHandles: React.ReactNode = null; // callout tip/knee drag dots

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
          {(ann.shape === 'polyline' || ann.shape === 'polygon') && (() => {
            const pts = ann.points ?? [];
            const path = pts.map((q) => `${(q.x - bbox.x) * zoom + sw / 2},${(q.y - bbox.y) * zoom + sw / 2}`).join(' ');
            const dash = ann.dashed ? `${6 * zoom} ${4 * zoom}` : undefined;
            return ann.shape === 'polygon' ? (
              <polygon
                points={path}
                fill={ann.fillColor === 'transparent' ? 'none' : ann.fillColor}
                fillOpacity={ann.opacity}
                stroke={sw > 0 ? stroke : 'none'}
                strokeWidth={sw}
                strokeDasharray={dash}
                strokeLinejoin="round"
              />
            ) : (
              <polyline
                points={path}
                fill="none"
                stroke={sw > 0 ? stroke : 'none'}
                strokeWidth={sw}
                strokeDasharray={dash}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })()}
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
      const styl = stylizeInk(ann.points, ann.style, ann.strokeWidth);
      const allPts = [...styl.polyline, ...styl.segments.flat()];
      const xs = allPts.length ? allPts.map((p) => p.x) : ann.points.map((p) => p.x);
      const ys = allPts.length ? allPts.map((p) => p.y) : ann.points.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      const isHl = ann.tool === 'highlight';
      const isWavy = (ann.style ?? 'solid') === 'wavy';
      const pad = (ann.strokeWidth * zoom) / 2 + 2 + (isWavy ? ann.strokeWidth * 0.4 * zoom : 0);
      const w = (maxX - minX) * zoom + pad * 2;
      const h = (maxY - minY) * zoom + pad * 2;
      Object.assign(common, {
        left: (minX - pad / zoom) * zoom,
        top: (minY - pad / zoom) * zoom,
        width: w,
        height: h,
        pointerEvents: 'none' as const,
      });
      const toView = (p: { x: number; y: number }) => `${(p.x - minX) * zoom + pad},${(p.y - minY) * zoom + pad}`;
      inner = (
        <svg
          className="ann-shape-svg"
          viewBox={`0 0 ${w} ${h}`}
          style={{ width: w, height: h, mixBlendMode: isHl ? 'multiply' : undefined }}
        >
          {styl.segments.map(([a, b], i) => (
            <line
              key={`seg-${i}`}
              x1={(a.x - minX) * zoom + pad}
              y1={(a.y - minY) * zoom + pad}
              x2={(b.x - minX) * zoom + pad}
              y2={(b.y - minY) * zoom + pad}
              stroke={ann.color}
              strokeWidth={ann.strokeWidth * zoom}
              strokeOpacity={isHl ? 0.4 : 1}
              strokeLinecap="round"
            />
          ))}
          {styl.polyline.length > 1 && (
            <polyline
              points={styl.polyline.map(toView).join(' ')}
              fill="none"
              stroke={ann.color}
              strokeWidth={ann.strokeWidth * zoom}
              strokeOpacity={isHl ? 0.4 : 1}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {styl.polyline.length === 1 && styl.segments.length === 0 && (
            <circle
              cx={(styl.polyline[0].x - minX) * zoom + pad}
              cy={(styl.polyline[0].y - minY) * zoom + pad}
              r={(ann.strokeWidth * zoom) / 2}
              fill={ann.color}
              fillOpacity={isHl ? 0.4 : 1}
            />
          )}
        </svg>
      );
    } else if (ann.type === 'markup') {
      // Snapped bars (one per touched text line) or the legacy bbox bar —
      // underline = bottom edge, strike = vertical center, squiggle = sine
      // wave along the bottom, highlight = translucent full-line fill.
      const bars = ann.lines ?? [{ x: bbox.x, y: bbox.y, width: bbox.w, height: Math.max(bbox.h, 2) }];
      const ux = Math.min(...bars.map((b) => b.x));
      const uy = Math.min(...bars.map((b) => b.y));
      const ux2 = Math.max(...bars.map((b) => b.x + b.width));
      const uy2 = Math.max(...bars.map((b) => b.y + b.height));
      Object.assign(common, {
        left: ux * zoom,
        top: uy * zoom,
        width: (ux2 - ux) * zoom,
        height: (uy2 - uy) * zoom,
      });
      const th = Math.max(1.5, ann.thickness * zoom);
      const isHlBar = ann.style === 'highlight';
      const isSquig = ann.style === 'squiggle';
      inner = (
        <svg className="ann-shape-svg" viewBox={`0 0 ${common.width} ${common.height}`} preserveAspectRatio="none" style={{ mixBlendMode: 'multiply' }}>
          {bars.map((b, i) => {
            const bx = (b.x - ux) * zoom;
            const by = (b.y - uy) * zoom;
            const bw = b.width * zoom;
            const bh = Math.max(2, b.height * zoom);
            if (isHlBar) {
              return <rect key={i} x={bx} y={by} width={bw} height={bh} fill={ann.color} fillOpacity={0.35} />;
            }
            const yLine = ann.style === 'underline' || isSquig ? by + bh - th / 2 : by + bh / 2;
            if (isSquig) {
              const amp = Math.max(1.6, th * 1.3);
              const wl = Math.max(5, th * 3);
              let dPath = `M ${bx} ${yLine}`;
              for (let x = bx; x < bx + bw - 0.5; x += wl) {
                const mX = Math.min(x + wl / 2, bx + bw);
                const eX = Math.min(x + wl, bx + bw);
                dPath += ` Q ${x + wl / 4} ${yLine - amp} ${mX} ${yLine} Q ${x + (3 * wl) / 4} ${yLine + amp} ${eX} ${yLine}`;
              }
              return <path key={i} d={dPath} fill="none" stroke={ann.color} strokeWidth={th} strokeLinecap="round" />;
            }
            return <line key={i} x1={bx} y1={yLine} x2={bx + bw} y2={yLine} stroke={ann.color} strokeWidth={th} strokeLinecap="round" />;
          })}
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
    } else if (ann.type === 'stamp') {
      const preset = STAMP_PRESET_MAP[ann.preset];
      inner = (
        <div
          className="ann-stamp"
          style={{ borderColor: ann.color, color: ann.color, background: ann.bg }}
          title={`${preset?.label ?? ann.preset} — ${ann.dateText}`}
        >
          <span className="ann-stamp-label" style={{ fontSize: ann.fontSize * zoom }}>
            {preset?.label ?? ann.preset.toUpperCase()}
          </span>
          {ann.includeDate && (
            <span className="ann-stamp-date" style={{ fontSize: Math.max(6, ann.fontSize * 0.55 * zoom) }}>
              {ann.dateText}
            </span>
          )}
        </div>
      );
    } else if (ann.type === 'callout') {
      // Combined SVG line + DOM box: the extent container spans box ∪ knee ∪
      // tip so the leader can reach outside; the text box sits at its own
      // offset inside. Tip & knee expose round drag handles when selected.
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
      inner = (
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
      pointHandles = (
        <>
          <div
            className="handle point"
            style={{ left: tx - 5, top: ty - 5 }}
            title="Arrow tip — drag to point at content"
            onPointerDown={(e) => beginPointDrag(e, ann, 'tip')}
            onPointerMove={onMovePointerMove}
            onPointerUp={endMove}
          />
          <div
            className="handle point"
            style={{ left: kx - 5, top: ky - 5 }}
            title="Leader elbow — drag to bend the leader"
            onPointerDown={(e) => beginPointDrag(e, ann, 'knee')}
            onPointerMove={onMovePointerMove}
            onPointerUp={endMove}
          />
        </>
      );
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
          if (ann.type === 'callout') setEditingId(ann.id);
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
            {pointHandles}
          </>
        )}
      </div>
    );
  };
  void propertiesOpen;
  const creatingTool = creating && activeTool !== 'select';
  const overlayInteractive = creatingTool || activeTool === 'select' || activeTool === 'edittext' || activeTool === 'crop' || activeTool === 'eraser';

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
        onDoubleClick={() => {
          // polyline/polygon: double-click ends the vertex run (Enter also works)
          if (polyTool && polyDraft && polyDraft.length >= 2) commitPoly(polyDraft);
        }}
        onPointerLeave={() => {
          setCursor({ x: 0, y: 0, active: false });
          setHoverLine(null);
          setEraserRing(null);
        }}
      >
        {eraserRing && activeTool === 'eraser' && (
          <div
            data-testid="eraser-ring"
            style={{
              position: 'absolute',
              left: eraserRing.x * zoom - (defaults.eraserSize * zoom) / 2,
              top: eraserRing.y * zoom - (defaults.eraserSize * zoom) / 2,
              width: defaults.eraserSize * zoom,
              height: defaults.eraserSize * zoom,
              borderRadius: '50%',
              border: '1.5px solid var(--accent, #4c8dff)',
              background: 'rgba(76,141,255,0.12)',
              pointerEvents: 'none',
              zIndex: 998,
            }}
          />
        )}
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
          // live freehand ink — identical geometry to the committed draw
          // annotation (same stylizeInk pass) so the stroke never jumps on commit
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
          const isHl = preview.tool === 'highlight';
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
        })()}
        {polyTool && polyDraft && (() => {
          // rubber-band vertex preview: placed vertices + segment to the pointer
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
