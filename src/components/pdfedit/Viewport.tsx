'use client';

// Viewport — page bar + single/continuous page views. Spec: docs/ARCHITECTURE.md

import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { PageCanvas } from './PageCanvas';
import { ErrorBoundary } from './ErrorBoundary';

/** Editable direct page-number jump (task 83): the indicator's page number is
 *  a live input — type any page number, Enter jumps (store clamps into range),
 *  Escape reverts. Digits-only, select-on-focus; the input target is excluded
 *  from every global keyboard handler (typing guards + the arrow page-flip
 *  below), so typing here never flips pages or triggers shortcuts. */
function PageJumpInput({ current, total }: { current: number; total: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const v = Number.parseInt(draft, 10);
    if (Number.isFinite(v)) store.setCurrentPage(v - 1); // store clamps 0..total-1
  };
  return (
    <>
      <input
        className="page-input"
        value={draft ?? String(current)}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
        onFocus={(e) => {
          setDraft(String(current));
          // select() must wait a frame: focus paint order can reset selection
          requestAnimationFrame(() => e.target.select());
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(null);
            (e.target as HTMLInputElement).blur();
          }
        }}
        inputMode="numeric"
        aria-label="Jump to page number"
        title="Type a page number and press Enter"
      />
      {' '}of {total}
    </>
  );
}

function PageBar() {
  const { currentPageIndex, pages, zoom } = useAppStore();
  const page = pages[currentPageIndex];
  return (
    <div className="page-bar">
      <button className="tool-btn" onClick={() => store.setCurrentPage(currentPageIndex - 1)} disabled={currentPageIndex <= 0} aria-label="Previous page">
        <ChevronLeft size={16} />
      </button>
      <span className="page-indicator">
        {pages.length ? (
          <PageJumpInput current={currentPageIndex + 1} total={pages.length} />
        ) : (
          'Page 0 of 0'
        )}
      </span>
      <button className="tool-btn" onClick={() => store.setCurrentPage(currentPageIndex + 1)} disabled={currentPageIndex >= pages.length - 1} aria-label="Next page">
        <ChevronRight size={16} />
      </button>
      <span className="tool-sep" />
      <button className="tool-btn" onClick={() => store.insertBlankPage(currentPageIndex)} title="Insert blank page" aria-label="Insert blank page">
        <FilePlus2 size={15} />
      </button>
      <button className="tool-btn" onClick={() => store.deletePage(currentPageIndex)} title="Delete page" aria-label="Delete page">
        <Trash2 size={15} />
      </button>
      <button className="tool-btn" onClick={() => store.rotatePage(currentPageIndex, 'ccw')} title="Rotate counterclockwise" aria-label="Rotate counterclockwise">
        <RotateCcw size={15} />
      </button>
      <button className="tool-btn" onClick={() => store.rotatePage(currentPageIndex, 'cw')} title="Rotate clockwise" aria-label="Rotate clockwise">
        <RotateCw size={15} />
      </button>
      <span className="tool-sep" />
      <button className="tool-btn" onClick={store.zoomOut} aria-label="Zoom out">
        <Minus size={15} />
      </button>
      {/* Canonical zoom display (no-repeat mandate — the View-toolbar copy was
          removed); polite-live so zoom announcements survive that removal. */}
      <span className="zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <button className="tool-btn" onClick={store.zoomIn} aria-label="Zoom in">
        <Plus size={15} />
      </button>
      {page && (
        <span className="hint">
          {Math.round(page.width)} × {Math.round(page.height)} pt{page.isBlank ? ' · blank' : ''}
        </span>
      )}
    </div>
  );
}

