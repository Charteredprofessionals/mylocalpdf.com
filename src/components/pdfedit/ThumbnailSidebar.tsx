'use client';

// ThumbnailSidebar — page cards with render + drag-and-drop reordering.
// Spec: docs/PRD.md §7, docs/ARCHITECTURE.md §8.
// Task 96 (v3.29.0, owner request "pages need these features as per image"):
// each card carries a compact action bar — move up / move down / rotate / zoom
// preview / delete — mirroring the reference scan-manager UI. This supersedes
// the old no-repeat mandate (audit duplicates #2/#3/#4): the owner explicitly
// asked per-page controls back on the cards; the page bar keeps its own
// current-page actions unchanged.
//
// Flex mode (prefs.sidebarFlex): the sidecar stays hidden and slides in as an
// overlay only when the pointer approaches the left edge of the workspace —
// "peek on proximity, auto-hide on leave". Hover state is deliberately LOCAL
// to this component: routing it through the store would emit app-wide on
// every pointer crossing. sidebarOpen is the "pinned open" escape hatch
// (trigger click, Pages toolbar button, P shortcut, in-panel pin/close).

import { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Pin,
  PinOff,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { renderPageToDataUrl, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { PageInfo } from '@/state/types';

const thumbCache = new Map<string, string>();

// ---- serialized thumbnail render queue (Task 58, ADR-0010) ----
// On sidebar reveal every visible card used to fire its own offscreen pdf.js
// render + JPEG encode AT ONCE — a jank spike that scaled with page count
// (all cards mount; only painting is lazy). Renders now run ONE at a time
// with an idle gap between them, so input/paint wins every race and typing
// stays responsive on large documents. Cache hits bypass the queue.
const thumbQueue: Array<() => Promise<void>> = [];
let thumbDraining = false;

function thumbYield(next: () => void): void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(next, { timeout: 150 });
  } else {
    setTimeout(next, 16);
  }
}

function scheduleThumbRender(job: () => Promise<void>): void {
  thumbQueue.push(job);
  if (thumbDraining) return;
  thumbDraining = true;
  void drainThumbQueue();
}

async function drainThumbQueue(): Promise<void> {
  while (thumbQueue.length) {
    const job = thumbQueue.shift();
    if (!job) break;
    try {
      await job();
    } catch {
      // individual render failures are already swallowed by the job itself
    }
    // idle gap: yield to input/paint before the next render starts
    await new Promise<void>((resolve) => thumbYield(resolve));
  }
  thumbDraining = false;
}

// memo: thumbnails re-render only when their own page/pdfDoc changes — sidebar
// state churn (current page, pin state) must not touch every thumbnail (perf).
const Thumb = memo(function Thumb({ pdfDoc, page }: { pdfDoc: PdfDocumentProxy; page: PageInfo }) {
  // Document-scoped cache key: pdf.js exposes per-document fingerprints.
  // Without it, page 1 of every 612×792 rot-0 document collided (stale
  // thumbnails shown after opening a different file).
  const docId = (pdfDoc as { fingerprints?: string[] }).fingerprints?.[0] ?? 'doc';
  const cacheKey = `${docId}:${page.isBlank ? -1 : page.originalIndex}:${page.width}x${page.height}:${page.rotation}`;
  const source = page.isBlank ? -1 : page.originalIndex;
  const [fetched, setFetched] = useState<string | null>(null);
  // synchronous value derives from render (cache or blank); effect only fills async fetches
  const src = source < 0 ? null : (thumbCache.get(cacheKey) ?? fetched);

  useEffect(() => {
    if (source < 0) return;
    if (thumbCache.has(cacheKey)) return;
    let alive = true;
    scheduleThumbRender(async () => {
      const url = await renderPageToDataUrl(pdfDoc, source, page.rotation, 150);
      // cap the cache so long sessions with many large documents can't
      // accumulate hundreds of data URLs indefinitely
      if (thumbCache.size >= 500) {
        const oldest = thumbCache.keys().next().value;
        if (oldest !== undefined) thumbCache.delete(oldest);
      }
      thumbCache.set(cacheKey, url);
      if (alive) setFetched(url);
    });
    return () => {
      alive = false;
    };
  }, [pdfDoc, source, page.rotation, cacheKey]);

  const eff = page.rotation === 90 || page.rotation === 270
    ? { w: page.height, h: page.width }
    : { w: page.width, h: page.height };
  const scale = 120 / eff.w;

  return (
    <div
      className="thumbnail-thumb-wrap"
      style={{ height: Math.round(eff.h * scale) + 8 }}
    >
      {src ? (
        <img src={src} alt={`Page ${page.index + 1}`} draggable={false} style={{ height: Math.round(eff.h * scale) }} />
      ) : (
        <div
          style={{
            width: 118,
            height: Math.round(eff.h * scale),
            background: '#fff',
            border: '1px solid #e2e8f0',
          }}
          aria-label="Blank page"
        />
      )}
    </div>
  );
});

