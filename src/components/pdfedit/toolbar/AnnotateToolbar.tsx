'use client';

// Annotate tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import {
  Cloud,
  Eraser,
  Highlighter,
  MessageSquareQuote,
  MousePointer2,
  NotebookPen,
  Paintbrush,
  Spline,
  Strikethrough,
  Underline as UnderlineIcon,
  Waves,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { ColorPicker } from './shared';

export function AnnotateToolbar() {
  const { activeTool, defaults } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="Annotate tools">
      <div className="toolbar-group">
        <button
          className={`tool-btn ${activeTool === 'select' ? 'active' : ''}`}
          onClick={() => store.setTool('select')}
        >
          <MousePointer2 size={15} /> Select
        </button>
        <button
          className={`tool-btn ${activeTool === 'sticky' ? 'active' : ''}`}
          onClick={() => store.setTool('sticky')}
        >
          <NotebookPen size={15} /> Sticky note
        </button>
        <button
          className={`tool-btn ${activeTool === 'callout' ? 'active' : ''}`}
          onClick={() => store.setTool('callout')}
          title="Text callout — drag the box, then drag the round tip/elbow handles to point at content"
        >
          <MessageSquareQuote size={15} /> Callout
        </button>
      </div>
      <div className="toolbar-group">
        <button
          className={`tool-btn ${activeTool === 'hltext' ? 'active' : ''}`}
          onClick={() => store.setTool('hltext')}
          title="Highlight text — drag across text; bars snap to each line"
        >
          <Highlighter size={15} /> Highlight text
        </button>
        <button
          className={`tool-btn ${activeTool === 'underline' ? 'active' : ''}`}
          onClick={() => store.setTool('underline')}
        >
          <UnderlineIcon size={15} /> Underline
        </button>
        <button
          className={`tool-btn ${activeTool === 'strikethrough' ? 'active' : ''}`}
          onClick={() => store.setTool('strikethrough')}
        >
          <Strikethrough size={15} /> Strikeout
        </button>
        <button
          className={`tool-btn ${activeTool === 'squiggle' ? 'active' : ''}`}
          onClick={() => store.setTool('squiggle')}
          title="Squiggle — wavy underline that snaps to text lines"
        >
          <Waves size={15} /> Squiggle
        </button>
        <button
          className={`tool-btn ${activeTool === 'highlight' ? 'active' : ''}`}
          onClick={() => store.setTool('highlight')}
          title="Freehand highlighter (draw over anything)"
        >
          <Highlighter size={15} /> Marker
        </button>
        <button
          className={`tool-btn ${activeTool === 'draw' ? 'active' : ''}`}
          onClick={() => store.setTool('draw')}
        >
          <Spline size={15} /> Pen
        </button>
        {/* Revision cloud — the shape system carries it (ShapeType 'cloud');
            exposed here next to the freehand tools like Drawboard's cloud. */}
        <button
          className={`tool-btn ${activeTool === 'shape' && defaults.shapeType === 'cloud' ? 'active' : ''}`}
          onClick={() => {
            store.setDefaults({ shapeType: 'cloud' });
            store.setTool('shape');
          }}
          title="Revision cloud — drag a box around the changed region; arcs bow toward the center (construction-drawing markup)"
        >
          <Cloud size={15} /> Cloud
        </button>
        <button
          className={`tool-btn ${activeTool === 'eraser' ? 'active' : ''}`}
          onClick={() => store.setTool('eraser')}
        >
          <Eraser size={15} /> Eraser
        </button>
        {/* Raster/pixel content eraser — AFTER the ink Eraser on purpose: the
            two are easy to confuse. 'Eraser' splits pen ink (eraseInkPass);
            this one paints opaque white over page content (Sejda-style). */}
        <button
          className={`tool-btn ${activeTool === 'contenteraser' ? 'active' : ''}`}
          onClick={() => store.setTool('contenteraser')}
          title="Content eraser — paint opaque white over page content to hide it (raster-level; exports as white paint)"
        >
          <Paintbrush size={15} /> Content eraser
        </button>
      </div>
      <div className="toolbar-group">
        {activeTool !== 'contenteraser' && (
          <ColorPicker
            value={activeTool === 'hltext' ? defaults.highlightColor : activeTool === 'draw' || activeTool === 'highlight' ? defaults.drawingColor : defaults.markupColor}
            onChange={(v) =>
              store.setDefaults(
                activeTool === 'hltext'
                  ? { highlightColor: v }
                  : activeTool === 'draw' || activeTool === 'highlight'
                    ? { drawingColor: v }
                    : { markupColor: v },
              )
            }
            title="Annotation color"
          />
        )}
        {(activeTool === 'draw' || activeTool === 'highlight') && (
          <>
            <label className="tool-label">Width</label>
            <input
              type="range"
              // U-05 — bound to the real defaults.drawingStrokeWidth (the
              // pinned 16 lied): the engine draws with that value, clamped to
              // ≥10 for the highlighter (useInkTools). Band matches the ink
              // toolbar's sizes (PEN_SIZES 1-20, HIGHLIGHT_SIZES 10-24).
              min={activeTool === 'highlight' ? 10 : 1}
              max={activeTool === 'highlight' ? 24 : 20}
              value={activeTool === 'highlight' ? Math.max(10, defaults.drawingStrokeWidth) : defaults.drawingStrokeWidth}
              onChange={(e) => store.setDefaults({ drawingStrokeWidth: Number(e.target.value) })}
              style={{ accentColor: 'var(--accent)' }}
              aria-label="Stroke width"
            />
            <span className="tool-label">{defaults.drawingStrokeWidth}pt</span>
          </>
        )}
        {activeTool === 'contenteraser' && (
          <>
            <label className="tool-label">Brush</label>
            <input
              type="range"
              min={4}
              max={64}
              value={defaults.eraserBrush}
              onChange={(e) => store.setDefaults({ eraserBrush: Number(e.target.value) })}
              style={{ accentColor: 'var(--accent)' }}
              aria-label="Content eraser brush size"
            />
            <span className="tool-label">{defaults.eraserBrush}pt</span>
          </>
        )}
      </div>
    </div>
  );
}
