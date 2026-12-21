// PdfEditor — core type definitions
// Spec: docs/data-model.md, docs/specs/schema.md

export type Rotation = 0 | 90 | 180 | 270;

export interface CropRect {
  x: number; // display space (top-left origin, y-down), like annotations
  y: number;
  width: number;
  height: number;
}

export interface PageInfo {
  index: number; // current position in pages array
  originalIndex: number; // immutable source position in original PDF
  width: number; // un-rotated logical width (PDF user units, 72dpi)
  height: number;
  rotation: Rotation; // user-applied display rotation
  baseRotation: Rotation; // /Rotate baked into the source page (0 for blank pages)
  isBlank: boolean; // true for pages created inside the editor
  crop?: CropRect; // user crop, display space; applied as /CropBox on export
  /** Bug-Hunt A3 — user-space origin of the visible area (CropBox/MediaBox
   *  lower-left). Non-zero on prepress/cropped pages; every display→user
   *  mapping at export must translate by it. 0 for editor-created pages. */
  viewX?: number;
  viewY?: number;
}

export type ToolType =
  | 'select'
  | 'text'
  | 'edittext'
  | 'shape'
  | 'draw'
  | 'highlight'
  | 'eraser'
  | 'contenteraser'
  | 'underline'
  | 'strikethrough'
  | 'hltext'
  | 'squiggle'
  | 'callout'
  | 'stamp'
  | 'whiteout'
  | 'redact'
  | 'crop'
  | 'image'
  | 'signature'
  | 'link'
  | 'formfield'
  | 'sticky';

/** 'cloud' = revision cloud — a closed polygon whose every edge is a run of
 *  arcs bulging toward the shape center (construction-drawing markup). */
export type ShapeType = 'rectangle' | 'ellipse' | 'line' | 'arrow' | 'polyline' | 'polygon' | 'cloud';
export type AnnotateType = 'highlight' | 'underline' | 'strikethrough' | 'pen';
/** Drawboard-style review-tab text markups (snap to detected text lines). */
export type MarkupStyle = 'underline' | 'strikethrough' | 'squiggle' | 'highlight';
/** Stamp badge presets (Insert tab, Drawboard-style dynamic stamps). */
export type StampPreset = 'approved' | 'draft' | 'confidential' | 'verified' | 'final' | 'received';
/** Drawboard-style pen stroke styles (solid = default, backward-compatible). */
export type InkStyle = 'solid' | 'dashed' | 'wavy';
export type FormFieldType = 'text' | 'checkbox' | 'dropdown';
export type FontFamilyKey =
  // named — Properties → text (Sans-Serif: Clean & Modern / Serif: Classic)
  | 'calibri' | 'arial' | 'helvetica' | 'verdana'
  | 'times' | 'georgia'
  // generic buckets (legacy defaults; kept for backward compatibility)
  | 'inter' | 'serif' | 'mono' | 'cursive';
export type TextAlign = 'left' | 'center' | 'right';
export type WorkflowSection =
  | 'home'
  | 'view'
  | 'edit'
  | 'annotate'
  | 'protect'
  | 'organize'
  | 'export';
export type ThemeName = 'light' | 'sepia' | 'nordic' | 'dark' | 'oled';

export interface AnnotationBase {
  id: string;
  pageIndex: number; // index into pages array (current sequence)
  x: number; // display-space, top-left origin, PDF user units
  y: number;
  width: number;
  height: number;
  /**
   * Provenance tag — 'textedit' marks the whiteout cover + replacement text
   * pair created by the Edit Text tool (useTextTools.commitTextEdit). Pages
   * carrying ANY such annotation are RASTERIZED ("burned") on export: the
   * saved page becomes a full-page image so the edit is WYSIWYG in every
   * viewer and the original glyphs are gone (user request 2026-10-29 — see
   * pdfExporter burn pass). Absent for every other tool.
   */
  origin?: 'textedit';
}

export interface TextAnnotation extends AnnotationBase {
  type: 'text';
  text: string;
  fontSize: number;
  fontFamily: FontFamilyKey;
  color: string;
  bold: boolean;
  italic: boolean;
  align: TextAlign;
}

export interface ShapeAnnotation extends AnnotationBase {
  type: 'shape';
  shape: ShapeType;
  strokeColor: string;
  strokeWidth: number;
  fillColor: string; // 'transparent' allowed
  opacity: number;
  /** Dashed border toggle (Drawboard parity instead of revision clouds). */
  dashed?: boolean;
  /** Revision-cloud bump density: 1 = auto (edge/6 clamped to 6–20 pt);
   *  0.5–2.5 — higher = smaller, more bumps (denser), lower = larger, fewer. */
  bumpDensity?: number;
  /** polyline/polygon vertices — absolute display space (page top-left origin).
   *  x/y/width/height hold the bounding box; points live inside it. */
  points?: Array<{ x: number; y: number }>;
}

