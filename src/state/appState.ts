// AppState — the editor's full state shape + initialState.
// Extracted from store.ts (Task 30 store split, tech-debt #4): types and the
// state literal live here so the store machinery (storeCore), the schema
// normalizer (normalize) and the actions facade (store) can all import them
// without circular runtime dependencies. No behavior lives in this module.

import type { PdfDocumentProxy } from '@/engine/pdfRenderer';
import { loadPrefs, type EditorPrefs } from '@/engine/storage';
import type { ImageReplacement } from '@/engine/imageReplace';
import type { AttachmentRecord } from '@/engine/attachments';
import type { SearchMatch, SearchRect, SearchStatus } from '@/engine/textSearch';
import type { BookmarkItem } from '@/engine/bookmarks';
// Task 93: TYPE-ONLY import — engine/epub.ts statically links JSZip, so a
// value import here would drag the whole zip stack into the first-load
// bundle. The runtime store holds the parsed book as an opaque reference.
import type { EpubBook } from '@/engine/epub';
import type { SigFieldInfo } from '@/engine/sign/pdfsign';
import type {
  AnyAnnotation,
  BackgroundTask,
  BatesNumberConfig,
  CropRect,
  FormFieldType,
  PageInfo,
  RecentFile,
  ShapeType,
  StampPreset,
  TextAlign,
  FontFamilyKey,
  ThemeName,
  ToolType,
  WatermarkConfig,
  WorkflowSection,
  HeaderFooterConfig,
} from './types';

/** Distributive Omit — keeps the annotation union intact for addAnnotation. */
export type NewAnnotation<T> = T extends AnyAnnotation ? Omit<T, 'id'> & { id?: string } : never;

/** Task 90: toast semantics — drives the icon/color next to the message.
 * 'success' (default) keeps the historical green check; 'info' and 'warn'
 * mark guidance/warning toasts (needs-OCR pointers, degraded-feature notes)
 * that previously rendered as false-green success confirmations. */
export type ToastKind = 'success' | 'info' | 'warn';

export type ModalId =
  | 'signature'
  | 'settings'
  | 'reorganizer'
  | 'merge'
  // U-08 — the dead 'extract' id was removed: SplitModal carries its own
  // extract mode, so the standalone ExtractPagesModal renderer had zero
  // callers (openModal('extract') would now be a compile error).
  | 'split'
  | 'compress'
  | 'protect'
  | 'headerfooter'
  | 'extractimages'
  | 'password'
  | 'watermark'
  | 'bates'
  | 'link'
  | 'textextract'
  | 'imagetopdf'
  | 'quickmerge'
  | 'formats'
  | 'scanned'
  | 'advancedocr'
  | 'preflight'
  | 'sigwarning'
  | 'dsc'
  // Task 90: save-time confirmation when redaction boxes will be burned in
  | 'redactconfirm'
  // Task 91: Protect → Clean Scan (deskew/whiten/binarize) + Verify DSC panel
  | 'scanclean'
  | 'verifysig';

export interface ToolDefaults {
  textColor: string;
  textFontSize: number;
  textFontFamily: FontFamilyKey;
  textBold: boolean;
  textItalic: boolean;
  textAlign: TextAlign;
  shapeType: ShapeType;
  shapeStrokeColor: string;
  shapeStrokeWidth: number;
  shapeFillColor: string;
  shapeDashed: boolean; // dashed border toggle for new shapes
  drawingColor: string;
  drawingStrokeWidth: number;
  drawingStyle: 'solid' | 'dashed' | 'wavy';
  eraserSize: number;
  /** Content eraser (raster/pixel eraser) brush diameter — distinct from
   *  eraserSize, which is the ink-stroke eraser size. */
  eraserBrush: number;
  highlightColor: string;
  markupColor: string;
  whiteoutColor: string; // Whiteout tool cover color
  redactColor: string; // Redact tool cover color (black by default)
  formFieldType: FormFieldType;
  stampPreset: StampPreset; // Drawboard-style dynamic stamp preset
  stampIncludeDate: boolean; // auto date line under the stamp label
  calloutFillColor: string; // callout box background
  calloutStrokeColor: string; // callout border + leader color
}

