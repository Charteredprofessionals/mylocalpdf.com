'use client';

// Shared primitives for the per-tab toolbar modules (split from Toolbars.tsx,
// tech-debt #4): the portal-based Dropdown, the ColorPicker swatch and the
// ToolbarProps contract handed to EditToolbar.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';

const MENU_GAP = 6;

/**
 * Toolbar disclosure/popover panel (U-09).
 *
 * Rendered through a portal to document.body with position:fixed — the toolbar
 * row uses overflow-x:auto (which forces overflow-y to clip too), so an
 * in-flow panel gets cut off behind the workspace. The portalled panel
 * flips upward when there is no room below, clamps to the window edges,
 * follows its trigger on scroll/resize, closes on Escape / outside click.
 *
 * ARIA: a plain disclosure pattern — the trigger carries aria-expanded +
 * aria-controls, the panel is a labelled group. The old role="menu" /
 * aria-haspopup="menu" markup promised menu semantics (menuitem roles,
 * arrow-key navigation) that plain-button children never delivered, and
 * forced form inputs like the crop panel inside a menu container.
 */
export function Dropdown({
  label,
  icon,
  active,
  children,
  disabled,
}: {
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const reposition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn || !btn.isConnected) {
      setOpen(false);
      return;
    }
    const r = btn.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
      setOpen(false);
      return;
    }
    const panel = panelRef.current;
    const panelW = panel?.offsetWidth ?? 180;
    const panelH = panel?.offsetHeight ?? 150;
    const spaceBelow = window.innerHeight - r.bottom;
    const up = spaceBelow < panelH + MENU_GAP + 8 && r.top > panelH + MENU_GAP;
    const top = up ? r.top - MENU_GAP - panelH : r.bottom + MENU_GAP;
    setAnchor({
      top: Math.max(8, Math.min(top, window.innerHeight - panelH - 8)),
      left: Math.max(8, Math.min(r.left, window.innerWidth - panelW - 8)),
    });
  }, []);

  // Position on open — runs after the portal DOM is mounted, before paint,
  // so the first visible frame is already anchored correctly. (anchor is left
  // stale while closed on purpose: it is invisible and recomputed on reopen.)
  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, reposition]);

  // Keep the panel glued to its trigger while open. A ResizeObserver also
  // re-anchors when the panel's own height changes (dynamic panel content),
  // which plain scroll/resize listeners cannot see.
  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => reposition();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    document.addEventListener('keydown', onKey);
    const ro = panelRef.current ? new ResizeObserver(onScrollOrResize) : null;
    if (panelRef.current && ro) ro.observe(panelRef.current);
    return () => {
      document.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('keydown', onKey);
      ro?.disconnect();
    };
  }, [open, reposition]);

  // Outside-close must treat the portalled panel as "inside".
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t)) return;
      if (panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div style={{ position: 'relative' }} ref={wrapRef}>
      <button
        ref={btnRef}
        className={`tool-btn ${active ? 'active' : ''}`}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        {icon} {label} <ChevronDown size={12} className="chev" />
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            className="tool-dropdown portalized"
            role="group"
            aria-label={`${label} options`}
            style={anchor ? { top: anchor.top, left: anchor.left } : { visibility: 'hidden' }}
          >
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ColorPicker({
  value,
  onChange,
  title,
}: {
  value: string;
  onChange: (v: string) => void;
  title: string;
}) {
  return (
    <label
      className="color-swatch"
      title={title}
      style={{ background: value === 'transparent' ? 'var(--btn-bg)' : value }}
    >
      <input
        type="color"
        value={value === 'transparent' ? '#ffffff' : value}
        onChange={(e) => onChange(e.target.value)}
        style={{ opacity: value === 'transparent' ? 0 : 1, display: 'block' }}
        aria-label={title}
      />
    </label>
  );
}

export interface ToolbarProps {
  onPickImage: () => void;
}
