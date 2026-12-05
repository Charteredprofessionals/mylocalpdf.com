'use client';

// Viewport — page bar + single/continuous page views. Spec: docs/ARCHITECTURE.md

import { useEffect, useRef } from 'react';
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

function PageBar() {
  const { currentPageIndex, pages, zoom } = useAppStore();
  const page = pages[currentPageIndex];
  return (
    <div className="page-bar">
      <button className="tool-btn" onClick={() => store.setCurrentPage(currentPageIndex - 1)} disabled={currentPageIndex <= 0} aria-label="Previous page">
        <ChevronLeft size={16} />
      </button>
      <span className="page-indicator">
        Page {pages.length ? currentPageIndex + 1 : 0} of {pages.length}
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

  // track current page during scroll
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (Date.now() < suppressUntil.current) return;
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) {
          const idx = Number((visible.target as HTMLElement).dataset.page);
          if (!Number.isNaN(idx)) store.setCurrentPage(idx);
        }
      },
      { root: container, threshold: [0.35] },
    );
    container.querySelectorAll('[data-page]').forEach((el) => io.observe(el));
    // belt-and-braces: clear the guard once scrolling fully settles
    const onScrollEnd = () => { suppressUntil.current = 0; };
    container.addEventListener('scrollend', onScrollEnd);
    return () => {
      io.disconnect();
      container.removeEventListener('scrollend', onScrollEnd);
    };
  }, [pages.length, pages.map((p) => `${p.originalIndex}:${p.isBlank ? 1 : 0}`).join('|')]);

  // scroll to current page when changed externally (page bar / thumbnails)
  const { currentPageIndex } = useAppStore();
  const lastScrolled = useRef(-1);
  useEffect(() => {
    const container = containerRef.current;
    if (!container || currentPageIndex === lastScrolled.current) return;
    const el = container.querySelector<HTMLElement>(`[data-page="${currentPageIndex}"]`);
    if (el) {
      const rect = el.getBoundingClientRect();
      const crect = container.getBoundingClientRect();
      const inView = rect.top >= crect.top && rect.bottom <= crect.bottom;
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