export interface AppState {
  // document state
  fileName: string;
  fileBytes: Uint8Array | null;
  pdfDoc: PdfDocumentProxy | null;
  pages: PageInfo[];
  annotations: AnyAnnotation[];
  currentPageIndex: number;
  zoom: number;
  viewMode: 'single' | 'continuous';
  /** Task 93: two-page (book spread) view — pairs pages side by side in BOTH
   *  view modes. Persisted with the session like viewMode (a reading layout,
   *  not a per-document property). Cover page (page 1) renders alone, then
   *  (2,3), (4,5) … pairs. */
  twoPage: boolean;
  /** Task 93: reflow reading view (transient — never persisted). Extracts the
   *  pages' embedded text into a single reflowable column. Not part of
   *  PersistedState: a reload returns to the page-canvas view. */
  reflowOpen: boolean;
  reflowFontSize: number; // px, 12..32
  /** 0 = narrow, 1 = medium, 2 = wide column (px map lives in ReflowView). */
  reflowColumnWidth: 0 | 1 | 2;
  docLoaded: boolean;

  // workflow / ui
  activeSection: WorkflowSection;
  activeTool: ToolType;
  selectedAnnotationId: string | null;
  sidebarOpen: boolean;
  propertiesOpen: boolean;
  /** Task 92: immersive view — the app header, tool row and status bar are
   *  hidden (H or the header button; Esc restores). Transient by design:
   *  excluded from PersistedState, a reload always comes back with chrome. */
  chromeHidden: boolean;
  theme: ThemeName;
  toast: { message: string; at: number; kind?: ToastKind } | null;
  backgroundTask: BackgroundTask | null;
  modal: ModalId | null;
  /** Welcome-screen quick tools: the modal a picked file should auto-open
   *  once the document finishes loading (consumed by openBytes, cleared on
   *  every failure path — deliberately NOT persisted, see PersistedState). */
  pendingModal: ModalId | null;
  linkTargetId: string | null;
  saving: boolean;
  lastSavedAt: number | null;

  // Per-page annotation slices, recomputed ONLY when `annotations` changes.
  // PageCanvas selects its own slice so editing page 1 never re-renders page 2
  // (perf: keystroke cost is independent of total annotation count). Page
  // arrays keep referential identity while their contents are unchanged.
  annotationsByPage: Map<number, AnyAnnotation[]>;

  // tool defaults
  defaults: ToolDefaults;

  // prefs & history flags
  prefs: EditorPrefs;
  canUndo: boolean;
  canRedo: boolean;

  /** Last OCR language used in the Advanced OCR modal — conversions auto-OCR
   * scanned pages with this language (see engine/office converters). */
  ocrLanguage: string;

  // protect configs (applied at export)
  watermark: WatermarkConfig | null;
  bates: BatesNumberConfig | null;
  headerFooter: HeaderFooterConfig | null;
  flattenForms: boolean;
  /** Task 25: flatten the source file's own /Annot objects into page content on export. */
  flattenAnnotations: boolean;
  /** Task 26: in-place image XObject replacements, applied at export. */
  imageReplacements: ImageReplacement[];
  /** Currently selected embedded image (Properties panel shows the replace card). */
  selectedImage: { pageIndex: number; imageName: string } | null;

  // Task 56: document-level attachments (ISO 32000-1 §7.11), applied at export.
  // Source-embedded files are hydrated into this list at open; user adds join
  // it; Save re-embeds the full list into the rebuilt document.
  attachments: AttachmentRecord[];
  /** Auto-open the attachments pane on launch (catalog /PageMode /UseAttachments). */
  attachmentsOpenOnLaunch: boolean;
  /** Slide-in attachments drawer visibility (transient UI). */
  attachmentsDrawerOpen: boolean;
  /** Source document carries digital signatures (/ByteRange) — first
   * attachment mutation must pass the blocking warning. */
  hasDigitalSignatures: boolean;
  /** The signature warning was acknowledged for this document session. */
  signatureGateAck: boolean;

  // Task 91: bookmarks (document outline) editor — hydrated from the source
  // /Outlines at open, edited in the rail drawer, written into the saved PDF
  // by the export core. Transient (not persisted): bookmarks belong to the
  // document bytes, and the export path re-reads them from this list.
  bookmarks: BookmarkItem[];
  /** Slide-in bookmarks drawer visibility (transient UI). */
  bookmarksOpen: boolean;
  /** Signature fields of the SOURCE document (listing + Sign-Here overlay).
   * Hydrated off the open path alongside bookmarks. */
  sigFields: SigFieldInfo[];
  /** The signature field the Sign-Here overlay targeted — DscModal
   * preselects it on mount and clears it (never persisted). */
  sigFieldTarget: { refNum: number; name: string; page: number } | null;

