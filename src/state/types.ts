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
}

export type ToolType =
  | 'select'
  | 'text'
  | 'edittext'
  | 'shape'
  | 'draw'
  | 'highlight'
  | 'underline'
  | 'strikethrough'
  | 'whiteout'
  | 'redact'
  | 'crop'
  | 'image'
  | 'signature'
  | 'link'
  | 'formfield'
  | 'sticky';

export type ShapeType = 'rectangle' | 'ellipse' | 'line' | 'arrow';
export type AnnotateType = 'highlight' | 'underline' | 'strikethrough' | 'pen';
export type FormFieldType = 'text' | 'checkbox' | 'dropdown';
export type FontFamilyKey =
  // named — Properties → text (Sans-Serif: Clean & Modern / Serif: Classic)
  | 'calibri' | 'arial' | 'helvetica' | 'verdana'
  | 'times' | 'garamond' | 'georgia'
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
}

export interface DrawAnnotation extends AnnotationBase {
  type: 'draw';
  tool: 'pen' | 'highlight';
  color: string;
  strokeWidth: number;
  points: Array<{ x: number; y: number }>; // display-space, relative to page top-left
}

export interface MarkupAnnotation extends AnnotationBase {
  type: 'markup';
  style: 'underline' | 'strikethrough';
  color: string;
  thickness: number;
}

export interface WhiteoutAnnotation extends AnnotationBase {
  type: 'whiteout';
  fill?: string; // sampled page background color (default white)
  redact?: boolean; // true → TRUE redaction: underlying content is REMOVED from the exported PDF (Redact tool default); absent/false → visual cover only (Whiteout tool)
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

export type AnyAnnotation =
  | TextAnnotation
  | ShapeAnnotation
  | DrawAnnotation
  | MarkupAnnotation
  | WhiteoutAnnotation
  | ImageAnnotation
  | SignatureAnnotation
  | LinkAnnotation
  | FormFieldAnnotation
  | StickyAnnotation;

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
  garamond: "'Garamond', 'EB Garamond', 'Times New Roman', 'Tinos', serif",
  georgia: "'Georgia', 'DejaVu Serif', 'Times New Roman', serif",
  inter: "'Inter', 'Segoe UI', system-ui, sans-serif",
  serif: "'Times New Roman', 'Tinos', 'Noto Serif SC', serif",
  mono: "'Courier New', 'Sarasa Mono SC', monospace",
  cursive: "'Segoe Script', 'Brush Script MT', 'LXGW WenKai', cursive",
};

/** Display names for the Properties → Font dropdown. */
export const FONT_FAMILY_LABELS: Record<FontFamilyKey, string> = {
  calibri: 'Calibri',
  arial: 'Arial',
  helvetica: 'Helvetica',
  verdana: 'Verdana',
  times: 'Times New Roman',
  garamond: 'Garamond',
  georgia: 'Georgia',
  inter: 'Inter (default)',
  serif: 'Serif',
  mono: 'Monospace',
  cursive: 'Handwriting',
};

/** Grouped order for the Font dropdown — Sans-Serif first, as specified. */
export const FONT_GROUPS: Array<{ group: string; families: FontFamilyKey[] }> = [
  { group: 'Sans-Serif — Clean & Modern', families: ['calibri', 'arial', 'helvetica', 'verdana'] },
  { group: 'Serif — Classic', families: ['times', 'garamond', 'georgia'] },
  { group: 'Other', families: ['inter', 'serif', 'mono', 'cursive'] },
];

/**
 * Export-embedded TrueType faces (public/fonts/, served same-origin and
 * embedded via @pdf-lib/fontkit with subsetting). Metric-compatible with the
 * commercial names so exported text matches the canvas preview 1:1.
 * Families absent here fall back to Standard-14 (see FONT_FAMILY_PDF).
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
};
// Note: Garamond has no libre metric clone in the bundle — it exports via the
// Standard-14 Times mapping below (old-style serif look, always embeds).

// Standard-14 PDF font mapping for lossless export (pdf-lib) — fallback for
// families without an embedded TTF and for system text (watermark, Bates,
// header/footer, sticky notes).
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
  garamond: {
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
