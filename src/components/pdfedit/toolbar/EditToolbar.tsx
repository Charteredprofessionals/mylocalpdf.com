'use client';

// Edit tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import {
  ArrowUpRight,
  CheckSquare,
  Circle,
  Cloud,
  Copy,
  Crop,
  FileImage,
  LayoutPanelTop,
  Link2,
  MousePointer2,
  NotebookPen,
  Pentagon,
  Signature,
  Spline,
  Square,
  Stamp,
  TrendingUp,
  Trash2,
  Type,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { STAMP_PRESETS, type ShapeType, type StampPreset } from '@/state/types';
import { ColorPicker, Dropdown, type ToolbarProps } from './shared';

const SHAPES: Array<{ id: ShapeType; label: string; icon: React.ReactNode }> = [
  { id: 'rectangle', label: 'Rectangle', icon: <Square size={13} /> },
  { id: 'ellipse', label: 'Ellipse', icon: <Circle size={13} /> },
  { id: 'line', label: 'Line', icon: <Spline size={13} /> },
  { id: 'arrow', label: 'Arrow', icon: <ArrowUpRight size={13} /> },
  { id: 'polyline', label: 'Polyline — click points, Enter/double-click ends', icon: <TrendingUp size={13} /> },
  { id: 'polygon', label: 'Polygon — click points, click first point to close', icon: <Pentagon size={13} /> },
  { id: 'cloud', label: 'Revision cloud — drag a box around the changed region', icon: <Cloud size={13} /> },
];

export function EditToolbar({ onPickImage }: ToolbarProps) {
  const { activeTool, defaults, selectedAnnotationId } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="Edit tools">
      <div className="toolbar-group">
        <button
          className={`tool-btn ${activeTool === 'select' ? 'active' : ''}`}
          onClick={() => store.setTool('select')}
        >
          <MousePointer2 size={15} /> Select
        </button>
      </div>
      <div className="toolbar-group">
        <button
          className={`tool-btn ${activeTool === 'text' ? 'active' : ''}`}
          onClick={() => store.setTool('text')}
          title="Add a new text box"
        >
          <Type size={15} /> Text
        </button>
        <button
          className={`tool-btn ${activeTool === 'edittext' ? 'active' : ''}`}
          onClick={() => store.setTool('edittext')}
          title="Edit existing text — click any text on the page to change or erase it"
        >
          <NotebookPen size={15} /> Edit text
        </button>
        <button className={`tool-btn ${activeTool === 'image' ? 'active' : ''}`} onClick={onPickImage}>
          <FileImage size={15} /> Image
        </button>
        <button className="tool-btn" onClick={() => store.openModal('signature')}>
          <Signature size={15} /> Sign
        </button>
        <button
          className={`tool-btn ${activeTool === 'link' ? 'active' : ''}`}
          onClick={() => store.setTool('link')}
        >
          <Link2 size={15} /> Link
        </button>
      </div>
      <div className="toolbar-group">
        <Dropdown
          label="Shapes"
          icon={<Square size={14} />}
          active={activeTool === 'shape'}
        >
          {(close) =>
            SHAPES.map((s) => (
              <button
                key={s.id}
                className={defaults.shapeType === s.id && activeTool === 'shape' ? 'active' : ''}
                onClick={() => {
                  store.setDefaults({ shapeType: s.id });
                  store.setTool('shape');
                  close();
                }}
              >
                {s.icon} {s.label}
              </button>
            ))
          }
        </Dropdown>
        {activeTool === 'shape' && (
          <button
            className={`tool-btn ${defaults.shapeDashed ? 'active' : ''}`}
            onClick={() => store.setDefaults({ shapeDashed: !defaults.shapeDashed })}
            title="Dashed border for new shapes (applies to rectangle, ellipse, line, arrow, polyline, polygon)"
            aria-pressed={defaults.shapeDashed}
          >
            <span
              style={{
                display: 'inline-block', width: 18, height: 0,
                borderTop: '2.5px dashed currentColor',
                marginRight: 4, verticalAlign: 'middle',
              }}
            />
            Dash
          </button>
        )}
        <Dropdown
          label="Stamps"
          icon={<Stamp size={14} />}
          active={activeTool === 'stamp'}
        >
          {(close) => (
            <>
              {STAMP_PRESETS.map((p) => (
                <button
                  key={p.id}
                  className={defaults.stampPreset === p.id && activeTool === 'stamp' ? 'active' : ''}
                  onClick={() => {
                    store.setDefaults({ stampPreset: p.id as StampPreset });
                    store.setTool('stamp');
                    close();
                  }}
                >
                  <Stamp size={13} style={{ color: p.color }} /> {p.label}
                </button>
              ))}
            </>
          )}
        </Dropdown>
        <Dropdown
          label="Forms"
          icon={<CheckSquare size={14} />}
          active={activeTool === 'formfield'}
        >
          {(close) => (
            <>
              {(['text', 'checkbox', 'dropdown'] as const).map((f) => (
                <button
                  key={f}
                  className={defaults.formFieldType === f ? 'active' : ''}
                  onClick={() => {
                    store.setDefaults({ formFieldType: f });
                    store.setTool('formfield');
                    close();
                  }}
                >
                  <CheckSquare size={13} /> {f === 'text' ? 'Text field' : f === 'checkbox' ? 'Checkbox' : 'Dropdown'}
                </button>
              ))}
            </>
          )}
        </Dropdown>
      </div>
      <div className="toolbar-group">
        <button
          className={`tool-btn ${activeTool === 'whiteout' ? 'active' : ''}`}
          onClick={() => store.setTool('whiteout')}
          title="Opaque whiteout — permanently covers content. Draw, then drag to move / handles to resize."
        >
          <Stamp size={15} /> Whiteout
        </button>
        {activeTool === 'whiteout' && (
          <ColorPicker
            value={defaults.whiteoutColor}
            onChange={(v) => store.setDefaults({ whiteoutColor: v })}
            title="Whiteout cover color"
          />
        )}
        <button
          className={`tool-btn ${activeTool === 'crop' ? 'active' : ''}`}
          onClick={() => store.setTool('crop')}
          title="Crop pages — drag a rect, then apply to this page or all pages"
        >
          <Crop size={15} /> Crop
        </button>
        <button className="tool-btn" onClick={() => store.openModal('headerfooter')} title="Header & footer with page numbers">
          <LayoutPanelTop size={15} /> Header &amp; footer
        </button>
      </div>
      <div className="toolbar-group">
        <ColorPicker
          value={defaults.textColor}
          onChange={(v) => store.setDefaults({ textColor: v })}
          title="Text color"
        />
        <select
          className="pe-select"
          value={defaults.textFontSize}
          onChange={(e) => store.setDefaults({ textFontSize: Number(e.target.value) })}
          aria-label="Font size"
          style={{ width: 52 }}
        >
          {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 48].map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </div>
      {selectedAnnotationId && (
        <div className="toolbar-group">
          <button className="tool-btn" onClick={() => store.duplicateAnnotation(selectedAnnotationId)}>
            <Copy size={14} /> Duplicate
          </button>
          <button className="tool-btn" onClick={() => store.deleteAnnotation(selectedAnnotationId)}>
            <Trash2 size={14} /> Delete
          </button>
        </div>
      )}
    </div>
  );
}
