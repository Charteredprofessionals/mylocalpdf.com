'use client';

// Context-sensitive section toolbars. Spec: docs/WORKFLOW.md (ribbon layout).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Baseline,
  BookOpen,
  CheckSquare,
  ChevronDown,
  Circle,
  Cloud,
  Copy,
  Crop,
  Droplets,
  Eye,
  FileImage,
  FileOutput,
  FilePlus2,
  FileType2,
  Hash,
  HelpCircle,
  Highlighter,
  Eraser,
  Images,
  Info,
  LayoutPanelTop,
  Link2,
  Lock,
  Minus,
  MousePointer2,
  MessageSquareQuote,
  NotebookPen,
  Paintbrush,
  PanelLeft,
  Pentagon,
  Plus,
  ScanSearch,
  Scissors,
  ShieldCheck,
  Signature,
  Spline,
  Square,
  Stamp,
  Strikethrough,
  Trash2,
  TrendingUp,
  Type,
  Underline as UnderlineIcon,
  Unlock,
  Waves,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { STAMP_PRESETS, type ShapeType, type StampPreset, type ToolType } from '@/state/types';
import { CropMarginsPanel } from './CropMarginsPanel';
import { exportPagesToImages, extractAllTextToTxt, extractToMarkdown, extractToRtf, rebuildDecryptedCopy, convertToDocx, convertToEpub, checkPdfACompliance } from './exportActions';

const MENU_GAP = 6;

/**
 * Toolbar dropdown menu.
 *
 * Rendered through a portal to document.body with position:fixed — the toolbar
 * row uses overflow-x:auto (which forces overflow-y to clip too), so an
 * in-flow absolute menu gets cut off behind the workspace. The portalled menu
 * flips upward when there is no room below, clamps to the window edges,
 * follows its trigger on scroll/resize, closes on Escape / outside click.
 */
function Dropdown({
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
  const menuRef = useRef<HTMLDivElement>(null);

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
    const menu = menuRef.current;
    const menuW = menu?.offsetWidth ?? 180;
    const menuH = menu?.offsetHeight ?? 150;
    const spaceBelow = window.innerHeight - r.bottom;
    const up = spaceBelow < menuH + MENU_GAP + 8 && r.top > menuH + MENU_GAP;
    const top = up ? r.top - MENU_GAP - menuH : r.bottom + MENU_GAP;
    setAnchor({
      top: Math.max(8, Math.min(top, window.innerHeight - menuH - 8)),
      left: Math.max(8, Math.min(r.left, window.innerWidth - menuW - 8)),
    });
  }, []);

  // Position on open — runs after the portal DOM is mounted, before paint,
  // so the first visible frame is already anchored correctly. (anchor is left
  // stale while closed on purpose: it is invisible and recomputed on reopen.)
  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, reposition]);

  // Keep the menu glued to its trigger while open. A ResizeObserver also
  // re-anchors when the menu's own height changes (dynamic panel content),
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
    const ro = menuRef.current ? new ResizeObserver(onScrollOrResize) : null;
    if (menuRef.current && ro) ro.observe(menuRef.current);
    return () => {
      document.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('keydown', onKey);
      ro?.disconnect();
    };
  }, [open, reposition]);

  // Outside-close must treat the portalled menu as "inside".
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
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
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {icon} {label} <ChevronDown size={12} className="chev" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="tool-dropdown portalized"
            role="menu"
            style={anchor ? { top: anchor.top, left: anchor.left } : { visibility: 'hidden' }}
          >
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </div>
  );
}