// Task 96 — large page preview overlay behind the card zoom button. Renders
// the target page at readable width; arrows/keys flip pages, Esc/backdrop/X
// closes. Component-local (no store churn), renders on demand only.
const PagePreview = memo(function PagePreview({
  pdfDoc,
  page,
  pos,
  total,
  onClose,
  onNav,
}: {
  pdfDoc: PdfDocumentProxy;
  page: PageInfo;
  pos: number;
  total: number;
  onClose: () => void;
  onNav: (delta: number) => void;
}) {
  const source = page.isBlank ? -1 : page.originalIndex;
  // rendered-once cache masked by (source, rotation) — avoids sync setState in
  // the effect (react-hooks/set-state-in-effect) and stale-URL flashes when
  // the overlay flips to another page before its render completes.
  const [rendered, setRendered] = useState<{ src: number; rot: PageInfo['rotation']; url: string } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (source < 0) return;
    let alive = true;
    renderPageToDataUrl(pdfDoc, source, page.rotation, 820)
      .then((u) => {
        if (alive) setRendered({ src: source, rot: page.rotation, url: u });
      })
      .catch(() => {
        /* overlay shows the loading/blank state */
      });
    return () => {
      alive = false;
    };
  }, [pdfDoc, source, page.rotation]);

  const url = rendered && rendered.src === source && rendered.rot === page.rotation ? rendered.url : null;

  useEffect(() => {
    boxRef.current?.focus();
  }, []);

  const eff = page.rotation === 90 || page.rotation === 270
    ? { w: page.height, h: page.width }
    : { w: page.width, h: page.height };

  return (
    <div
      className="page-preview-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview page ${pos + 1} of ${total}`}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        if (e.key === 'ArrowLeft') onNav(-1);
        if (e.key === 'ArrowRight') onNav(1);
      }}
      tabIndex={0}
      ref={boxRef}
    >
      <div className="page-preview-card" onClick={(e) => e.stopPropagation()}>
        <header className="page-preview-head">
          <span>Page {pos + 1} of {total}</span>
          <button className="mini-btn" title="Close preview" aria-label="Close preview" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        {source < 0 ? (
          <div className="page-preview-body blank" style={{ width: 640, height: Math.round((640 * eff.h) / eff.w) }} aria-label="Blank page" />
        ) : url ? (
          <img className="page-preview-body" src={url} alt={`Page ${pos + 1}`} draggable={false} />
        ) : (
          <div className="page-preview-body loading" style={{ width: 640, height: Math.round((640 * eff.h) / eff.w) }}>
            Rendering…
          </div>
        )}
        <footer className="page-preview-foot">
          <button className="btn" onClick={() => onNav(-1)} disabled={pos === 0}>
            <ChevronLeft size={14} /> Prev
          </button>
          <button className="btn" onClick={() => onNav(1)} disabled={pos === total - 1}>
            Next <ChevronRight size={14} />
          </button>
        </footer>
      </div>
    </div>
  );
});