  // Task 93: EPUB reading — a parsed book replaces the editor chrome with the
  // dedicated reader (PdfEditorApp early-returns into EpubReader). Transient:
  // the book carries live blob: image URLs that can never survive a reload;
  // reading position is restored per-book from the guarded progress store.
  epubDoc: EpubBook | null;
  epubChapter: number;
  epubTocOpen: boolean;

  // encrypted-source open flow (Unlock)
  passwordGate: { fileName: string; bytes: Uint8Array; size: number } | null;

  // live on-page preview for the margins-crop panel (Organize → Crop margins);
  // purely visual, never committed to history
  cropMarginsPreview: { pageIndex: number; rect: CropRect } | null;

  // recents & recovery
  recentFiles: RecentFile[];
  recovery: { fileName: string; pageCount: number; updatedAt: number } | null;

  // Ctrl+F search (task 83) — transient UI state, never persisted. Matches
  // carry their own highlight rects (display space @scale 1, page rotation
  // applied); searchRectsByPage is the per-page identity-stable slice so a
  // keystroke re-renders only pages whose highlight set actually changed.
  searchOpen: boolean;
  searchQuery: string;
  searchCaseSensitive: boolean;
  searchStatus: SearchStatus;
  searchMatches: SearchMatch[];
  searchRectsByPage: Map<number, SearchRect[]>;
  /** Global match index of the active (navigated-to) match; −1 when none. */
  searchActiveMatch: number;
}

/** Identity-stable empties for the search slices (store reset paths). */
export const EMPTY_SEARCH_MATCHES: SearchMatch[] = [];
export const EMPTY_SEARCH_RECTS: Map<number, SearchRect[]> = new Map();

export const initialState: AppState = {
  fileName: '',
  fileBytes: null,
  pdfDoc: null,
  pages: [],
  annotations: [],
  annotationsByPage: new Map(),
  currentPageIndex: 0,
  zoom: 1.0,
  viewMode: 'single',
  twoPage: false,
  reflowOpen: false,
  reflowFontSize: 17,
  reflowColumnWidth: 1,
  docLoaded: false,

  activeSection: 'home',
  activeTool: 'select',
  selectedAnnotationId: null,
  // Page sidecar: flex mode (prefs.sidebarFlex) hides it until the pointer
  // nears the left edge; sidebarOpen is the "pinned open" escape hatch.
  sidebarOpen: false,
  propertiesOpen: false,
  chromeHidden: false,
  theme: 'dark',
  toast: null,
  backgroundTask: null,
  modal: null,
  pendingModal: null,
  linkTargetId: null,
  saving: false,
  lastSavedAt: null,

  defaults: {
    textColor: '#111111',
    textFontSize: 14,
    textFontFamily: 'inter',
    textBold: false,
    textItalic: false,
    textAlign: 'left',
    shapeType: 'rectangle',
    shapeStrokeColor: '#2563eb',
    shapeStrokeWidth: 2,
    shapeFillColor: 'transparent',
    shapeDashed: false,
    drawingColor: '#facc15',
    drawingStrokeWidth: 2.5,
    drawingStyle: 'solid',
    eraserSize: 16,
    eraserBrush: 24,
    highlightColor: '#fde047',
    markupColor: '#ef4444',
    whiteoutColor: '#ffffff',
    redactColor: '#000000',
    formFieldType: 'text',
    stampPreset: 'approved',
    stampIncludeDate: true,
    calloutFillColor: '#fef9c3',
    calloutStrokeColor: '#ca8a04',
  },

  prefs: loadPrefs(),
  canUndo: false,
  canRedo: false,

  ocrLanguage: 'eng',

  watermark: null,
  bates: null,
  headerFooter: null,
  flattenForms: false,
  // Acrobat-style: baked-in by default so saved files carry no interactive
  // markup overlays (user request: "text is not flattened in original pdf as
  // we saved pdf")
  flattenAnnotations: true,

  imageReplacements: [],
  selectedImage: null,

  attachments: [],
  attachmentsOpenOnLaunch: false,
  attachmentsDrawerOpen: false,
  hasDigitalSignatures: false,
  signatureGateAck: false,

  bookmarks: [],
  bookmarksOpen: false,
  sigFields: [],
  sigFieldTarget: null,

  epubDoc: null,
  epubChapter: 0,
  epubTocOpen: false,

  passwordGate: null,

  cropMarginsPreview: null,

  searchOpen: false,
  searchQuery: '',
  searchCaseSensitive: false,
  searchStatus: 'idle',
  searchMatches: EMPTY_SEARCH_MATCHES,
  searchRectsByPage: EMPTY_SEARCH_RECTS,
  searchActiveMatch: -1,

  recentFiles: [],
  recovery: null,
};
