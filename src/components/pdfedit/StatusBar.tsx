'use client';

// StatusBar + Toast. Spec: docs/APP_TSX_STRUCTURE.md §3.8, §3.11
// Task 92: the status bar is the CANONICAL home of page navigation and zoom
// (previously split between the read-only display here and the viewport page
// bar): ‹ N of M › with the editable jump input, − % +, Fit width and 1:1 are
// live controls. The floating page pill in the viewport keeps only the
// per-page ops (insert blank / delete / rotate).

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, Minus, Plus } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { getCursor, subscribeCursor } from '@/state/cursorStore';
import type { ToolType } from '@/state/types';

const TOOL_LABELS: Record<ToolType, string> = {
  select: 'Select',
  text: 'Text',
  edittext: 'Edit existing text',
  shape: 'Shape',
  draw: 'Pen',
  highlight: 'Highlighter',
  eraser: 'Eraser',
  contenteraser: 'Content eraser',
  underline: 'Underline',
  strikethrough: 'Strikeout',
  hltext: 'Highlight text',
  squiggle: 'Squiggle',
  callout: 'Callout',
  stamp: 'Stamp',
  whiteout: 'Whiteout',
  redact: 'Redact',
  crop: 'Crop',
  image: 'Image',
  signature: 'Signature',
  link: 'Link',
  formfield: 'Form field',
  sticky: 'Sticky note',
};

/** Editable direct page-number jump (task 83, moved to the status bar by
 *  Task 92): the indicator's page number is a live input — type any page
 *  number, Enter jumps (store clamps into range), Escape reverts. Digits-only,
 *  select-on-focus; the input target is excluded from every global keyboard
 *  handler (typing guards + arrow page-flip), so typing here never flips
 *  pages or triggers shortcuts. */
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

export function StatusBar() {
  const {
    pages, currentPageIndex, zoom, activeTool, fileName, lastSavedAt, backgroundTask, defaults,
  } = useAppStore();
  const cursor = useSyncExternalStore(subscribeCursor, getCursor, getCursor);
  const page = pages[currentPageIndex];
  const time = lastSavedAt ? new Date(lastSavedAt).toLocaleTimeString() : null;
  // Revision cloud is a ShapeType, not a ToolType — surface it in the tool
  // readout when the shape tool carries it (no 'cloud' key exists in
  // TOOL_LABELS, which is Record<ToolType, string>).
  const toolLabel =
    activeTool === 'shape' && defaults.shapeType === 'cloud'
      ? 'Revision cloud'
      : TOOL_LABELS[activeTool];
  const hasPages = pages.length > 0;

  return (
    <footer className="status-bar" role="status">
      <span className="status-item" title={fileName}>{fileName || 'No document'}</span>
      <span className="status-nav">
        <button
          className="status-btn"
          onClick={() => store.setCurrentPage(currentPageIndex - 1)}
          disabled={!hasPages || currentPageIndex <= 0}
          aria-label="Previous page"
        >
          <ChevronLeft size={14} />
        </button>
        <span className="page-indicator">
          {hasPages ? (
            <PageJumpInput current={currentPageIndex + 1} total={pages.length} />
          ) : (
            'Page 0 of 0'
          )}
        </span>
        <button
          className="status-btn"
          onClick={() => store.setCurrentPage(currentPageIndex + 1)}
          disabled={!hasPages || currentPageIndex >= pages.length - 1}
          aria-label="Next page"
        >
          <ChevronRight size={14} />
        </button>
      </span>
      <span className="status-nav">
        <button className="status-btn" onClick={store.zoomOut} disabled={!hasPages} aria-label="Zoom out">
          <Minus size={14} />
        </button>
        {/* Canonical zoom display (no-repeat mandate — Task 92 moved it here
            from the viewport page bar); polite-live so zoom announcements
            survive the relocation. */}
        <span className="zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button className="status-btn" onClick={store.zoomIn} disabled={!hasPages} aria-label="Zoom in">
          <Plus size={14} />
        </button>
        <button
          className="status-btn wide"
          onClick={() => store.fitWidth(window.innerWidth - 260)}
          disabled={!hasPages}
          aria-label="Fit width"
          title="Fit width"
        >
          Fit
        </button>
        <button
          className="status-btn wide"
          onClick={() => store.setZoom(1)}
          disabled={!hasPages}
          aria-label="Actual size (Ctrl+0)"
          title="Actual size (Ctrl+0)"
        >
          1:1
        </button>
      </span>
      {page && (
        <span className="status-item">
          {Math.round(page.width)} × {Math.round(page.height)} pt
        </span>
      )}
      <span className="status-item">Tool: {toolLabel}</span>
      <span className="status-item">
        {cursor.active ? `X ${cursor.x.toFixed(0)} · Y ${cursor.y.toFixed(0)} pt` : '—'}
      </span>
      <span className="spacer" />
      {backgroundTask && (
        <span className="status-task">
          <Loader2 size={12} className="pe-spinner" />
          {backgroundTask.label}
          <span className="task-progress">
            <div style={{ width: backgroundTask.progress < 0 ? '40%' : `${Math.round(backgroundTask.progress * 100)}%` }} />
          </span>
        </span>
      )}
      {time && <span className="status-item">Saved {time}</span>}
    </footer>
  );
}

export function Toast() {
  const { toast } = useAppStore();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!toast) return;
    // start hidden for one frame so the CSS animation re-triggers per toast
    const raf = requestAnimationFrame(() => setVisible(true));
    const t = setTimeout(() => setVisible(false), 2600);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [toast]);

  if (!toast) return null;
  if (!visible) return null;
  // Task 90: the icon must match the message's semantics — guidance/warning
  // toasts ("scanned pages need OCR first") used to render a green success
  // check, telling users the opposite of what the text said.
  const kind = toast.kind ?? 'success';
  const Icon = kind === 'warn' ? AlertTriangle : kind === 'info' ? Info : CheckCircle2;
  const color =
    kind === 'warn' ? 'var(--warning, #f59e0b)' : kind === 'info' ? 'var(--accent, #3b82f6)' : 'var(--success)';
  return (
    <div key={toast.at} className="toast-notification" role="status" aria-live="polite" data-toast-kind={kind}>
      <Icon size={17} style={{ color }} />
      <span>{toast.message}</span>
    </div>
  );
}
