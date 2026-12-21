'use client';

// PageCanvas — one page of the multi-layer viewport. Spec: docs/ARCHITECTURE.md §1
//   Layer 1: rasterized PDF.js background canvas        → ./canvas/usePageRender
//   Layer 2: annotation overlay (HTML/SVG, display space) → ./canvas/AnnotationLayer + per-type view modules
//   Layer 3: selection gizmos + creation previews         → ./canvas/handles + ./canvas/previews
//
// Slim orchestrator: store slices, layout, and the composition of the pointer
// pipelines (./canvas/use*.ts — text, crop, ink, shape, place, manipulate).
// Everything was extracted verbatim from the former god component — behavior
// is byte-identical.

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { store, useAppSelector } from '@/state/store';
import type { PdfDocumentProxy } from '@/engine/pdfRenderer';
import { setCursor } from '@/state/cursorStore';
import type { ImagePlacement } from '@/engine/imageReplace';
import type { AnyAnnotation, PageInfo, Rotation } from '@/state/types';
import {
  EMPTY_ANNOTATIONS,
  type AnnotationCtx,
  type DragState,
  type PageEff,
} from './canvas/shared';
import { usePageRender } from './canvas/usePageRender';
import { useTextTools } from './canvas/useTextTools';
import { useCropTool } from './canvas/useCropTool';
import { useInkTools } from './canvas/useInkTools';
import { useShapeTools } from './canvas/useShapeTools';
import { usePlaceTools } from './canvas/usePlaceTools';
import { useManipulate } from './canvas/useManipulate';
import {
  renderAnnotation,
  eraserRingGizmo,
  replacedImageOverlays,
} from './canvas/AnnotationLayer';
import { cropShadeOverlay, cropConfirmBar } from './canvas/cropOverlays';
import { locateBlockBoxes, hoverBlockBox, editDraftEditor } from './canvas/TextAndSticky';
import { drawPreview, eraserPreview, polyPreview, rectPreview } from './canvas/previews';

