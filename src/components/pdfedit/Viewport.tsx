'use client';

// Viewport — floating page-ops pill + single/continuous page views (+ Task 93
// two-page book spread and the reflow reading column).
// Spec: docs/ARCHITECTURE.md. Task 92: page navigation, zoom and fit moved to
// the STATUS BAR (canonical, always visible); the page bar slims to the
// per-page ops (insert blank / delete / rotate ccw / rotate cw) and floats
// over the canvas top-right as a zero-height sticky pill so reading reclaims
// a full toolbar row.
// Task 93: `twoPage` pairs pages side by side (cover alone, then (2,3), (4,5)
// …) in BOTH modes; `reflowOpen` swaps the canvases for the reading column.

import { useEffect, useRef, useState } from 'react';
import { FilePlus2, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { PageCanvas } from './PageCanvas';
import { ReflowView } from './ReflowView';
import { ErrorBoundary } from './ErrorBoundary';

/** Per-page ops pill (Task 92): navigation + zoom live on the status bar now;
 *  these four stay one click away while reading. The .page-bar class name is
 *  deliberately kept — scripts/e2e_compress_toolbar.sh (Task 28 lock) pins the
 *  rotate buttons to `.page-bar button[aria-label="Rotate …"]`, and the
 *  no-repeat mandate (Organize toolbar) still holds: this is their only home. */
function PageBar() {
  const { currentPageIndex } = useAppStore();
  return (
    <div className="page-bar">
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
    </div>
  );
}

/** Task 93 — book pairing: the cover (page 1) renders alone; everything else
 *  pairs (2,3), (4,5) … Returns the LEFT page of the spread containing idx.
 *  A single-page document never spreads (fitWidth shares this rule). */
export function spreadStartFor(idx: number): number {
  if (idx <= 0) return 0;
  return idx % 2 === 1 ? idx : idx - 1;
}

function ContinuousScroller() {
  const { pages, pdfDoc, twoPage } = useAppStore();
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
  if (!twoPage || pages.length < 2) {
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
  // Two-page continuous: rows follow the book pairing — cover alone, then
  // (2,3), (4,5) … The IntersectionObserver still observes per-page wrappers
  // (data-page lives on the cell), so current-page tracking and jump-scroll
  // keep working unchanged.
  const rows: number[][] = [[0]];
  for (let i = 1; i < pages.length; i += 2) {
    rows.push([i, i + 1].filter((n) => n < pages.length));
  }
  return (
    <div ref={containerRef} style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
      {rows.map((row) => (
        <div key={`row${row[0]}`} className="page-row">
          {row.map((i) => (
            <ErrorBoundary key={`eb-${i}-${pages[i].originalIndex}-${pages[i].isBlank}`} area={`Page ${i + 1}`}>
              <div className="page-cell" data-page={i}>
                <PageCanvas key={`${i}-${pages[i].originalIndex}-${pages[i].isBlank}`} page={pages[i]} sequenceIndex={i} pdfDoc={pdfDoc} />
              </div>
            </ErrorBoundary>
          ))}
        </div>
      ))}
      <div style={{ height: 40 }} />
    </div>
  );
}

export function Viewport() {
  const { docLoaded, pages, viewMode, currentPageIndex, pdfDoc, activeSection, twoPage, reflowOpen } = useAppStore();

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

  // Task 93: reflow reading column replaces the canvases entirely (the pill
  // and blank-page banner are page-canvas affordances, not reading ones).
  if (reflowOpen) {
    return (
      <main
        id="pdf-canvas-main"
        tabIndex={-1}
        className="viewport-scroll-area reflow-active"
        aria-label="Reflow reading view"
      >
        <ReflowView />
      </main>
    );
  }

  // Task 93: two-page spread in single mode — the spread containing the
  // current page (cover alone, then pairs). Both pages render as normal
  // PageCanvases, so tools/annotations stay per-page.
  if (viewMode !== 'continuous' && twoPage && pages.length > 1 && pdfDoc) {
    // Book pairing identical to the continuous rows: the cover (page 1)
    // renders ALONE; pairs are (2,3), (4,5) … so the spread containing the
    // current page is [spreadStartFor(idx), +1] — except the cover spread.
    const left = spreadStartFor(currentPageIndex);
    const right = left === 0 ? null : left + 1 < pages.length ? left + 1 : null;
    return (
      <main
        id="pdf-canvas-main"
        tabIndex={-1}
        className="viewport-scroll-area pe-scroll"
        aria-label="Document viewport (two-page spread)"
      >
        <div className="page-bar-float">
          <PageBar />
        </div>
        <div className="page-row spread-row" data-testid="spread-row">
          {right !== null && currentPageIndex !== left && (
            <button
              type="button"
              className="spread-nav left"
              onClick={() => store.setCurrentPage(left)}
              aria-label={`Go to page ${left + 1}`}
              title={`Page ${left + 1}`}
            >
              ‹
            </button>
          )}
          <div className="page-cell" data-page={left}>
            <PageCanvas
              key={`${left}-${pages[left].originalIndex}-${pages[left].isBlank}`}
              page={pages[left]}
              sequenceIndex={left}
              pdfDoc={pdfDoc}
            />
          </div>
          {right !== null && (
            <div className="page-cell" data-page={right}>
              <PageCanvas
                key={`${right}-${pages[right].originalIndex}-${pages[right].isBlank}`}
                page={pages[right]}
                sequenceIndex={right}
                pdfDoc={pdfDoc}
              />
            </div>
          )}
          {right !== null && currentPageIndex !== right && (
            <button
              type="button"
              className="spread-nav right"
              onClick={() => store.setCurrentPage(right)}
              aria-label={`Go to page ${right + 1}`}
              title={`Page ${right + 1}`}
            >
              ›
            </button>
          )}
        </div>
      </main>
    );
  }

  return (
    <main
      id="pdf-canvas-main"
      tabIndex={-1}
      className="viewport-scroll-area pe-scroll"
      aria-label="Document viewport"
    >
      {/* Task 92: sticky ZERO-height wrapper — the pill overlays the canvas
          top-right without consuming a layout row. */}
      <div className="page-bar-float">
        <PageBar />
      </div>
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
