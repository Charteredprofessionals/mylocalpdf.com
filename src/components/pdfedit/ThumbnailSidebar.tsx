'use client';

// ThumbnailSidebar — page cards with render, rotate/delete/insert actions and
// drag-and-drop reordering. Spec: docs/PRD.md §7, docs/ARCHITECTURE.md §8.
//
// Flex mode (prefs.sidebarFlex): the sidecar stays hidden and slides in as an
// overlay only when the pointer approaches the left edge of the workspace —
// "peek on proximity, auto-hide on leave". Hover state is deliberately LOCAL
// to this component: routing it through the store would emit app-wide on
// every pointer crossing. sidebarOpen is the "pinned open" escape hatch
// (trigger click, Pages toolbar button, P shortcut, in-panel pin/close).

import { memo, useEffect, useRef, useState } from 'react';
import { Pin, PinOff, Plus, RotateCcw, RotateCw, Trash2, X } from 'lucide-react';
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

export function ThumbnailSidebar() {
  const { pages, currentPageIndex, pdfDoc, sidebarOpen, prefs } = useAppStore();
  const flex = prefs.sidebarFlex;
  // hover-reveal state — intentionally component-local (see header comment)
  const [hoverOpen, setHoverOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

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
        // button pattern: Enter AND Space both activate (WCAG 2.1.1)
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          store.setCurrentPage(i);
        }
      }}
      aria-label={`Page ${i + 1} of ${pages.length}`}
    >
      <Thumb pdfDoc={pdfDoc} page={page} />
      <span className="thumbnail-page-num">{i + 1}</span>
      <div className="thumbnail-actions" onClick={(e) => e.stopPropagation()}>
        <button className="mini-btn" title="Rotate CCW" onClick={() => store.rotatePage(i, 'ccw')} aria-label={`Rotate page ${i + 1} counterclockwise`}>
          <RotateCcw size={13} />
        </button>
        <button className="mini-btn" title="Rotate CW" onClick={() => store.rotatePage(i, 'cw')} aria-label={`Rotate page ${i + 1} clockwise`}>
          <RotateCw size={13} />
        </button>
        <button className="mini-btn" title="Insert blank after" onClick={() => store.insertBlankPage(i)} aria-label={`Insert blank page after page ${i + 1}`}>
          <Plus size={13} />
        </button>
        <button className="mini-btn danger" title="Delete page" onClick={() => store.deletePage(i)} aria-label={`Delete page ${i + 1}`}>
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  ));

  // ---- classic (pinned) mode: plain in-flow sidebar ----
  if (!flex) {
    if (!sidebarOpen) return null;
    return (
      <aside className="thumbnail-sidebar pe-scroll" aria-label="Page thumbnails">
        {cards}
      </aside>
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
    </>
  );
}
