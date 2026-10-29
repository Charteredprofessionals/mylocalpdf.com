'use client';

// useTextTools — edit-existing-text (B4) + the "add new text" half of the
// dual-mode Text tool. Owns the text-line cache (per originalIndex:rotation),
// the Sejda locate-mode overlays, the in-place line editor draft and the
// throttled hover hit-test. Extracted verbatim from PageCanvas.tsx.

import { useCallback, useEffect, useRef, useState } from 'react';
import { store } from '@/state/store';
import { getPageTextLines, hitTestLine, sampleLineColors, type TextLine } from '@/engine/textEdit';
import { logAction } from '@/engine/audit';
import type { PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { ToolDefaults } from '@/state/store';
import type { PageInfo, ToolType } from '@/state/types';
import { LOCATE_MAX, type DragState, type PageEff, type Pt } from './shared';

interface TextToolsDeps {
  activeTool: ToolType;
  page: PageInfo;
  sequenceIndex: number;
  pdfDoc: PdfDocumentProxy;
  zoom: number;
  eff: PageEff;
  defaults: ToolDefaults;
  canvasRef: { current: HTMLCanvasElement | null };
  dragRef: { current: DragState | null };
  setEditingId: (id: string | null) => void;
}

export function useTextTools(deps: TextToolsDeps) {
  const { activeTool, page, sequenceIndex, pdfDoc, zoom, eff, defaults, canvasRef, dragRef, setEditingId } = deps;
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
    // origin:'textedit' on both halves — at export the page is burned to a
    // full-page image so the edit is WYSIWYG everywhere and the ORIGINAL
    // glyphs (still in the content stream under the cover) are dropped.
    const cover = {
      type: 'whiteout' as const,
      origin: 'textedit' as const,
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
        origin: 'textedit' as const,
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
  const createTextAt = (pt: Pt) => {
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

  /** Throttled hover hit-test for the overlay move pipeline (≤ one per 80ms). */
  const maybeHoverLine = (pt: Pt) => {
    const now = performance.now();
    if (now - lastHoverTs.current > 80) {
      lastHoverTs.current = now;
      void ensureLines().then((lines) => setHoverLine(hitTestLine(lines, pt.x, pt.y)));
    }
  };

  /** Down-branch for the text tools. Returns true when the event was handled. */
  const onPointerDown = (pt: Pt): boolean => {
    if (activeTool !== 'edittext' && activeTool !== 'text') return false;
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
    dragRef.current = null;
    return true;
  };

  return {
    hoverLine,
    editDraft,
    locateLines,
    skipCommitRef,
    ensureLines,
    commitTextEdit,
    createTextAt,
    maybeHoverLine,
    onPointerDown,
    setHoverLine,
    setEditDraft,
    setLocateLines,
  };
}