export interface DrawAnnotation extends AnnotationBase {
  type: 'draw';
  tool: 'pen' | 'highlight';
  color: string;
  strokeWidth: number;
  /** Stroke style — absent/undefined = 'solid' (legacy annotations). */
  style?: InkStyle;
  points: Array<{ x: number; y: number }>; // display-space, relative to page top-left
}

/**
 * Raster / pixel eraser stroke ("Content eraser", Sejda-style) — an opaque
 * PAPER-COLORED (white) brush path painted over page content so text and
 * graphics underneath visually disappear. This is the raster-level cover, NOT
 * the ink-stroke eraser (ToolType 'eraser' + eraseInkPass, which splits pen
 * strokes).
 *
 * Z-ORDER: it renders in normal annotation z-order like any annotation —
 * annotations ABOVE it are NOT erased (they paint over it); it only covers
 * the page content sitting below its z position. Export burns the same white
 * paint ops into the content stream, so erased regions stay hidden in the
 * saved file.
 */
export interface EraserAnnotation extends AnnotationBase {
  type: 'eraser';
  /** Brush centerline — display space, page top-left origin (like draw points). */
  points: Array<{ x: number; y: number }>;
  /** Brush diameter, display pt. */
  strokeWidth: number;
  /** Epoch ms at creation (raster-eraser schema field, frozen at insert). */
  created: number;
  /** Raster-eraser payload schema version (future brush shapes). */
  _v: 1;
}

export interface MarkupAnnotation extends AnnotationBase {
  type: 'markup';
  style: MarkupStyle;
  color: string;
  thickness: number;
  /**
   * Text-SNAPPED bars (Drawboard Review-tab behavior): one entry per text
   * line the drag touched, in absolute display space. When present the bars
   * render exactly over the glyphs instead of the raw drag rect. Absent →
   * legacy single-bar drag markup (renders across the annotation bbox).
   */
  lines?: Array<{ x: number; y: number; width: number; height: number }>;
}

export interface WhiteoutAnnotation extends AnnotationBase {
  type: 'whiteout';
  fill?: string; // sampled page background color (default white)
  redact?: boolean; // true → TRUE redaction: underlying content is REMOVED from the exported PDF (Redact tool default); absent/false → visual cover only (Whiteout tool)
  isTextCover?: boolean; // true → Edit-Text cover (origin 'textedit'): export excises the original BT..ET show-text operators under it (Phase A, Task 42) before drawing the replacement text
}

