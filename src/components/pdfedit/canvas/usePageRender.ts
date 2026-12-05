'use client';

// usePageRender — Layer 1 of the page canvas: lazy visibility (Intersection
// Observer) + rasterized PDF.js background rendering (blank pages get a flat
// white fill). Extracted verbatim from PageCanvas.tsx (behavior-identical).
//
// Bug-Hunt M-01: every render is tracked by a PageRenderHandle — a superseded
// request is cancelled on effect cleanup (pdf.js RenderTask.cancel) and its
// result discarded, so a slow older zoom/page can never paint over a newer
// one ("last-completed wins"). A genuine PAGE_RENDER_FAILED is no longer
// swallowed by `.catch(() => undefined)`: one console.warn per session plus
// an audit-ring row (logCrash), matching how engine errors are surfaced
// elsewhere — no toasts from a render hook.
// Bug-Hunt M-07: visibility is two-way. A page that leaves the observer's
// rootMargin releases its DOM canvas backing store (width/height = 0) after
// a short grace delay; the element stays mounted at full layout size and
// re-entry re-renders. Without this, every page ever visited kept ~8 MB of
// backing store alive for the whole session on long documents.

import { useEffect, useRef, useState } from 'react';
import { logCrash } from '@/engine/audit';
import { currentDocEpoch, renderPageToCanvas, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { PageInfo } from '@/state/types';

interface PageRenderDeps {
  page: PageInfo;
  sequenceIndex: number;
  pdfDoc: PdfDocumentProxy;
  zoom: number;
  cssW: number;
  cssH: number;
  canvasRef: { current: HTMLCanvasElement | null };
  holderRef: { current: HTMLDivElement | null };
}

/** Grace period before a page that scrolled out of the render margin has its
 * backing store released — fast scrolling must not thrash release/re-render. */
const VISIBILITY_RELEASE_DELAY_MS = 400;

/** console.warn exactly once per session (Bug-Hunt M-01: "not fully silent"). */
let pageRenderFailureWarned = false;

export function usePageRender(deps: PageRenderDeps) {
  const { page, sequenceIndex, pdfDoc, zoom, cssW, cssH, canvasRef, holderRef } = deps;
  const [visible, setVisible] = useState(sequenceIndex < 2);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // two-way lazy visibility: the SAME observer both promotes (isIntersecting
  // — the original visible=true path, preserved) and schedules the backing-
  // store release when the page leaves the rootMargin. The grace delay keeps
  // a brief margin crossing (fast scroll) from blanking the canvas.
  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            if (releaseTimer.current !== null) {
              clearTimeout(releaseTimer.current);
              releaseTimer.current = null;
            }
            setVisible(true);
          } else if (releaseTimer.current === null) {
            releaseTimer.current = setTimeout(() => {
              releaseTimer.current = null;
              setVisible(false);
            }, VISIBILITY_RELEASE_DELAY_MS);
          }
        }
      },
      { root: null, rootMargin: '700px 0px' },
    );
    io.observe(holder);
    return () => {
      io.disconnect();
      if (releaseTimer.current !== null) {
        clearTimeout(releaseTimer.current);
        releaseTimer.current = null;
      }
    };
  }, [holderRef]);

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
    // Epoch captured at request time: a document swap (which destroys the old
    // proxy — M-04) rejects any in-flight render on it; that rejection is the
    // old document's business, not a failure of this page.
    const epochAtStart = currentDocEpoch();
    const handle = renderPageToCanvas(pdfDoc, {
      canvas,
      pageIndex: page.originalIndex,
      zoom,
      rotation: page.rotation,
    });
    handle.promise.catch((error) => {
      // Cancellation resolves silently and a swapped-out document's failures
      // are filtered by the epoch guard — what remains here is a genuine
      // PAGE_RENDER_FAILED. Previously swallowed whole by `.catch(() => undefined)`.
      if (currentDocEpoch() !== epochAtStart) return;
      if (!pageRenderFailureWarned) {
        pageRenderFailureWarned = true;
        console.warn(
          '[PdfEditor] page render failed:',
          error instanceof Error ? error.message : error,
        );
      }
      logCrash('pageRender', error);
    });
    // M-01: dep change / unmount / visibility loss cancels the in-flight task
    return () => handle.cancel();
  }, [visible, pdfDoc, page.originalIndex, page.isBlank, page.rotation, zoom, cssW, cssH]);

  // M-07: release the backing store once the page is out of the render
  // margin. React runs the render effect's cleanup (task cancel) before this
  // body, so no in-flight render can repaint a released canvas; re-entry
  // re-runs the render effect above at the current zoom/rotation.
  useEffect(() => {
    if (visible) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.width > 0) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, [visible]);
}
