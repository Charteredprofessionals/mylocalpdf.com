'use client';

// Drawboard-style floating ink toolbar — appears over the workspace while a
// pen / highlighter / eraser tool is active (modeled on the Drawboard PDF
// property bar): tool chips, stroke-style chips, quick color swatches with a
// custom picker, and a size dropdown. Every control writes through
// store.setDefaults so the choice persists (zustand persist) and applies to
// the NEXT stroke as well as the selected one.

import { Highlighter, Eraser, Pen } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import type { InkStyle } from '@/state/types';

const PEN_COLORS = ['#111111', '#ef4444', '#2563eb', '#16a34a', '#9333ea', '#f97316'];
const HIGHLIGHT_COLORS = ['#fde047', '#86efac', '#f9a8d4', '#93c5fd', '#fdba74', '#c4b5fd'];
const PEN_SIZES = [1, 2, 2.5, 3, 5, 8, 12, 16, 20];
const HIGHLIGHT_SIZES = [10, 14, 16, 20, 24];
const ERASER_SIZES = [8, 12, 16, 24, 32];

/** Small inline SVG previews for the three stroke styles (matches engine/ink.ts). */
function StyleChip({ style, active, onClick }: { style: InkStyle; active: boolean; onClick: () => void }) {
  const label = style === 'solid' ? 'Solid' : style === 'dashed' ? 'Dashed' : 'Wavy';
  return (
    <button
      className={`ink-chip ${active ? 'active' : ''}`}
      onClick={onClick}
      title={`${label} stroke`}
      aria-label={`${label} stroke style`}
      aria-pressed={active}
      data-testid={`ink-style-${style}`}
    >
      <svg width="26" height="12" viewBox="0 0 26 12" aria-hidden>
        {style === 'solid' && <line x1="2" y1="6" x2="24" y2="6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}
        {style === 'dashed' && (
          <>
            <line x1="2" y1="6" x2="8" y2="6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="11" y1="6" x2="17" y2="6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="20" y1="6" x2="24" y2="6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </>
        )}
        {style === 'wavy' && (
          <path
            d="M2 6 Q 5 1.5, 8 6 T 14 6 T 20 6 T 25 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        )}
      </svg>
    </button>
  );
}

export function InkToolbar() {
  const { activeTool, defaults } = useAppStore();
  if (activeTool !== 'draw' && activeTool !== 'highlight' && activeTool !== 'eraser') return null;

  const isPen = activeTool === 'draw';
  const isHl = activeTool === 'highlight';
  const isEraser = activeTool === 'eraser';
  const colors = isHl ? HIGHLIGHT_COLORS : PEN_COLORS;
  const sizes = isHl ? HIGHLIGHT_SIZES : isEraser ? ERASER_SIZES : PEN_SIZES;
  const currentColor = isHl ? defaults.highlightColor : defaults.drawingColor;
  // U-05 — the size control must reflect and change the REAL stroke width.
  // The highlighter used to lie with a pinned 14; it draws with
  // defaults.drawingStrokeWidth clamped to ≥10 by the engine (useInkTools),
  // so show the clamped value — pen shows the state directly.
  const currentSize = isEraser
    ? defaults.eraserSize
    : isHl
      ? Math.max(10, defaults.drawingStrokeWidth)
      : defaults.drawingStrokeWidth;

  return (
    <div className="ink-toolbar" data-testid="ink-toolbar" role="toolbar" aria-label="Ink tools">
      {/* tool chips — switch between pen / highlighter / eraser */}
      <div className="ink-chip-group">
        <button
          className={`ink-chip ${isPen ? 'active' : ''}`}
          onClick={() => store.setTool('draw')}
          title="Pen"
          aria-label="Pen tool"
          aria-pressed={isPen}
        >
          <Pen size={14} />
        </button>
        <button
          className={`ink-chip ${isHl ? 'active' : ''}`}
          onClick={() => store.setTool('highlight')}
          title="Highlighter"
          aria-label="Highlighter tool"
          aria-pressed={isHl}
        >
          <Highlighter size={14} />
        </button>
        <button
          className={`ink-chip ${isEraser ? 'active' : ''}`}
          onClick={() => store.setTool('eraser')}
          title="Eraser"
          aria-label="Eraser tool"
          aria-pressed={isEraser}
        >
          <Eraser size={14} />
        </button>
      </div>

      <span className="ink-sep" />

      {/* stroke style (pen only — highlighter/eraser have one look) */}
      {isPen && (
        <>
          <div className="ink-chip-group">
            {(['solid', 'dashed', 'wavy'] as InkStyle[]).map((st) => (
              <StyleChip
                key={st}
                style={st}
                active={(defaults.drawingStyle ?? 'solid') === st}
                onClick={() => store.setDefaults({ drawingStyle: st })}
              />
            ))}
          </div>
          <span className="ink-sep" />
        </>
      )}

      {/* quick color swatches + custom picker */}
      {!isEraser && (
        <>
          <div className="ink-swatches" role="group" aria-label="Stroke colors">
            {colors.map((c) => (
              <button
                key={c}
                className={`ink-swatch ${currentColor.toLowerCase() === c ? 'active' : ''}`}
                style={{ background: c }}
                onClick={() => store.setDefaults(isHl ? { highlightColor: c } : { drawingColor: c })}
                title={c}
                aria-label={`Stroke color ${c}`}
                data-testid={`ink-swatch-${c.replace("#", "")}`}
              />
            ))}
          </div>
          <input
            type="color"
            className="ink-custom-color"
            value={currentColor}
            onChange={(e) => store.setDefaults(isHl ? { highlightColor: e.target.value } : { drawingColor: e.target.value })}
            aria-label="Custom stroke color"
            title="Custom color"
          />
          <span className="ink-sep" />
        </>
      )}

      {/* size */}
      <label className="ink-size-label" htmlFor="ink-size-select">Size</label>
      <select
        id="ink-size-select"
        data-testid="ink-size-select"
        className="pe-input ink-size-select"
        value={String(currentSize)}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (isEraser) store.setDefaults({ eraserSize: v });
          else store.setDefaults({ drawingStrokeWidth: v });
        }}
      >
        {sizes.includes(currentSize) ? null : <option value={String(currentSize)}>{currentSize}pt</option>}
        {sizes.map((s) => (
          <option key={s} value={String(s)}>{s}pt</option>
        ))}
      </select>
    </div>
  );
}