interface Props {
  page: PageInfo;
  sequenceIndex: number;
  pdfDoc: PdfDocumentProxy;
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
  // task 83: Ctrl+F highlights — per-page rect slice (identity-stable) + the
  // active match's rects when it lives on THIS page. Both are display-space
  // rects at scale 1 with the page rotation baked in; scaled by zoom here.
  const searchRects = useAppSelector((s) => s.searchRectsByPage.get(sequenceIndex));
  const searchActiveRects = useAppSelector((s) => {
    const m = s.searchMatches[s.searchActiveMatch];
    return m && m.seqIndex === sequenceIndex ? m.rects : null;
  });
  // Task 26: embedded-image placements (hit-test target for Select) + replacements
  const fileBytes = useAppSelector((s) => s.fileBytes);
  const imageReplacements = useAppSelector((s) => s.imageReplacements);
  // Task 91: unsigned signature fields of the SOURCE document — the Sign-Here
  // overlay lists them as clickable blue targets on their own page
  const sigFields = useAppSelector((s) => s.sigFields);
  const [imageRects, setImageRects] = useState<ImagePlacement[]>([]);
  useEffect(() => {
    let dead = false;
    if (!fileBytes) {
      setImageRects([]);
      return;
    }
    // Task 51: lazy — imageReplace links redact (pdf-lib), so the module is
    // fetched on first need instead of riding in the first-load bundle.
    // Bug-Hunt A2 — analyze the SOURCE page (originalIndex): the analyzer loads
    // the original bytes, so a sequence index diverges from the source page
    // after ANY delete/reorder/insert, listing (and later replacing) the wrong
    // page's images. extraRotation folds the session's user rotation into the
    // display mapping so hit-testing matches the canvas for rotated pages.
    void import('@/engine/imageReplace').then((m) => m.analyzePageImages(
      fileBytes,
      page.originalIndex,
      ((((page.rotation - page.baseRotation) % 360) + 360) % 360) as Rotation,
    )).then((imgs) => {
      if (!dead) setImageRects(imgs);
    });
    return () => {
      dead = true;
    };
  }, [fileBytes, page.originalIndex, page.rotation, page.baseRotation]);
  const pageImageReplacements = imageReplacements.filter((r) => r.pageIndex === page.originalIndex);
  // Per-page slice: stable array ref unless THIS page's annotations changed.
  const pageAnnotations = useAppSelector(
    (s) => s.annotationsByPage.get(sequenceIndex) ?? EMPTY_ANNOTATIONS,
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<AnyAnnotation | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const drag = useRef<DragState | null>(null);

  const eff: PageEff = page.rotation === 90 || page.rotation === 270
    ? { w: page.height, h: page.width }
    : { w: page.width, h: page.height };
  const cssW = Math.round(eff.w * zoom);
  const cssH = Math.round(eff.h * zoom);

  // Layer 1: lazy visibility + PDF render
  usePageRender({ page, sequenceIndex, pdfDoc, zoom, cssW, cssH, canvasRef, holderRef });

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

  const creating = ['text', 'shape', 'draw', 'highlight', 'underline', 'strikethrough', 'hltext', 'squiggle', 'callout', 'stamp', 'whiteout', 'redact', 'link', 'formfield', 'sticky', 'contenteraser'].includes(activeTool);

  // Review-tab markup tools — all four snap their bars onto detected text
  // lines (Drawboard parity); scans/blank areas fall back to the raw drag bar.
  const markupTool = activeTool === 'underline' || activeTool === 'strikethrough' || activeTool === 'hltext' || activeTool === 'squiggle';
  // polyline/polygon place vertices on click instead of drag
  const polyTool = activeTool === 'shape' && (defaults.shapeType === 'polyline' || defaults.shapeType === 'polygon');

  // Redact & Whiteout share the whiteout annotation (a fill-colored opaque
  // cover) — the tool only decides the DEFAULT color. Boxes stay directly
  // editable (drag = move, handles = resize) even while the cover tool is
  // active, so users never have to bounce to Select to fix a placement.
  const coverTool = activeTool === 'whiteout' || activeTool === 'redact';
  const coverDefaultFill = activeTool === 'redact' ? defaults.redactColor : defaults.whiteoutColor;

  // ---------- pointer pipelines (one hook per tool family) ----------

  const text = useTextTools({
    activeTool, page, sequenceIndex, pdfDoc, zoom, eff, defaults,
    canvasRef, dragRef: drag, setEditingId,
  });
  const crop = useCropTool({ activeTool, dragRef: drag, toDisplay });
  const ink = useInkTools({
    activeTool, defaults, zoom, sequenceIndex, dragRef: drag, overlayRef, setPreview, toDisplay,
  });
  const shapes = useShapeTools({
    activeTool, defaults, zoom, sequenceIndex, dragRef: drag, setPreview, setEditingId,
    ensureLines: text.ensureLines, polyTool, markupTool, coverTool, coverDefaultFill,
  });
  const places = usePlaceTools({ activeTool, defaults, sequenceIndex, dragRef: drag, setEditingId });
  const manip = useManipulate({ activeTool, coverTool, dragRef: drag, toDisplay });
  const { beginMove, beginResize, onMovePointerMove, endMove } = manip;

  // Escape cancels active text edit / crop confirmation
  useEffect(() => {
    if (!crop.cropConfirm && !text.editDraft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (text.editDraft) {
        text.discardActiveEdit();
      }
      crop.setCropConfirm(null);
      crop.setCropDraft(null);
      crop.cropDraftRef.current = null;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [crop.cropConfirm, text.editDraft]);

  // clear tool-local state when leaving edittext/crop.
  // Reset-during-render pattern (react.dev/learn/you-might-not-need-an-effect):
  // the previous effect called setState synchronously in an effect body, which
  // the react-hooks v6 lint (set-state-in-effect) rightly flags as cascading.
  const [prevTool, setPrevTool] = useState(activeTool);
  if (prevTool !== activeTool) {
    setPrevTool(activeTool);
    if (activeTool !== 'edittext' && activeTool !== 'text') {
      text.setHoverBlock(null);
      text.setEditDraft(null);
      text.setLocateBlocks([]);
    }
    if (activeTool !== 'crop') {
      crop.setCropDraft(null);
      crop.setCropConfirm(null);
    }
    if (!(activeTool === 'shape' && (defaults.shapeType === 'polyline' || defaults.shapeType === 'polygon'))) {
      shapes.setPolyDraft(null);
      shapes.setPolyHover(null);
    }
  }

  const onOverlayPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const pt = toDisplay(e);
    if (activeTool === 'select') {
      // Task 26: Select over empty space picks an embedded image when the
      // click lands inside its placement bbox (annotation bodies handle their
      // own selection and stopPropagation — this only runs on empty canvas).
      const hitImage = imageRects.find(
        (im) =>
          pt.x >= im.displayRect.x &&
          pt.x <= im.displayRect.x + im.displayRect.width &&
          pt.y >= im.displayRect.y &&
          pt.y <= im.displayRect.y + im.displayRect.height,
      );
      if (hitImage) {
        store.select(null);
        // Bug-Hunt A2 — the replacement record's pageIndex drives
        // applyImageReplacements against the SOURCE doc: it must be the
        // originalIndex, or reorganizations made replacements skip (or, on
        // name collisions, replace the wrong image).
        store.selectImage({ pageIndex: page.originalIndex, imageName: hitImage.name });
      } else {
        store.select(null);
        store.selectImage(null);
      }
      return;
    }
    if (crop.cropConfirm) {
      // any click outside the confirm bar dismisses the pending crop
      crop.setCropConfirm(null);
      return;
    }
    // Task 43: text tools must NOT preventDefault — canceling pointerdown
    // cancels the browser's native focus change, so an open line editor
    // never fires onBlur and its uncommitted draft is silently dropped
    // (typed/deleted text lived only in the DOM node). With the default
    // allowed, clicking away commits the draft naturally; clicking into
    // another line is covered by the Step-0 flush in text.onPointerDown.
    // Editors open via a deferred macrotask (openLineEditorFromHit /
    // createTextAt), so their programmatic focus() lands AFTER this click's
    // focus-change default action and can never be stolen by it.
    const isTextTool = activeTool === 'edittext' || activeTool === 'text';
    if (!isTextTool) e.preventDefault();
    try {
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      // synthetic pointers (tests/automation) have no active pointer id
    }

    if (text.onPointerDown(pt)) return;
    if (crop.onPointerDown(pt)) return;

    const d: DragState = { startX: pt.x, startY: pt.y, mode: 'create', moved: false };
    drag.current = d;

    if (ink.onPointerDown(pt, d)) return;
    if (shapes.onPointerDown(pt, d)) return;
    places.onPointerDown(pt);
  };

  const onOverlayPointerMove = (e: React.PointerEvent) => {
    const pt = toDisplay(e);
    setCursor({ x: pt.x, y: pt.y, active: true });
    if (ink.ringTool) ink.setEraserRing({ x: pt.x, y: pt.y });
    if (polyTool) {
      // live rubber-band from the last placed vertex to the pointer
      shapes.setPolyHover(pt);
      return;
    }
    const d = drag.current;

    if ((activeTool === 'edittext' || activeTool === 'text') && !text.editDraft && !d) {
      text.maybeHoverBlock(pt);
      return;
    }
    if (!d) return;
    if (d.mode === 'erase') {
      ink.onEraseMove(e, pt, d);
      return;
    }
    if (d.mode !== 'create') return;
    d.moved = true;

    if (activeTool === 'crop') {
      crop.updateDraft(pt, d);
      return;
    }

    if (d.points && (d.draft?.type === 'draw' || d.draft?.type === 'eraser')) {
      ink.onFreehandMove(e, pt, d);
      return;
    }

    shapes.onDraftMove(pt, d);
  };

  // Bug-Hunt B11 — pen/touch gesture takeover (palm rejection, second touch,
  // browser gesture) fires pointercancel, which nothing handled: the drag
  // state and live preview stayed mounted and the next pointerup committed a
  // stray annotation. Cancel clears the gesture WITHOUT committing.
  const onOverlayPointerCancel = () => {
    if (!drag.current) return;
    drag.current = null;
    setPreview(null);
  };

  const onOverlayPointerUp = (e?: React.PointerEvent) => {
    ink.cancelPendingFrame();
    const d = drag.current;
    drag.current = null;
    setPreview(null);
    if (activeTool === 'crop') {
      crop.onPointerUp(e, d);
      return;
    }
    if (!d || d.mode !== 'create' || !d.draft) {
      if (d?.mode === 'erase') {
        ink.finishErase(d);
      }
      return;
    }
    if (d.points && (d.draft.type === 'draw' || d.draft.type === 'eraser')) {
      ink.flushFreehand(e, d);
    }
    const p = d.draft;
    if (p.type === 'draw' || p.type === 'eraser') {
      ink.commitUp(p);
      return;
    }
    shapes.commitUp(p);
  };

  void propertiesOpen;
  const creatingTool = creating && activeTool !== 'select';
  const overlayInteractive = creatingTool || activeTool === 'select' || activeTool === 'edittext' || activeTool === 'crop' || activeTool === 'eraser';

  // ---- Task 91: Sign-Here targets (unsigned /FT /Sig widgets on this page) ----
  // Hidden while a creation tool is active: a drag that starts inside a target
  // box must place an annotation, not open the DSC dialog.
  const sigTargets = (() => {
    if (creatingTool || sigFields.length === 0) return [];
    const W = page.width;
    const H = page.height;
    return sigFields
      .filter((f) => !f.signed && f.page === page.originalIndex + 1 && f.rect)
      .map((f) => {
        const r = f.rect!;
        let dx: number;
        let dy: number;
        let dw: number;
        let dh: number;
        switch (page.rotation) {
          case 90:
            dx = H - (r.y + r.h);
            dy = r.x;
            dw = r.h;
            dh = r.w;
            break;
          case 180:
            dx = W - (r.x + r.w);
            dy = r.y;
            dw = r.w;
            dh = r.h;
            break;
          case 270:
            dx = r.y;
            dy = W - (r.x + r.w);
            dw = r.h;
            dh = r.w;
            break;
          default:
            dx = r.x;
            dy = H - (r.y + r.h);
            dw = r.w;
            dh = r.h;
        }
        return { field: f, dx, dy, dw, dh };
      });
  })();

  // crop rect shown: draft during drag > pending confirm > committed page crop;
  // the margins-crop panel streams a visual-only preview for its current page
  const marginShown =
    cropMarginsPreview && cropMarginsPreview.pageIndex === sequenceIndex ? cropMarginsPreview.rect : null;
  const cropConfirm = crop.cropConfirm;
  const cropShown = crop.cropDraft ?? marginShown ?? cropConfirm ?? page.crop ?? null;

  const actx: AnnotationCtx = {
    zoom,
    activeTool,
    selectedAnnotationId,
    editingId,
    setEditingId,
    coverTool,
    handlers: { beginMove, beginResize, onMovePointerMove, endMove, beginPointDrag: manip.beginPointDrag },
  };

  return (
    <div className="page-wrap" ref={holderRef} data-page={sequenceIndex}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Page ${sequenceIndex + 1} of the document — rasterized preview; edit with the toolbars or the properties panel`}
        style={{ width: cssW, height: cssH }}
      />
      {cropShown && cropShadeOverlay(cropShown, zoom, cssW, cssH)}
      <div
        ref={overlayRef}
        className={`annotation-layer ${overlayInteractive ? 'creating' : ''} ${creatingTool ? 'tool-active' : ''}`}
        style={{ width: cssW, height: cssH, pointerEvents: overlayInteractive ? 'auto' : 'none' }}
        onPointerDown={onOverlayPointerDown}
        onPointerMove={onOverlayPointerMove}
        onPointerUp={onOverlayPointerUp}
        onPointerCancel={onOverlayPointerCancel}
        onDoubleClick={() => {
          // polyline/polygon: double-click ends the vertex run (Enter also works)
          if (polyTool && shapes.polyDraft && shapes.polyDraft.length >= 2) shapes.commitPoly(shapes.polyDraft);
        }}
        onPointerLeave={() => {
          setCursor({ x: 0, y: 0, active: false });
          text.setHoverBlock(null);
          ink.setEraserRing(null);
        }}
      >
        {ink.eraserRing && ink.ringTool && eraserRingGizmo(ink.eraserRing, ink.ringSize, zoom)}
        {replacedImageOverlays(pageImageReplacements, zoom)}
        {pageAnnotations.map((ann, idx) => renderAnnotation(ann, idx, actx))}
        {(activeTool === 'edittext' || activeTool === 'text') && !text.editDraft && (
          <>
            {locateBlockBoxes(text.locateBlocks, zoom)}
            {hoverBlockBox(text.hoverBlock, zoom)}
          </>
        )}
        {text.editDraft &&
          editDraftEditor(text.editDraft, zoom, text.commitTextEdit, text.skipCommitRef, text.currentTextRef)}
        {preview?.type === 'draw' && drawPreview(preview, zoom)}
        {preview?.type === 'eraser' && eraserPreview(preview, zoom)}
        {polyTool && shapes.polyDraft && polyPreview({ polyDraft: shapes.polyDraft, polyHover: shapes.polyHover, defaults, zoom })}
        {preview && preview.type !== 'draw' && preview.type !== 'eraser' && rectPreview(preview, zoom, defaults)}
      </div>
      {cropConfirm && cropConfirmBar(cropConfirm, sequenceIndex, () => crop.setCropConfirm(null))}
      {searchRects && searchRects.length > 0 && (
        <div className="search-layer" aria-hidden="true">
          {searchRects.map((r, i) => (
            <div
              key={`sr-${i}`}
              className="search-highlight"
              style={{ left: r.x * zoom, top: r.y * zoom, width: r.w * zoom, height: r.h * zoom }}
            />
          ))}
          {searchActiveRects?.map((r, i) => (
            <div
              key={`sa-${i}`}
              className="search-highlight active"
              style={{ left: r.x * zoom, top: r.y * zoom, width: r.w * zoom, height: r.h * zoom }}
            />
          ))}
        </div>
      )}
      {sigTargets.length > 0 && (
        <div className="sig-layer">
          {sigTargets.map(({ field, dx, dy, dw, dh }) => (
            <button
              key={field.refNum}
              type="button"
              className="sig-target-box"
              data-testid="sig-target"
              data-sig-field={field.name}
              style={{ left: dx * zoom, top: dy * zoom, width: dw * zoom, height: dh * zoom }}
              title={`Sign field “${field.name}” (page ${field.page ?? '?'}) — opens the DSC dialog with this field pre-selected`}
              aria-label={`Sign signature field ${field.name}`}
              onClick={() => store.openDscForField(field)}
            >
              <span className="sig-target-label">Sign Here</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