function ContinuousScroller() {
  const { pages, pdfDoc } = useAppStore();
  const containerRef = useRef<HTMLDivElement>(null);
  // Programmatic-scroll guard: while the smooth scrollIntoView triggered by a
  // page-bar/thumbnail jump is still in flight, IntersectionObserver updates
  // must NOT write currentPageIndex — mid-scroll the OLD page can still hold
  // ≥35% visibility and the observer would bounce the indicator (and the
  // viewport) back, making the < > buttons appear dead on long documents.
  // The guard releases on 'scrollend' (or a 1500ms fallback for older engines).
  const suppressUntil = useRef(0);

  const suppressDuringProgrammaticScroll = () => {
    suppressUntil.current = Date.now() + 1500;
  };

  // The scrolling element is the .viewport-scroll-area ancestor (main), NOT
  // this inner flex column — scroll/scrollend fire on the scroller and bubble
  // UP, so listeners must live on main (attaching to the inner div meant the
  // guard could only ever expire via its timeout, never on settle).
  const getScroller = (): HTMLElement | null =>
    containerRef.current?.closest('.viewport-scroll-area') as HTMLElement | null;

  // Last index the jump-effect already handled. Declared here (not below) so
  // the IntersectionObserver callback can advance it: an index the observer
  // wrote IS the user's scroll position — re-scrolling to it would yank the
  // viewport mid-scroll. Only EXTERNAL jumps (thumbnails, page bar, keyboard)
  // must move the document.
  const lastScrolled = useRef(-1);

  // track current page during scroll
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // root: null (viewport) — the previous root was this inner div, which does
    // not scroll. Per the IntersectionObserver spec an element root is NOT
    // clipped by scrollable ancestors above it, so every page sat inside the
    // root box at ratio ≈ 1 forever: "most visible page" was meaningless
    // (selection snapped to page 1 on mode switches) and scroll tracking died.
    // The implicit viewport root applies all ancestor clipping correctly.
    const io = new IntersectionObserver(
      (entries) => {
        if (Date.now() < suppressUntil.current) return;
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) {
          const idx = Number((visible.target as HTMLElement).dataset.page);
          if (!Number.isNaN(idx)) {
            store.setCurrentPage(idx);
            // pre-advance the jump-effect cursor: this write mirrors where the
            // user already scrolled, so the effect below must NOT scroll again
            lastScrolled.current = idx;
          }
        }
      },
      { root: null, threshold: [0.35] },
    );
    container.querySelectorAll('[data-page]').forEach((el) => io.observe(el));
    // belt-and-braces: clear the guard once scrolling fully settles
    const scroller = getScroller();
    const onScrollEnd = () => { suppressUntil.current = 0; };
    scroller?.addEventListener('scrollend', onScrollEnd);
    return () => {
      io.disconnect();
      scroller?.removeEventListener('scrollend', onScrollEnd);
    };
  }, [pages.length, pages.map((p) => `${p.originalIndex}:${p.isBlank ? 1 : 0}`).join('|')]);

  // scroll to current page when changed externally (page bar / thumbnails)
  const { currentPageIndex } = useAppStore();
  useEffect(() => {
    const container = containerRef.current;
    if (!container || currentPageIndex === lastScrolled.current) return;
    const el = container.querySelector<HTMLElement>(`[data-page="${currentPageIndex}"]`);
    if (el) {
      const rect = el.getBoundingClientRect();
      // The container spans the WHOLE scroll content (it is thousands of px
      // tall on real documents), so testing the page rect against its box
      // made every page "in view" — the jump then silently did nothing and
      // thumbnail/page-bar/keyboard navigation appeared dead in continuous
      // mode. Clip the container box to the scrolling ancestor's visible band.
      const srect = getScroller()?.getBoundingClientRect();
      const crect = container.getBoundingClientRect();
      const visTop = srect ? Math.max(crect.top, srect.top) : crect.top;
      const visBottom = srect ? Math.min(crect.bottom, srect.bottom) : crect.bottom;
      const inView = rect.top >= visTop && rect.bottom <= visBottom;
      if (!inView) {
        suppressDuringProgrammaticScroll();
        // U-11 — honor prefers-reduced-motion: 'smooth' scrolling is motion
        // that can trigger discomfort; jump instantly when reduced is set.
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      }
      lastScrolled.current = currentPageIndex;
    }
  }, [currentPageIndex]);

  if (!pdfDoc) return null;
  return (
    <div ref={containerRef} style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {pages.map((page, i) => (
        <ErrorBoundary key={`eb-${i}-${page.originalIndex}-${page.isBlank}`} area={`Page ${i + 1}`}>
          <PageCanvas key={`${i}-${page.originalIndex}-${page.isBlank}`} page={page} sequenceIndex={i} pdfDoc={pdfDoc} />
        </ErrorBoundary>
      ))}
      <div style={{ height: 40 }} />
    </div>
  );
}

export function Viewport() {
  const { docLoaded, pages, viewMode, currentPageIndex, pdfDoc, activeSection } = useAppStore();

  // Keyboard page navigation — < > arrows / PageUp / PageDown jump pages when
  // the user is not typing in a field. Complements the page-bar chevrons.
  useEffect(() => {
    if (!docLoaded) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      // Bug-Hunt B3 — with an annotation selected, arrows nudge it (PdfEditorApp
      // handler); this listener must not ALSO flip the page. PageUp/PageDown
      // keep their page-flip role in both modes.
      if (e.key.startsWith('Arrow') && store.getSnapshot().selectedAnnotationId) return;
      const { currentPageIndex: idx, pages: all } = store.getSnapshot();
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        if (idx > 0) {
          e.preventDefault();
          store.setCurrentPage(idx - 1);
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        if (idx < all.length - 1) {
          e.preventDefault();
          store.setCurrentPage(idx + 1);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docLoaded]);

  if (!docLoaded) return null;

  return (
    <main
      id="pdf-canvas-main"
      tabIndex={-1}
      className="viewport-scroll-area pe-scroll"
      aria-label="Document viewport"
    >
      <PageBar />
      {pages[currentPageIndex]?.isBlank && activeSection === 'edit' && (
        <div className="scanned-disclaimer-banner">
          This page is blank — use the Edit or Annotate tools to add content.
        </div>
      )}
      {viewMode === 'continuous' ? (
        <ContinuousScroller />
      ) : pages[currentPageIndex] && pdfDoc ? (
        <ErrorBoundary key={`eb-${currentPageIndex}-${pages[currentPageIndex].originalIndex}-${pages[currentPageIndex].isBlank}`} area={`Page ${currentPageIndex + 1}`}>
          <PageCanvas
            key={`${currentPageIndex}-${pages[currentPageIndex].originalIndex}-${pages[currentPageIndex].isBlank}`}
            page={pages[currentPageIndex]}
            sequenceIndex={currentPageIndex}
            pdfDoc={pdfDoc}
          />
        </ErrorBoundary>
      ) : (
        <div className="viewport-empty">No page to display</div>
      )}
    </main>
  );
}
