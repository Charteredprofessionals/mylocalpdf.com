'use client';

// useTextTools — edit-existing-text (B4) + the "add new text" half of the
// dual-mode Text tool. Owns the text-line cache (per docEpoch +
// originalIndex:rotation), the OpenAcro paragraph-block overlays (Task 42:
// emerald boxes around semantic paragraphs, hover highlight, block-level
// click hit-testing with nearest-line snap), the in-place line editor draft
// and the throttled hover hit-test. Extracted verbatim from PageCanvas.tsx.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { store } from '@/state/store';
import {
  clusterParagraphs,
  getPageTextLines,
  hitTestBlock,
  hitTestLine,
  sampleLineColors,
  type TextBlock,
  type TextLine,
} from '@/engine/textEdit';
import { logAction } from '@/engine/audit';
import { currentDocEpoch, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { ToolDefaults } from '@/state/store';
import type { AnyAnnotation, PageInfo, ToolType } from '@/state/types';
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
  // edit-existing-text (B4) — Task 42: hover/locate are BLOCK-level (OpenAcro
  // frames whole paragraphs); the editor draft stays line-level.
  const [hoverBlock, setHoverBlock] = useState<TextBlock | null>(null);
  const [editDraft, setEditDraft] = useState<{ line: TextLine; color: string; background: string } | null>(null);
  // Live mirrors of the draft (Task 43):
  //  - editDraftRef is the SINGLE SOURCE OF TRUTH for commits — a blur handler
  //    can fire with a stale state closure, and the editor can unmount
  //    WITHOUT any blur at all (clicking from Line 1 into Line 2 while the
  //    overlay pipeline replaces the draft); the ref never lies.
  //  - currentTextRef carries the exact DOM string on every keystroke so a
  //    synchronous flush never depends on the editor still being mounted.
  const editDraftRef = useRef<{ line: TextLine; color: string; background: string } | null>(null);
  const currentTextRef = useRef<string | null>(null);
  // OpenAcro "locate mode": emerald dashed outlines around every semantic
  // paragraph block while a text tool is active (capped so pathologically
  // dense pages stay smooth)
  const [locateBlocks, setLocateBlocks] = useState<TextBlock[]>([]);
  const linesCache = useRef<Map<string, TextLine[]>>(new Map());
  const blocksCache = useRef<Map<string, TextBlock[]>>(new Map());
  // In-flight extraction PROMISES (not just a flag): the hover pipeline and
  // the click handler race on the same key. A flag that makes the click's
  // call return [] while the hover's extraction is still running means the
  // click reads "no editable text" and the user must CLICK AGAIN (Task 41 —
  // the exact report). Sharing the promise lets both callers wait for one
  // extraction.
  const linesPending = useRef<Map<string, Promise<TextLine[]>>>(new Map());
  const lastHoverTs = useRef(0);
  const skipCommitRef = useRef(false);
  // Monotonic token for deferred editor opens (Task 43): a new click/Escape
  // invalidates every pending open queued by an earlier one.
  const openTokenRef = useRef(0);

  // Task 41: PageCanvas instances survive a document switch (their key is
  // sequenceIndex-based), so every per-document cache in this hook MUST be
  // scoped to the doc epoch — otherwise Edit Text serves the PREVIOUS
  // document's lines for the new one (stale outlines, wrong editor text,
  // covers placed over unrelated content). Reset-during-render also closes
  // any editor/hover the old document left open.
  const docEpoch = currentDocEpoch();
  const [prevEpoch, setPrevEpoch] = useState(docEpoch);
  if (prevEpoch !== docEpoch) {
    setPrevEpoch(docEpoch);
    setHoverBlock(null);
    setEditDraft(null);
    setLocateBlocks([]);
  }
  // Ref resets can't run during render (react-hooks/refs) — a layout effect
  // flushes before the browser paints/processes the next pointer event, so
  // no click can observe the old document's caches.
  useLayoutEffect(() => {
    linesCache.current = new Map();
    linesPending.current = new Map();
    blocksCache.current = new Map();
    editDraftRef.current = null;
    currentTextRef.current = null;
  }, [docEpoch]);

  // ---------- edit-existing-text helpers (B4) ----------

  const ensureLines = useCallback(async (): Promise<TextLine[]> => {
    if (page.isBlank) return [];
    // epoch read at call time: a line extraction that resolves AFTER a
    // document switch lands under the old epoch key and can never serve the
    // new document (belt-and-braces with the reset above).
    const epoch = currentDocEpoch();
    const key = `${epoch}:${page.originalIndex}:${page.rotation}`;
    const cached = linesCache.current.get(key);
    if (cached) return cached;
    const inflight = linesPending.current.get(key);
    if (inflight) return inflight;
    const p = (async () => {
      try {
        const lines = await getPageTextLines(pdfDoc, page.originalIndex, page.rotation);
        linesCache.current.set(key, lines);
        return lines;
      } catch {
        return [];
      } finally {
        linesPending.current.delete(key);
      }
    })();
    linesPending.current.set(key, p);
    return p;
  }, [pdfDoc, page.originalIndex, page.rotation, page.isBlank]);

  /** Paragraph blocks for this page — clustered from the (cached) lines. */
  const ensureBlocks = useCallback(async (): Promise<TextBlock[]> => {
    const lines = await ensureLines();
    if (!lines.length) return [];
    const key = `${currentDocEpoch()}:${page.originalIndex}:${page.rotation}`;
    const cached = blocksCache.current.get(key);
    if (cached) return cached;
    const blocks = clusterParagraphs(lines);
    blocksCache.current.set(key, blocks);
    return blocks;
  }, [ensureLines, page.originalIndex, page.rotation]);

  // OpenAcro locate mode: pre-cluster blocks as soon as a text tool activates
  // so (a) the emerald outlines render before the first click and (b) the
  // block hit test on click is served from a warm cache.
  useEffect(() => {
    if (activeTool !== 'edittext' && activeTool !== 'text') return;
    let cancelled = false;
    void ensureBlocks().then((blocks) => {
      if (!cancelled) setLocateBlocks(blocks.slice(0, LOCATE_MAX));
    });
    return () => {
      cancelled = true;
    };
  }, [activeTool, ensureBlocks]);

  /**
   * Existing Edit-Text annotations on THIS page that sit on the same visual
   * line as `rect` — i.e. a previous replacement that must be swapped out
   * when the line is edited again. Overlap must cover ≥40% of the smaller
   * rect's height so the tail of a tall replacement text (height 1.6×fontSize
   * reaches ~2.5pt into the NEXT line at 13.5pt leading) never nukes a
   * neighbouring line's edit.
   */
  const texteditOverlappingLine = (rect: TextLine['rect']): AnyAnnotation[] => {
    const s = store.getSnapshot();
    const h = (a: AnyAnnotation) => Math.min(a.height, rect.height) * 0.4;
    return s.annotations.filter(
      (a) =>
        a.origin === 'textedit' &&
        a.pageIndex === sequenceIndex &&
        a.x < rect.x + rect.width &&
        a.x + a.width > rect.x &&
        a.y < rect.y + rect.height &&
        a.y + a.height > rect.y &&
        Math.min(a.y + a.height, rect.y + rect.height) - Math.max(a.y, rect.y) >= h(a),
    );
  };

  /** Store work only — no setState, so it is safe to call from effects. */
  const commitDraftText = (
    draft: { line: TextLine; color: string; background: string },
    raw: string,
    keepTool: boolean,
  ) => {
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
      // Task 42: tagged so export runs Phase A anti-ghost excision — the
      // original line's BT..ET operators are removed from the content stream
      // before the replacement is drawn (no hidden selectable text).
      isTextCover: true,
    };
    // Re-edit of an already-edited line: swap the STALE pair out in the same
    // history step instead of stacking a second replacement over the first.
    const stale = texteditOverlappingLine(line.rect);
    const staleIds = stale.map((a) => a.id);
    if (!newText.trim()) {
      if (staleIds.length) store.replaceAnnotations(staleIds, [cover]);
      else store.addAnnotation(cover); // erase original text
      if (!keepTool) store.setTool('select');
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
    const pair = [
      cover,
      {
        type: 'text' as const,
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
        align: 'left' as const,
      },
    ];
    if (staleIds.length) store.replaceAnnotations(staleIds, pair);
    else store.addAnnotations(pair);
    if (!keepTool) store.setTool('select');
    logAction('edit-text', `page ${sequenceIndex + 1}`);
  };

  /**
   * Explicit commit (Enter / blur) — closes the editor and hands control
   * back to Select, as before. Reads the draft from editDraftRef, not from
   * state: after a Step-0 flush the state closure can still be non-null,
   * and committing twice would duplicate the replacement pair.
   */
  const commitTextEdit = (raw: string) => {
    const draft = editDraftRef.current;
    editDraftRef.current = null;
    currentTextRef.current = null;
    setEditDraft(null);
    setHoverBlock(null);
    if (!draft || skipCommitRef.current) return;
    commitDraftText(draft, raw, false);
  };

  /**
   * Synchronous auto-save of the open draft (Task 43). Keeps the current
   * tool (the user is mid-flow) and commits the LIVE keystroke string, so
   * clicking from Line 1 straight into Line 2 — or switching tools, or
   * pressing Ctrl+S — can never drop typed/deleted characters.
   * No setState: safe to call from the tool-change effect below.
   */
  const flushActiveEdit = () => {
    const draft = editDraftRef.current;
    const live = currentTextRef.current;
    editDraftRef.current = null;
    currentTextRef.current = null;
    if (!draft || skipCommitRef.current) return;
    commitDraftText(draft, live ?? draft.line.text, true);
  };

  /** Escape path: discard the draft entirely (no commit, no store change). */
  const discardActiveEdit = () => {
    skipCommitRef.current = true;
    editDraftRef.current = null;
    currentTextRef.current = null;
    setEditDraft(null);
    setHoverBlock(null);
  };

  // Auto-save on tool exit: leaving a text tool must COMMIT the open draft
  // (with the live keystroke text), not silently discard it. No dep array —
  // runs on every render so the freshest closure is used; the flush itself
  // no-ops unless a tool transition actually happened with a draft open.
  // Ordering with PageCanvas's reset-during-render (which clears the draft
  // STATE when leaving text tools): that runs first, this commits after —
  // the editor is already unmounted, so no stray blur can double-commit.
  const toolRef = useRef(activeTool);
  useEffect(() => {
    const was = toolRef.current;
    toolRef.current = activeTool;
    if ((was === 'edittext' || was === 'text') && activeTool !== 'edittext' && activeTool !== 'text') {
      flushActiveEdit();
    }
  });

  // Sejda guard: below ~5 css px the replacement text cannot visually match
  // the original glyphs — ask the user to zoom first.
  const openLineEditorFromHit = (hit: TextLine) => {
    if (hit.fontSize * zoom < 5) {
      store.toast('Text is too small to edit. Please zoom in and try again');
      return;
    }
    // Sample with the canvas's TRUE device scale (device px per PDF unit),
    // not `zoom`: the backing store is zoom*dpr*clampScale, so on Retina
    // laptops a zoom-scaled rect reads the top-left quarter of the line —
    // wrong colors for the cover (Task 41).
    const canvas = canvasRef.current;
    const deviceScale = canvas && eff.w > 0 ? canvas.width / (eff.w * zoom) : 0;
    const sampled = deviceScale > 0 ? sampleLineColors(canvas, hit.rect, deviceScale) : undefined;
    // Re-click on an already-edited line: the line cache still holds the
    // ORIGINAL glyphs (they live under the cover), so prefill the editor
    // with the CURRENT replacement text + its color — editing then swaps the
    // stale pair (commitTextEdit) instead of typing over the old original.
    const existing = texteditOverlappingLine(hit.rect).find((a) => a.type === 'text');
    const draftLine: TextLine = existing ? { ...hit, text: (existing as { text: string }).text } : hit;
    const colors = {
      text: (existing as { color?: string } | undefined)?.color ?? sampled?.text ?? '#111111',
      background: sampled?.background ?? '#ffffff',
    };
    skipCommitRef.current = false;
    const draft = { line: draftLine, color: colors.text, background: colors.background };
    // Defer past the pointerdown default action (Task 43): preventDefault no
    // longer suppresses the click's focus change, and on a warm cache this
    // runs as a MICROTASK — an editor mounted+focused there would be blurred
    // straight back off (and blur-commit closed) by the click's own default
    // action. A macrotask opens it after the click has fully settled.
    openTokenRef.current += 1;
    const token = openTokenRef.current;
    setTimeout(() => {
      if (
        openTokenRef.current !== token ||
        skipCommitRef.current ||
        editDraftRef.current ||
        docEpoch !== currentDocEpoch() ||
        !(store.getSnapshot().activeTool === 'edittext' || store.getSnapshot().activeTool === 'text')
      ) {
        return;
      }
      editDraftRef.current = draft;
      currentTextRef.current = draftLine.text;
      setEditDraft(draft);
    }, 0);
  };

  // "add new text" half of the dual-mode Text tool (empty-space click).
  // Deferred for the same reason as openLineEditorFromHit: the created box's
  // contentEditable must mount AFTER the click's focus-change default action,
  // or that default immediately blurs (and empty-blur DELETES) the new box.
  const createTextAt = (pt: Pt) => {
    openTokenRef.current += 1;
    const token = openTokenRef.current;
    setTimeout(() => {
      // NOTE: deliberately does NOT consult skipCommitRef — that flag is the
      // LINE EDITOR's Escape semantics; a stale true from a discarded draft
      // must never block creating a new text box.
      if (openTokenRef.current !== token) return;
      if (store.getSnapshot().activeTool !== 'text') return;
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
    }, 0);
  };

  /** Throttled hover hit-test for the overlay move pipeline (≤ one per 80ms).
   *  Task 42: highlights the whole paragraph BLOCK under the pointer. */
  const maybeHoverBlock = (pt: Pt) => {
    const now = performance.now();
    if (now - lastHoverTs.current > 80) {
      lastHoverTs.current = now;
      void ensureBlocks().then((blocks) => setHoverBlock(hitTestBlock(blocks, pt.x, pt.y)?.block ?? null));
    }
  };

  /** Down-branch for the text tools. Returns true when the event was handled. */
  const onPointerDown = (pt: Pt): boolean => {
    if (activeTool !== 'edittext' && activeTool !== 'text') return false;
    // Step 0 — synchronous flush of the open line editor BEFORE any
    // hit-testing (Task 43): clicking from Line 1 straight into Line 2 must
    // commit Line 1's draft — deleted words included — even though the
    // editor is about to unmount without ever firing onBlur. keepTool:
    // the user is mid-flow, the tool stays a text tool.
    flushActiveEdit();
    setEditDraft(null);
    setHoverBlock(null);
    // OpenAcro dual-mode Text tool: click inside a paragraph block to edit
    // the NEAREST line in place (clicks in the leading between lines work
    // too), click empty space to add a new text box (Edit Text itself only
    // edits — an empty click there explains why nothing opened).
    void ensureBlocks().then((blocks) => {
      const blockHit = hitTestBlock(blocks, pt.x, pt.y);
      if (blockHit) {
        openLineEditorFromHit(blockHit.line);
        return;
      }
      void ensureLines().then((lines) => {
        const hit = hitTestLine(lines, pt.x, pt.y);
        if (hit) {
          openLineEditorFromHit(hit);
          return;
        }
        if (activeTool === 'edittext') {
          // Task 90: guidance toast — warn icon (was a green success check)
          store.toast('No editable text here — scanned pages need OCR first (Protect → Advanced OCR)', 'warn');
          return;
        }
        createTextAt(pt);
      });
    });
    dragRef.current = null;
    return true;
  };

  return {
    hoverBlock,
    editDraft,
    locateBlocks,
    skipCommitRef,
    currentTextRef,
    ensureLines,
    ensureBlocks,
    commitTextEdit,
    flushActiveEdit,
    discardActiveEdit,
    createTextAt,
    maybeHoverBlock,
    onPointerDown,
    setHoverBlock,
    setEditDraft,
    setLocateBlocks,
  };
}