export function ThumbnailSidebar() {
  const { pages, currentPageIndex, pdfDoc, sidebarOpen, prefs } = useAppStore();
  const flex = prefs.sidebarFlex;
  // hover-reveal state — intentionally component-local (see header comment)
  const [hoverOpen, setHoverOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  // Task 96 — zoom-preview target (index into pages); null = overlay closed
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const cancelHide = () => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  const reveal = () => {
    cancelHide();
    setHoverOpen(true);
  };

  const scheduleHide = () => {
    if (sidebarOpen) return; // pinned open never auto-hides
    cancelHide();
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      setHoverOpen(false);
    }, 320); // grace period so crossing gaps / sub-menus never flickers
  };

  if (!pdfDoc || pages.length === 0) return null;

  const cards = pages.map((page, i) => (
    <div
      key={`${page.originalIndex}-${page.isBlank ? 'b' : 's'}-${i}`}
      className={`thumbnail-card ${i === currentPageIndex ? 'active' : ''} ${dragFrom === i ? 'dragging' : ''} ${dragOver === i ? 'drag-over' : ''}`}
      onClick={() => store.setCurrentPage(i)}
      draggable
      onDragStart={(e) => {
        setDragFrom(i);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(i);
      }}
      onDragLeave={() => setDragOver(null)}
      onDrop={(e) => {
        e.preventDefault();
        if (dragFrom !== null && dragFrom !== i) store.reorderPages(dragFrom, i);
        setDragFrom(null);
        setDragOver(null);
      }}
      onDragEnd={() => {
        setDragFrom(null);
        setDragOver(null);
        // pointer already left (drop may end outside): hide unless pinned
        if (flex) scheduleHide();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        // button pattern: Enter AND Space both activate (WCAG 2.1.1) — but
        // never steal keys from the card's action-bar buttons (Task 96)
        if ((e.target as HTMLElement).closest('button')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          store.setCurrentPage(i);
        }
      }}
      aria-label={`Page ${i + 1} of ${pages.length}`}
    >
      <Thumb pdfDoc={pdfDoc} page={page} />
      <span className="thumbnail-page-num">{i + 1}</span>
      {/* Task 96 — per-card action bar: move up / move down / rotate / zoom /
          delete, mirroring the reference scan-manager UI (owner request). */}
      <div className="thumbnail-actions" onClick={(e) => e.stopPropagation()}>
        <button
          className="mini-btn"
          title="Move up"
          aria-label={`Move page ${i + 1} up`}
          disabled={i === 0}
          onClick={() => store.reorderPages(i, i - 1)}
        >
          <ArrowUp size={12} />
        </button>
        <button
          className="mini-btn"
          title="Move down"
          aria-label={`Move page ${i + 1} down`}
          disabled={i === pages.length - 1}
          onClick={() => store.reorderPages(i, i + 1)}
        >
          <ArrowDown size={12} />
        </button>
        <button
          className="mini-btn"
          title="Rotate clockwise"
          aria-label={`Rotate page ${i + 1}`}
          onClick={() => store.rotatePage(i, 'cw')}
        >
          <RotateCw size={12} />
        </button>
        <button
          className="mini-btn"
          title="Zoom — large preview"
          aria-label={`Preview page ${i + 1}`}
          onClick={() => {
            store.setCurrentPage(i);
            setPreviewIndex(i);
          }}
        >
          <ZoomIn size={12} />
        </button>
        <button
          className="mini-btn danger"
          title="Delete page"
          aria-label={`Delete page ${i + 1}`}
          disabled={pages.length <= 1}
          onClick={() => store.deletePage(i)}
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  ));

  const preview =
    previewIndex !== null && pdfDoc && pages[previewIndex] ? (
      <PagePreview
        pdfDoc={pdfDoc}
        page={pages[previewIndex]}
        pos={previewIndex}
        total={pages.length}
        onClose={() => setPreviewIndex(null)}
        onNav={(delta) => {
          const next = Math.min(pages.length - 1, Math.max(0, previewIndex + delta));
          setPreviewIndex(next);
          store.setCurrentPage(next);
        }}
      />
    ) : null;

  // ---- classic (pinned) mode: plain in-flow sidebar ----
  if (!flex) {
    if (!sidebarOpen) return null;
    return (
      <>
        <aside className="thumbnail-sidebar pe-scroll" aria-label="Page thumbnails">
          {cards}
        </aside>
        {preview}
      </>
    );
  }

  // ---- flex mode: hidden by default, edge-triggered overlay ----
  const revealed = hoverOpen || sidebarOpen;

  const onEdgeEnter = (e: React.PointerEvent) => {
    reveal();
    // touch/pen have no hover: a tap must PIN, otherwise the synthetic
    // pointerleave (fired right after pointerup) would slam it shut again
    if (e.pointerType !== 'mouse') store.setSidebarOpen(true);
  };

  const unpinAndHide = () => {
    setHoverOpen(false);
    if (sidebarOpen) store.setSidebarOpen(false);
  };

  return (
    <>
      <div
        className={`sidebar-edge-trigger ${revealed ? 'suppressed' : ''}`}
        onPointerEnter={onEdgeEnter}
        onFocus={reveal}
        onClick={() => {
          // click (or keyboard Enter/Space, or a touch tap) = pin open;
          // pure mouse hover = temporary peek
          reveal();
          store.setSidebarOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            store.setSidebarOpen(true);
          }
        }}
        role="button"
        tabIndex={revealed ? -1 : 0}
        aria-label="Show page panel"
        aria-hidden={revealed}
        title="Page panel — hover to peek; pin it from the panel header (⌷) or press P"
      />

      <aside
        className={`thumbnail-sidebar pe-scroll flex-overlay ${revealed ? 'revealed' : ''}`}
        aria-label="Page thumbnails"
        aria-hidden={!revealed}
        inert={!revealed}
        onPointerEnter={reveal}
        onPointerLeave={scheduleHide}
      >
        <div className="sidebar-head">
          <span>Pages</span>
          <span className="sidebar-head-actions">
            <button
              className="mini-btn"
              title={sidebarOpen ? 'Unpin — auto-hide when the pointer leaves' : 'Pin open'}
              aria-pressed={sidebarOpen}
              onClick={() => (sidebarOpen ? store.setSidebarOpen(false) : store.setSidebarOpen(true))}
            >
              {sidebarOpen ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
            <button className="mini-btn" title="Hide panel" onClick={unpinAndHide}>
              <X size={14} />
            </button>
          </span>
        </div>
        {cards}
      </aside>
      {preview}
    </>
  );
}