export interface ImageAnnotation extends AnnotationBase {
  type: 'image';
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface SignatureAnnotation extends AnnotationBase {
  type: 'signature';
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface LinkAnnotation extends AnnotationBase {
  type: 'link';
  url: string;
}

export interface FormFieldAnnotation extends AnnotationBase {
  type: 'formfield';
  fieldType: FormFieldType;
  name: string;
  value: string | boolean;
  options?: string[]; // dropdown
  fontSize: number;
  color: string;
}

export interface StickyAnnotation extends AnnotationBase {
  type: 'sticky';
  text: string;
  color: string;
}

/**
 * Drawboard-style dynamic stamp — a pre-styled badge (APPROVED, DRAFT, …)
 * with an optional date line. `dateText` is frozen at insert time so exports
 * are deterministic and restamping never silently rewrites history.
 */
export interface StampAnnotation extends AnnotationBase {
  type: 'stamp';
  preset: StampPreset;
  color: string; // border + label color
  bg: string; // badge background
  fontSize: number;
  includeDate: boolean;
  dateText: string; // e.g. "28 Oct 2026" — frozen at insert
}

/**
 * Drawboard-style text callout — a text box combined with an SVG leader
 * (box → knee → arrow tip). The base bbox (x/y/width/height) IS the text
 * box; tip and knee are absolute display-space points.
 */
export interface CalloutAnnotation extends AnnotationBase {
  type: 'callout';
  tipX: number;
  tipY: number;
  kneeX: number;
  kneeY: number;
  text: string;
  fontSize: number;
  textColor: string;
  fillColor: string;
  strokeColor: string;
  borderWidth: number;
}

export type AnyAnnotation =
  | TextAnnotation
  | ShapeAnnotation
  | DrawAnnotation
  | EraserAnnotation
  | MarkupAnnotation
  | WhiteoutAnnotation
  | ImageAnnotation
  | SignatureAnnotation
  | LinkAnnotation
  | FormFieldAnnotation
  | StickyAnnotation
  | StampAnnotation
  | CalloutAnnotation;

/** Stamp preset registry — label + default accent color. */
export const STAMP_PRESETS: Array<{ id: StampPreset; label: string; color: string }> = [
  { id: 'approved', label: 'APPROVED', color: '#16a34a' },
  { id: 'draft', label: 'DRAFT', color: '#d97706' },
  { id: 'confidential', label: 'CONFIDENTIAL', color: '#dc2626' },
  { id: 'verified', label: 'VERIFIED', color: '#2563eb' },
  { id: 'final', label: 'FINAL', color: '#111111' },
  { id: 'received', label: 'RECEIVED', color: '#7c3aed' },
];

export const STAMP_PRESET_MAP: Record<StampPreset, { label: string; color: string }> =
  Object.fromEntries(STAMP_PRESETS.map((p) => [p.id, { label: p.label, color: p.color }])) as Record<
    StampPreset,
    { label: string; color: string }
  >;

// History snapshot — exactly five fields (docs/specs/schema.md §3)
export interface FormValue {
  name: string;
  value: string | boolean;
  pageIndex: number;
}

export interface TextEditAnnotation {
  // v3.0 content-stream replacement (B4) — reserved; overlay text covers v1
  id: string;
  pageIndex: number;
  before: string;
  after: string;
}

export interface AssetInsertion {
  id: string;
  kind: 'image' | 'signature';
  annotationId: string;
}

export interface HistorySnapshot {
  annotations: AnyAnnotation[];
  pages: PageInfo[];
  textEdits: TextEditAnnotation[];
  formValues: FormValue[];
  insertedAssets: AssetInsertion[];
}

// Header & footer — Sejda-style tokens, applied losslessly at export time
export interface HeaderFooterConfig {
  enabled: boolean;
  left: string;
  center: string;
  right: string;
  band: 'top' | 'bottom' | 'both';
  margin: number; // pt from page edge
  fontSize: number;
  color: string;
  startPage: number; // 1-based, inclusive
  endPage: number; // 1-based, inclusive
}

// Document security / bates / watermark / redaction (docs/specs/schema.md §5, §8)
export interface BatesNumberConfig {
  enabled: boolean;
  prefix: string;
  suffix: string;
  startNumber: number;
  minDigits: number;
  fontSize: number;
  color: string;
  position:
    | 'top-left'
    | 'top-center'
    | 'top-right'
    | 'bottom-left'
    | 'bottom-center'
    | 'bottom-right';
}

export interface WatermarkConfig {
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  rotation: number;
}

export interface AuditEntry {
  ts: string;
  action: string;
  target: string;
  detail?: string;
}

export interface RecentFile {
  name: string;
  lastOpened: number;
  sizeBytes?: number;
}

export interface BackgroundTask {
  id: string;
  label: string;
  progress: number; // 0..1, -1 = indeterminate
  startedAt: number;
}

// Preview stacks. Each named font lists the real face first (Windows/macOS),
// then the bundled metric-compatible webfont (see app.css @font-face) so the
// canvas preview matches the exported PDF on every OS.
export const FONT_FAMILY_CSS: Record<FontFamilyKey, string> = {
  calibri: "'Calibri', 'Carlito', 'Segoe UI', sans-serif",
  arial: "'Arial', 'Liberation Sans', 'Helvetica Neue', sans-serif",
  helvetica: "'Helvetica', 'Arial', 'Liberation Sans', sans-serif",
  verdana: "'Verdana', 'DejaVu Sans', 'Geneva', sans-serif",
  times: "'Times New Roman', 'Tinos', 'Liberation Serif', serif",
  georgia: "'Georgia', 'DejaVu Serif', 'Times New Roman', serif",
  inter: "'Inter', 'Segoe UI', system-ui, sans-serif",
  serif: "'Times New Roman', 'Tinos', 'Noto Serif SC', serif",
  mono: "'Cousine', 'Courier New', 'Sarasa Mono SC', monospace",
  cursive: "'Comic Neue', 'Segoe Script', 'Brush Script MT', cursive",
};

/** Display names for the Properties → Font dropdown. */
export const FONT_FAMILY_LABELS: Record<FontFamilyKey, string> = {
  calibri: 'Calibri',
  arial: 'Arial',
  helvetica: 'Helvetica',
  verdana: 'Verdana',
  times: 'Times New Roman',
  georgia: 'Georgia',
  inter: 'Inter (default)',
  serif: 'Serif',
  mono: 'Monospace',
  cursive: 'Handwriting',
};

/** Grouped order for the Font dropdown — Sans-Serif first, as specified. */
export const FONT_GROUPS: Array<{ group: string; families: FontFamilyKey[] }> = [
  { group: 'Sans-Serif — Clean & Modern', families: ['calibri', 'arial', 'helvetica', 'verdana'] },
  { group: 'Serif — Classic', families: ['times', 'georgia'] },
  { group: 'Other', families: ['inter', 'serif', 'mono', 'cursive'] },
];

/**
 * Export-embedded TrueType faces (public/fonts/, served same-origin and
 * embedded via @pdf-lib/fontkit with subsetting). Metric-compatible with the
 * commercial names so exported text matches the canvas preview 1:1.
 * EVERY dropdown family maps all four variants (Task 89: the four families
 * that previously fell back to unembedded Standard-14 — inter/serif/mono/
 * cursive — now embed Inter/Tinos/Cousine/Comic Neue subsets so no exported
 * font is ever viewer-substituted); FONT_FAMILY_PDF remains as the mapping
 * table for any future family without a vendored face.
 */
export const FONT_FAMILY_TTF: Partial<
  Record<FontFamilyKey, { regular: string; bold: string; italic: string; boldItalic: string }>
> = {
  calibri: {
    regular: 'Carlito-Regular.ttf', bold: 'Carlito-Bold.ttf',
    italic: 'Carlito-Italic.ttf', boldItalic: 'Carlito-BoldItalic.ttf',
  },
  arial: {
    regular: 'LiberationSans-Regular.ttf', bold: 'LiberationSans-Bold.ttf',
    italic: 'LiberationSans-Italic.ttf', boldItalic: 'LiberationSans-BoldItalic.ttf',
  },
  helvetica: {
    regular: 'LiberationSans-Regular.ttf', bold: 'LiberationSans-Bold.ttf',
    italic: 'LiberationSans-Italic.ttf', boldItalic: 'LiberationSans-BoldItalic.ttf',
  },
  verdana: {
    regular: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf',
    italic: 'LiberationSans-Italic.ttf', boldItalic: 'LiberationSans-BoldItalic.ttf',
  },
  times: {
    regular: 'Tinos-Regular.ttf', bold: 'Tinos-Bold.ttf',
    italic: 'Tinos-Italic.ttf', boldItalic: 'Tinos-BoldItalic.ttf',
  },
  georgia: {
    regular: 'DejaVuSerif.ttf', bold: 'DejaVuSerif-Bold.ttf',
    italic: 'LiberationSerif-Italic.ttf', boldItalic: 'LiberationSerif-BoldItalic.ttf',
  },
  inter: {
    regular: 'Inter-Regular.ttf', bold: 'Inter-Bold.ttf',
    italic: 'Inter-Italic.ttf', boldItalic: 'Inter-BoldItalic.ttf',
  },
  serif: {
    regular: 'Tinos-Regular.ttf', bold: 'Tinos-Bold.ttf',
    italic: 'Tinos-Italic.ttf', boldItalic: 'Tinos-BoldItalic.ttf',
  },
  mono: {
    regular: 'Cousine-Regular.ttf', bold: 'Cousine-Bold.ttf',
    italic: 'Cousine-Italic.ttf', boldItalic: 'Cousine-BoldItalic.ttf',
  },
  cursive: {
    regular: 'ComicNeue-Regular.ttf', bold: 'ComicNeue-Bold.ttf',
    italic: 'ComicNeue-Italic.ttf', boldItalic: 'ComicNeue-BoldItalic.ttf',
  },
};

// Standard-14 PDF font mapping for lossless export (pdf-lib) — kept as the
// embed-time fallback for any family that gains no vendored TTF. System text
// (watermark, Bates, header/footer, sticky notes) draws through the same
// embedded 'helvetica' face as Task 89 — never unembedded base-14.
export const FONT_FAMILY_PDF: Record<
  FontFamilyKey,
  { regular: string; bold: string; italic: string; boldItalic: string }
> = {
  calibri: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
  },
  arial: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
  },
  helvetica: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
  },
  verdana: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
  },
  times: {
    regular: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    boldItalic: 'Times-BoldItalic',
  },
  georgia: {
    regular: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    boldItalic: 'Times-BoldItalic',
  },
  inter: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    boldItalic: 'Helvetica-BoldOblique',
  },
  serif: {
    regular: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    boldItalic: 'Times-BoldItalic',
  },
  mono: {
    regular: 'Courier',
    bold: 'Courier-Bold',
    italic: 'Courier-Oblique',
    boldItalic: 'Courier-BoldOblique',
  },
  cursive: {
    regular: 'Times-Italic',
    bold: 'Times-BoldItalic',
    italic: 'Times-Italic',
    boldItalic: 'Times-BoldItalic',
  },
};