function ColorPicker({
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

interface ToolbarProps {
  onPickImage: () => void;
}

/* ------------------------------- View ------------------------------- */

export function ViewToolbar() {
  const { zoom, viewMode, theme, sidebarOpen } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="View tools">
      <div className="toolbar-group">
        <button
          className={`tool-btn ${sidebarOpen ? 'active' : ''}`}
          onClick={store.toggleSidebar}
          title="Pin/unpin the page sidecar — in flex mode it stays hidden and peeks when the pointer nears the left edge (P)"
          aria-label="Toggle page sidecar"
        >
          <PanelLeft size={15} /> Pages
        </button>
        <button className="tool-btn" onClick={store.zoomOut} title="Zoom out (Ctrl+-)" aria-label="Zoom out">
          <Minus size={15} />
        </button>
        <span className="zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button className="tool-btn" onClick={store.zoomIn} title="Zoom in (Ctrl+=)" aria-label="Zoom in">
          <Plus size={15} />
        </button>
        <button
          className="tool-btn"
          onClick={() => store.fitWidth(window.innerWidth - 260)}
          title="Fit width"
        >
          <Eye size={15} /> Fit width
        </button>
        <button className="tool-btn" onClick={() => store.setZoom(1)} title="Actual size (Ctrl+0)">
          1:1
        </button>
      </div>
      <div className="toolbar-group">
        <button
          className={`tool-btn ${viewMode === 'single' ? 'active' : ''}`}
          onClick={() => store.setViewMode('single')}
        >
          Single page
        </button>
        <button
          className={`tool-btn ${viewMode === 'continuous' ? 'active' : ''}`}
          onClick={() => store.setViewMode('continuous')}
        >
          Continuous
        </button>
      </div>
      <div className="toolbar-group">
        <Dropdown label="Theme" icon={<Droplets size={14} />}>
          {(close) =>
            (['light', 'sepia', 'nordic', 'dark', 'oled'] as const).map((t) => (
              <button
                key={t}
                className={theme === t ? 'active' : ''}
                onClick={() => {
                  store.setTheme(t);
                  close();
                }}
              >
                <Droplets size={13} /> {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))
          }
        </Dropdown>
      </div>
    </div>
  );
}

/* ------------------------------- Edit ------------------------------- */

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

/* ----------------------------- Annotate ----------------------------- */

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
              min={1}
              max={activeTool === 'highlight' ? 24 : 10}
              value={activeTool === 'highlight' ? 16 : defaults.drawingStrokeWidth}
              onChange={(e) => store.setDefaults({ drawingStrokeWidth: Number(e.target.value) })}
              style={{ accentColor: 'var(--accent)' }}
              aria-label="Stroke width"
            />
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

/* ------------------------------ Protect ------------------------------ */

export function ProtectToolbar() {
  const { watermark, bates, headerFooter, activeTool, defaults } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="Protect tools">
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('signature')}>
          <Signature size={15} /> Sign
        </button>
        <button
          className={`tool-btn ${activeTool === 'redact' ? 'active' : ''}`}
          onClick={() => store.setTool('redact')}
          title="Redact — covers content with an opaque BLACK box. Drag a box to place it, drag the box to move it, drag the handles to resize."
        >
          <Stamp size={15} /> Redact
        </button>
        {activeTool === 'redact' && (
          <ColorPicker
            value={defaults.redactColor}
            onChange={(v) => store.setDefaults({ redactColor: v })}
            title="Redaction color"
          />
        )}
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('protect')} title="AES-256 password encryption">
          <Lock size={15} /> Protect
        </button>
        <button className="tool-btn" onClick={() => store.openModal('advancedocr')} title="Recognize scanned pages — burn an invisible, searchable text layer">
          <ScanSearch size={15} /> Advanced OCR
        </button>
        <button className="tool-btn" onClick={() => void rebuildDecryptedCopy()} title="Download a copy without a password (pages re-rendered as images)">
          <Unlock size={15} /> Rebuild decrypted
        </button>
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('watermark')}>
          <Droplets size={15} /> Watermark{watermark ? ' ✓' : ''}
        </button>
        <button className="tool-btn" onClick={() => store.openModal('bates')}>
          <Hash size={15} /> Bates{bates ? ' ✓' : ''}
        </button>
        <button className="tool-btn" onClick={() => store.openModal('headerfooter')}>
          <LayoutPanelTop size={15} /> Header/footer{headerFooter ? ' ✓' : ''}
        </button>
      </div>
      <span className="hint" style={{ marginLeft: 6 }}>
        Watermark, Bates &amp; header/footer apply losslessly on export; Protect creates an AES-256 encrypted copy.
      </span>
    </div>
  );
}

/* ------------------------------ Organize ------------------------------ */

