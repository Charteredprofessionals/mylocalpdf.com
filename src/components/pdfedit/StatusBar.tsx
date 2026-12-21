'use client';

// StatusBar + Toast. Spec: docs/APP_TSX_STRUCTURE.md §3.8, §3.11

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { useAppStore } from '@/state/store';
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

  return (
    <footer className="status-bar" role="status">
      <span className="status-item" title={fileName}>{fileName || 'No document'}</span>
      <span className="status-item">
        Page {pages.length ? currentPageIndex + 1 : 0}/{pages.length}
      </span>
      {page && (
        <span className="status-item">
          {Math.round(page.width)} × {Math.round(page.height)} pt
        </span>
      )}
      <span className="status-item">Zoom {Math.round(zoom * 100)}%</span>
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