export function OrganizeToolbar() {
  const { currentPageIndex, pages } = useAppStore();
  const hasCrop = pages.some((p) => p.crop);
  return (
    <div className="toolbar" role="toolbar" aria-label="Organize tools">
      {/* Rotation lives on the page bar (Viewport) and thumbnail hover actions —
          repeating it here duplicated the page-bar controls (user-reported). */}
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.insertBlankPage(currentPageIndex)}>
          <FilePlus2 size={15} /> Insert blank
        </button>
        <button className="tool-btn" onClick={() => store.deletePage(currentPageIndex)}>
          <Trash2 size={15} /> Delete page
        </button>
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('reorganizer')}>
          <Eye size={15} /> Organize pages
        </button>
        <button className="tool-btn" onClick={() => store.openModal('merge')}>
          <Images size={15} /> Merge PDF
        </button>
        <button className="tool-btn" onClick={() => store.openModal('split')} title="Split into multiple PDFs (zip)">
          <Scissors size={15} /> Split PDF
        </button>
        <button className="tool-btn" onClick={() => store.openModal('compress')} title="Reduce file size">
          <FileOutput size={15} /> Compress
        </button>
        <Dropdown label="Crop margins" icon={<Crop size={15} />} active={hasCrop}>
          {(close) => <CropMarginsPanel currentPageIndex={currentPageIndex} onDone={close} />}
        </Dropdown>
        {hasCrop && (
          <button className="tool-btn" onClick={() => store.clearAllCrops()} title="Remove crop from all pages">
            <Crop size={15} /> Reset crop
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- Export ------------------------------- */

export function ExportToolbar() {
  // No local "Save PDF" button here — the app-bar Save (and Ctrl+S) is the single
  // save action; this tab hosts export SETTINGS and conversion targets only.
  const { flattenForms, flattenAnnotations } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="Export tools">
      <div className="toolbar-group">
        <button className={`tool-btn ${flattenAnnotations ? 'active' : ''}`} onClick={() => store.setFlattenAnnotations(!flattenAnnotations)} title="Bake the original file's annotations into page content on save (Acrobat-style flatten). Default on.">
          <CheckSquare size={15} /> Flatten markups {flattenAnnotations ? '✓' : ''}
        </button>
        <button className={`tool-btn ${flattenForms ? 'active' : ''}`} onClick={() => store.setFlattenForms(!flattenForms)} title="Burn form fields into page content on save">
          <CheckSquare size={15} /> Flatten forms {flattenForms ? '✓' : ''}
        </button>
      </div>
      <div className="toolbar-group">
        <Dropdown
          label="Convert"
          icon={<FileOutput size={14} />}
        >
          {(close) => (
            <>
              <button onClick={() => { void exportPagesToImages('png'); close(); }}>
                <FileImage size={13} /> Page images — PNG (zip)
              </button>
              <button onClick={() => { void exportPagesToImages('jpeg'); close(); }}>
                <FileImage size={13} /> Page images — JPG (zip)
              </button>
              <button onClick={() => { void extractAllTextToTxt(); close(); }}>
                <Baseline size={13} /> Plain text (.txt)
              </button>
              <button onClick={() => { void extractToMarkdown(); close(); }}>
                <Baseline size={13} /> Markdown (.md)
              </button>
              <button onClick={() => { void extractToRtf(); close(); }}>
                <Baseline size={13} /> Rich text (.rtf)
              </button>
              <button onClick={() => { void convertToDocx(); close(); }}>
                <FileType2 size={13} /> Word document (.docx)
              </button>
              <button onClick={() => { void convertToEpub(); close(); }}>
                <BookOpen size={13} /> EPUB e-book (.epub)
              </button>
              <button onClick={() => { void checkPdfACompliance(); close(); }}>
                <ShieldCheck size={13} /> PDF/A preflight…
              </button>
              <button
                className="fmt-menu-info"
                onClick={() => { store.openModal('formats'); close(); }}
              >
                <HelpCircle size={13} /> Supported formats…
              </button>
            </>
          )}
        </Dropdown>
        <button className="tool-btn" onClick={() => store.openModal('extractimages')} title="Pull embedded photos/logos out of the file">
          <Images size={15} /> Extract images
        </button>
        <button className="tool-btn" onClick={() => store.openModal('compress')}>
          <FileOutput size={15} /> Compress
        </button>
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('imagetopdf')}>
          <Images size={15} /> Image → PDF
        </button>
        <button className="tool-btn" onClick={() => store.openModal('formats')} title="What this browser can convert — honest capability list">
          <Info size={15} /> Formats
        </button>
      </div>
      <span className="hint" style={{ marginLeft: 6 }}>
        Vector-preserving export via pdf-lib — ISO 32000-1 compliant.
      </span>
    </div>
  );
}

export type { ToolType };
