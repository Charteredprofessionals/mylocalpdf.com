// Global state store — spec: docs/ARCHITECTURE.md §4
// Zustand vanilla store (createStore) wrapped in the persist middleware — the
// whole working session (file bytes, annotations, pages, tool defaults,
// protect configs) is written to IndexedDB via idb-keyval on every committed
// change (debounced trailing write, flushed on pagehide) and restored
// automatically on the next launch. The public `store` facade + useAppStore /
// useAppSelector hooks keep their pre-zustand surface, so components are
// untouched by the migration.

import { useRef, useSyncExternalStore } from 'react';
import { createStore } from 'zustand/vanilla';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import { HistoryManager } from '@/engine/historyManager';
import { logAction, logCrash } from '@/engine/audit';
import {
  addRecentFile,
  clearRecentFiles,
  loadPrefs,
  loadRecentFiles,
  loadTheme,
  savePrefs,
  saveTheme,
  type EditorPrefs,
} from '@/engine/storage';
import { eraseInkPass } from '@/engine/ink';
import { invalidateImageAnalysis, newReplacementId, type ImageReplacement } from '@/engine/imageReplace';
import { clearRenderCache, loadDocument, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import { cropFromMargins, effectiveDims } from '@/engine/geometry';
import { convertFileToPdfBytes, routeForFileName } from '@/engine/convert';
import { isSafeLinkUrl } from '@/engine/sanitize';
import type {
  AnyAnnotation,
  BackgroundTask,
  BatesNumberConfig,
  CropRect,
  FormFieldType,
  HeaderFooterConfig,
  PageInfo,
  RecentFile,
  Rotation,
  ShapeType,
  StampPreset,
  TextAlign,
  FontFamilyKey,
  ThemeName,
  ToolType,
  WatermarkConfig,
  WorkflowSection,
} from './types';
import { STAMP_PRESETS } from './types';

/** Distributive Omit — keeps the annotation union intact for addAnnotation. */
type NewAnnotation<T> = T extends AnyAnnotation ? Omit<T, 'id'> & { id?: string } : never;

export type ModalId =
  | 'signature'
  | 'settings'
  | 'reorganizer'
  | 'merge'
  | 'extract'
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
  | 'formats'
  | 'scanned'
  | 'advancedocr'
  | 'preflight';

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
  docLoaded: boolean;

  // workflow / ui
  activeSection: WorkflowSection;
  activeTool: ToolType;
  selectedAnnotationId: string | null;
  sidebarOpen: boolean;
  propertiesOpen: boolean;
  theme: ThemeName;
  toast: { message: string; at: number } | null;
  backgroundTask: BackgroundTask | null;
  modal: ModalId | null;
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

  // encrypted-source open flow (Unlock)
  passwordGate: { fileName: string; bytes: Uint8Array; size: number } | null;

  // live on-page preview for the margins-crop panel (Organize → Crop margins);
  // purely visual, never committed to history
  cropMarginsPreview: { pageIndex: number; rect: CropRect } | null;

  // recents & recovery
  recentFiles: RecentFile[];
  recovery: { fileName: string; pageCount: number; updatedAt: number } | null;
}

const initialState: AppState = {
  fileName: '',
  fileBytes: null,
  pdfDoc: null,
  pages: [],
  annotations: [],
  annotationsByPage: new Map(),
  currentPageIndex: 0,
  zoom: 1.0,
  viewMode: 'single',
  docLoaded: false,

  activeSection: 'home',
  activeTool: 'select',
  selectedAnnotationId: null,
  // Page sidecar: flex mode (prefs.sidebarFlex) hides it until the pointer
  // nears the left edge; sidebarOpen is the "pinned open" escape hatch.
  sidebarOpen: false,
  propertiesOpen: false,
  theme: 'dark',
  toast: null,
  backgroundTask: null,
  modal: null,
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

  passwordGate: null,

  cropMarginsPreview: null,

  recentFiles: [],
  recovery: null,
};

/** Fields written to IndexedDB by the persist middleware (everything needed
 * to bring the exact working session back on the next launch). pdfDoc,
 * annotationsByPage (derived) and all transient UI state are excluded. */
interface PersistedState {
  fileName: string;
  fileBytes: Uint8Array | null; // structured-cloned into IDB — no base64, no JSON
  pages: PageInfo[];
  annotations: AnyAnnotation[];
  currentPageIndex: number;
  zoom: number;
  viewMode: 'single' | 'continuous';
  defaults: ToolDefaults;
  theme: ThemeName;
  prefs: EditorPrefs;
  watermark: WatermarkConfig | null;
  bates: BatesNumberConfig | null;
  headerFooter: HeaderFooterConfig | null;
  flattenForms: boolean;
  flattenAnnotations: boolean;
  imageReplacements: ImageReplacement[];
  activeSection: WorkflowSection;
  ocrLanguage: string;
}

const PERSIST_NAME = 'pdfedito-session';
const PERSIST_VERSION = 1;

function partializeState(s: AppState): PersistedState {
  return {
    fileName: s.fileName,
    fileBytes: s.fileBytes,
    pages: s.pages,
    annotations: s.annotations,
    currentPageIndex: s.currentPageIndex,
    zoom: s.zoom,
    viewMode: s.viewMode,
    defaults: s.defaults,
    theme: s.theme,
    prefs: s.prefs,
    watermark: s.watermark,
    bates: s.bates,
    headerFooter: s.headerFooter,
    flattenForms: s.flattenForms,
    flattenAnnotations: s.flattenAnnotations,
    imageReplacements: s.imageReplacements,
    activeSection: s.activeSection,
    ocrLanguage: s.ocrLanguage,
  };
}

/* Debounced trailing write: live interactions (drag resize, freehand ink,
 * keystrokes) emit dozens of sets per second, and each would otherwise clone
 * the whole session (file bytes included) into IndexedDB. Latest-wins: only
 * the final value is cloned, and pagehide/visibility-hidden force a flush so
 * closing the tab never loses the tail. */
const PERSIST_DEBOUNCE_MS = 350;
let pendingPersist: StorageValue<PersistedState> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistFlushInstalled = false;

function flushPersistNow(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const value = pendingPersist;
  pendingPersist = null;
  if (value === null || typeof indexedDB === 'undefined') return Promise.resolve();
  return idbSet(PERSIST_NAME, value).catch(() => {
    /* storage failures must never break the session (guarded, B10) */
  });
}

function installPersistFlush(): void {
  if (persistFlushInstalled || typeof window === 'undefined') return;
  persistFlushInstalled = true;
  const flush = () => void flushPersistNow();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

/** PersistStorage over idb-keyval — the value is the raw object (structured
 * clone handles Uint8Array/Maps), so no JSON.stringify cost per change. */
const idbPersistStorage: PersistStorage<PersistedState> = {
  getItem: async () => {
    if (typeof indexedDB === 'undefined') return null; // SSR — hydrate on client only
    try {
      return (await idbGet<StorageValue<PersistedState>>(PERSIST_NAME)) ?? null;
    } catch {
      return null;
    }
  },
  setItem: (_name, value) => {
    if (typeof indexedDB === 'undefined') return;
    pendingPersist = value;
    installPersistFlush();
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void flushPersistNow();
    }, PERSIST_DEBOUNCE_MS);
  },
  removeItem: async () => {
    pendingPersist = null;
    if (typeof indexedDB === 'undefined') return;
    try {
      await idbDel(PERSIST_NAME);
    } catch {
      /* guarded */
    }
  },
};

let state: AppState = initialState;

// Hydration gate: openFile/createBlank await `store.ready` so a late-landing
// persisted session can never clobber a document the user just opened.
let resolveReady: () => void = () => {};
const readyPromise = new Promise<void>((resolve) => {
  resolveReady = resolve;
});

/**
 * Schema migration for restored annotations (additive-field safety net).
 * Older builds persisted annotations before newer fields existed (e.g. callout
 * fillColor/borderWidth). Zustand's migrate is pass-through, so restored
 * objects can carry `undefined` for fields that are typed as required — which
 * made color inputs flip uncontrolled→controlled (React warning) and fed
 * `undefined` into exporter drawing calls. Fill every known-per-type field
 * with the same defaults the creation code uses; defined values are untouched.
 */
/** Valid text font ids (FontFamilyKey) — restored sessions are coerced to these (SEC-A5). */
const FONT_KEYS: readonly string[] = [
  'calibri', 'arial', 'helvetica', 'verdana', 'times', 'georgia',
  'inter', 'serif', 'mono', 'cursive',
];

function normalizeAnnotations(list: AnyAnnotation[]): AnyAnnotation[] {
  return list.map((a): AnyAnnotation => {
    switch (a.type) {
      case 'callout':
        return {
          ...a,
          text: a.text ?? '',
          fontSize: a.fontSize ?? 14,
          textColor: a.textColor ?? '#111111',
          fillColor: a.fillColor ?? '#fef9c3',
          strokeColor: a.strokeColor ?? '#ca8a04',
          borderWidth: a.borderWidth ?? 1.5,
        };
      case 'stamp': {
        const preset = STAMP_PRESETS.find((p) => p.id === (a.preset ?? 'approved')) ?? STAMP_PRESETS[0];
        return {
          ...a,
          preset: a.preset ?? 'approved',
          color: a.color ?? preset.color,
          bg: a.bg ?? '#ffffff',
          fontSize: a.fontSize ?? 14,
          includeDate: a.includeDate ?? false,
          dateText: a.dateText ?? '',
        };
      }
      case 'markup':
        return { ...a, color: a.color ?? '#ef4444', thickness: a.thickness ?? 2, lines: a.lines ?? [] };
      case 'draw':
        // style is enum-validated: junk from a tampered session must not reach
        // the ink exporter's style switch (SEC-A5)
        return { ...a, color: a.color ?? '#facc15', strokeWidth: a.strokeWidth ?? 2.5, style: a.style === 'dashed' || a.style === 'wavy' ? a.style : 'solid', points: a.points ?? [] };
      case 'eraser':
        // raster/pixel eraser stroke — restored old-schema sessions must not
        // feed undefined into the renderer/exporter
        return {
          ...a,
          points: a.points ?? [],
          strokeWidth: a.strokeWidth ?? 24,
          created: a.created ?? 0,
          _v: a._v ?? 1,
        };
      case 'text':
        return {
          ...a,
          text: a.text ?? '',
          // Legacy migration: 'garamond' was removed from the font set — coerce
          // restored out-of-union values to 'times' (closest shipped serif).
          // Any other value outside the font registry coerces to 'inter'
          // (SEC-A5: an unknown family would throw at export font lookup).
          fontFamily: (a.fontFamily as string) === 'garamond'
            ? 'times'
            : FONT_KEYS.includes(a.fontFamily as string) ? a.fontFamily : 'inter',
          fontSize: a.fontSize ?? 14,
          color: a.color ?? '#111111',
          bold: a.bold ?? false,
          italic: a.italic ?? false,
          align: a.align ?? 'left',
        };
      case 'shape': {
        const restored = {
          ...a,
          strokeColor: a.strokeColor ?? '#2563eb',
          strokeWidth: a.strokeWidth ?? 2,
          fillColor: a.fillColor ?? 'transparent',
          opacity: a.opacity ?? 1,
          dashed: a.dashed ?? false,
          points: a.points ?? [],
        };
        // revision clouds: bump-density knob (legacy sessions restore as 1 = auto)
        if (a.shape === 'cloud') restored.bumpDensity = a.bumpDensity ?? 1;
        return restored;
      }
      case 'whiteout':
        return { ...a, fill: a.fill ?? '#ffffff', redact: a.redact ?? false };
      case 'link':
        // SEC-B5: re-validate at the trust boundary — a tampered IndexedDB
        // session must not hold a javascript:/data: URL even though every
        // sink re-checks before use.
        return { ...a, url: isSafeLinkUrl(a.url ?? '') ? a.url : '' };
      case 'formfield':
        return { ...a, name: a.name ?? '', fieldType: a.fieldType ?? 'text', value: a.value ?? '' };
      case 'sticky':
        return { ...a, text: a.text ?? '', color: a.color ?? '#fde68a' };
      default:
        return a;
    }
  });
}

/** Reload the persisted document (pdfDoc is not serializable) after hydration. */
async function rehydrateDocument(): Promise<void> {
  const s = state;
  if (!s.fileBytes || s.pages.length === 0 || s.pdfDoc) return;
  try {
    const { pdfDoc } = await loadDocument(s.fileBytes);
    if (state.pdfDoc) return; // user opened another file meanwhile
    const restoredPages: PageInfo[] = s.pages.map((p, i) => ({ ...p, index: i }));
    const restoredAnnotations = normalizeAnnotations(s.annotations);
    history = new HistoryManager({ annotations: restoredAnnotations, pages: restoredPages });
    dirtySinceAutosave = false;
    set({
      fileName: s.fileName || 'document.pdf',
      pdfDoc,
      pages: restoredPages,
      annotations: restoredAnnotations,
      currentPageIndex: Math.min(s.currentPageIndex, restoredPages.length - 1),
      docLoaded: true,
      activeSection: 'view',
      recovery: null,
      canUndo: false,
      canRedo: false,
      selectedAnnotationId: null,
    });
    void import('@/engine/storage').then(({ clearSession }) => clearSession()); // legacy copy superseded
    store.toast('Previous session restored');
    logAction('session-restored', s.fileName, `${restoredPages.length} pages`);
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      // Encrypted autosave — route through the Unlock gate (data is NOT lost;
      // the persisted state stays until the user opens the file with its password).
      set({
        passwordGate: { fileName: s.fileName || 'document.pdf', bytes: s.fileBytes, size: s.fileBytes.length },
      });
      store.openModal('password');
      return;
    }
    logCrash('sessionRestore', error);
    await idbPersistStorage.removeItem(PERSIST_NAME);
    store.toast('Saved session could not be restored');
  }
}

const zustandStore = createStore<AppState>()(
  persist(() => initialState, {
    name: PERSIST_NAME,
    version: PERSIST_VERSION,
    storage: idbPersistStorage,
    partialize: (s) => partializeState(s),
    migrate: (persisted) => persisted as PersistedState, // additive fields only
    onRehydrateStorage: () => () => {
      resolveReady();
      if (typeof window !== 'undefined') void rehydrateDocument();
    },
  }),
);

const listeners = new Set<() => void>();

// Keep the module-level mirror in sync with the zustand store — hydration
// (and any external setState) bypasses our facade `set()`. Registered before
// the async hydration resolves, so rehydrateDocument always sees merged state.
zustandStore.subscribe((s) => {
  state = s;
});

let history: HistoryManager | null = null;

// R7 (audit §9.1): autosave dirty flag. The IndexedDB session copy is only
// rewritten after a committed mutation — previously every state change
// (zoom, hover, selection…) triggered a full file copy every 1.5 s.
let dirtySinceAutosave = false;

function markDirty() {
  dirtySinceAutosave = true;
}

function set(patch: Partial<AppState>) {
  if (patch.annotations && patch.annotations !== state.annotations) {
    patch = { ...patch, annotationsByPage: regroupAnnotations(state.annotationsByPage, patch.annotations) };
  }
  state = { ...state, ...patch };
  // Single notification path: zustand (→ persist middleware → debounced IDB
  // write) and every useSyncExternalStore subscriber.
  zustandStore.setState(state);
  listeners.forEach((l) => l());
}

/**
 * Group annotations by pageIndex, reusing the previous per-page array when its
 * contents (by reference) are unchanged. Cheap O(n) diff per commit keeps
 * useAppSelector consumers stable unless THEIR page actually changed.
 */
function regroupAnnotations(
  prev: Map<number, AnyAnnotation[]> | undefined,
  annotations: AnyAnnotation[],
): Map<number, AnyAnnotation[]> {
  const grouped = new Map<number, AnyAnnotation[]>();
  for (const a of annotations) {
    const arr = grouped.get(a.pageIndex);
    if (arr) arr.push(a);
    else grouped.set(a.pageIndex, [a]);
  }
  const next = new Map<number, AnyAnnotation[]>();
  for (const [k, arr] of grouped) {
    const p = prev?.get(k);
    next.set(k, p && p.length === arr.length && p.every((x, i) => x === arr[i]) ? p : arr);
  }
  return next;
}

function uid(): string {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Commit a mutation through the HistoryManager (invariant #1). */
function commit(
  annotations: AnyAnnotation[],
  pages: PageInfo[],
  patch: Partial<AppState> = {},
  action = 'edit',
) {
  if (history) history.push({ annotations, pages });
  markDirty();
  set({
    annotations,
    pages,
    canUndo: history?.canUndo ?? false,
    canRedo: history?.canRedo ?? false,
    ...patch,
  });
  logAction(action);
}

function applyTheme(theme: ThemeName) {
  if (typeof document !== 'undefined') {
    document.body.classList.remove(
      'theme-light',
      'theme-sepia',
      'theme-nordic',
      'theme-dark',
      'theme-oled',
    );
    document.body.classList.add(`theme-${theme}`);
  }
  saveTheme(theme);
}

// ---- store actions (public API) ----

export const store = {
  subscribe(listener: () => void) {
    return zustandStore.subscribe(() => listener());
  },

  getSnapshot(): AppState {
    return zustandStore.getState();
  },

  /** Resolves once the persisted session has (not) been read from IndexedDB —
   * document-opening actions await it so hydration can never clobber them. */
  ready: readyPromise,

  init() {
    const theme = (loadTheme() as ThemeName) || 'dark';
    applyTheme(theme);
    set({ theme, recentFiles: loadRecentFiles(), prefs: loadPrefs() });
    // Legacy-session banner — only meaningful when the persist middleware has
    // nothing newer; wait for hydration so a live auto-restore never races it.
    void store.ready.then(() => {
      if (state.docLoaded) return; // persist already restored a session
      import('@/engine/storage').then(({ loadSession }) =>
        loadSession().then((session) => {
          if (session && !state.docLoaded) {
            set({
              recovery: {
                fileName: session.fileName,
                pageCount: session.pages.length,
                updatedAt: session.updatedAt,
              },
            });
          }
        }),
      );
    });
  },

  setTheme(theme: ThemeName) {
    applyTheme(theme);
    set({ theme });
    logAction('theme', theme);
  },

  setPrefs(patch: Partial<EditorPrefs>) {
    const prefs = { ...state.prefs, ...patch };
    savePrefs(prefs);
    set({ prefs });
  },

  setSection(section: WorkflowSection) {
    set({ activeSection: section, activeTool: 'select', selectedAnnotationId: null });
  },

  setTool(tool: ToolType, patch: Partial<AppState> = {}) {
    set({ activeTool: tool, selectedAnnotationId: null, ...patch });
  },

  setDefaults(patch: Partial<ToolDefaults>) {
    set({ defaults: { ...state.defaults, ...patch } });
  },

  setZoom(zoom: number) {
    set({ zoom: Math.min(4, Math.max(0.25, zoom)) });
  },

  zoomIn() {
    store.setZoom(state.zoom * 1.2);
  },

  zoomOut() {
    store.setZoom(state.zoom / 1.2);
  },

  fitWidth(viewportWidthPx: number) {
    const page = state.pages[state.currentPageIndex];
    if (!page) return;
    const eff = page.rotation === 90 || page.rotation === 270 ? page.height : page.width;
    store.setZoom((viewportWidthPx - 48) / eff);
  },

  setViewMode(viewMode: 'single' | 'continuous') {
    set({ viewMode });
  },

  setCurrentPage(currentPageIndex: number) {
    set({ currentPageIndex: Math.max(0, Math.min(state.pages.length - 1, currentPageIndex)) });
  },

  toggleSidebar() {
    set({ sidebarOpen: !state.sidebarOpen });
  },

  /** Pin/unpin the page sidecar open (flex overlay stays until unpinned). */
  setSidebarOpen(sidebarOpen: boolean) {
    set({ sidebarOpen });
  },

  toast(message: string) {
    set({ toast: { message, at: Date.now() } });
  },

  openModal(modal: ModalId, linkTargetId: string | null = null) {
    set({ modal, linkTargetId });
  },

  closeModal() {
    set({ modal: null, linkTargetId: null });
  },

  select(id: string | null) {
    const ann = id ? state.annotations.find((a) => a.id === id) : null;
    // annotation selection supersedes the embedded-image card (Task 26)
    set({ selectedAnnotationId: id, propertiesOpen: !!ann, selectedImage: null });
  },

  /** Select WITHOUT toggling the properties sidebar. Used by the cover tools
   * (whiteout/redact): opening the panel re-centers the page, which yanks the
   * document sideways under the pointer mid-draw — placement work must not
   * move the canvas. Handles still appear; double-click opens Properties. */
  selectSilent(id: string | null) {
    set({ selectedAnnotationId: id, selectedImage: null });
  },

  // ---- document lifecycle ----

  /** Internal: load bytes into the editor (assumes decryptable/known doc). */
  async openBytes(bytes: Uint8Array, fileName: string, size: number, password?: string): Promise<void> {
    await store.ready; // hydration must land first — a late session restore must not clobber this doc
    invalidateImageAnalysis(); // Task 26: drop any cached XObject analysis for the previous file
    const { pdfDoc, pages } = await loadDocument(bytes, undefined, password);
    history = new HistoryManager({ annotations: [], pages });
    dirtySinceAutosave = false; // fresh baseline — autosave only after first edit
    set({
      fileName,
      fileBytes: bytes,
      pdfDoc,
      pages,
      annotations: [],
      currentPageIndex: 0,
      zoom: 1,
      docLoaded: true,
      activeSection: 'view',
      canUndo: false,
      canRedo: false,
      selectedAnnotationId: null,
      imageReplacements: [],
      selectedImage: null,
      recovery: null,
      passwordGate: null,
      recentFiles: addRecentFile(fileName, size),
    });
    store.toast(`Opened ${fileName}`);
  },

  async openFile(file: File): Promise<void> {
    // Non-PDF files route through the local conversion pipeline (images,
    // text family, Office/OpenDocument XML — see engine/convert.ts).
    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    if (!isPdf) {
      const route = routeForFileName(file.name);
      if (!route) {
        store.toast(`${file.name}: this format cannot be converted in-browser — see the Supported formats list`);
        return;
      }
      try {
        const result = await convertFileToPdfBytes(file);
        await store.openBytes(result.bytes, result.name, result.bytes.length);
        logAction('convert-open', file.name, route);
        store.toast(`Converted to PDF — ${result.note}`);
      } catch (error) {
        logCrash('convertOpen', error);
        store.toast(`Conversion failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      await store.openBytes(bytes, file.name, file.size);
    } catch (error) {
      if (error instanceof Error && error.name === 'PasswordException') {
        // Encrypted source — hand to the Unlock password gate (store the raw
        // bytes so we can retry with a password; pdf.js renders encrypted docs).
        set({ passwordGate: { fileName: file.name, bytes, size: file.size } });
        store.openModal('password');
        return;
      }
      logCrash('openFile', error);
      store.toast(`Could not open file: ${error instanceof Error ? error.message : 'unknown error'}`);
      throw error;
    }
  },

  /** Unlock flow: open an encrypted document with the user-provided password. */
  async openWithPassword(password: string): Promise<boolean> {
    const gate = state.passwordGate;
    if (!gate) return false;
    try {
      await store.openBytes(gate.bytes, gate.fileName, gate.size, password);
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'PasswordException') {
        store.toast('Wrong password — try again');
        return false;
      }
      logCrash('openWithPassword', error);
      store.toast('Could not open encrypted file');
      set({ passwordGate: null });
      return false;
    }
  },

  cancelPasswordGate() {
    set({ passwordGate: null });
  },

  async createBlank(): Promise<void> {
    await store.ready;
    try {
      const { createBlankPdf } = await import('@/engine/pdfExporter');
      const bytes = await createBlankPdf(1);
      const { pdfDoc, pages } = await loadDocument(bytes);
      history = new HistoryManager({ annotations: [], pages });
      dirtySinceAutosave = false;
      set({
        fileName: 'Untitled.pdf',
        fileBytes: bytes,
        pdfDoc,
        pages,
        annotations: [],
        currentPageIndex: 0,
        zoom: 1,
        docLoaded: true,
        activeSection: 'edit',
        canUndo: false,
        canRedo: false,
        selectedAnnotationId: null,
        recovery: null,
        recentFiles: addRecentFile('Untitled.pdf', bytes.length),
      });
      store.toast('Blank document created');
    } catch (error) {
      logCrash('createBlank', error);
      store.toast('Could not create blank document');
    }
  },

  goHome() {
    set({ activeSection: 'home', selectedAnnotationId: null, propertiesOpen: false });
  },

  dismissRecovery() {
    set({ recovery: null });
  },

  async restoreSession(): Promise<void> {
    await store.ready;
    const { loadSession, clearSession } = await import('@/engine/storage');
    const session = await loadSession();
    if (!session) {
      set({ recovery: null });
      return;
    }
    try {
      const bytes = new Uint8Array(session.fileBytes);
      const { pdfDoc } = await loadDocument(bytes);
      // Preserve session page sequence, rotations and blank insertions
      const restoredPages: PageInfo[] = session.pages.map((p, i) => ({ ...p, index: i }));
      history = new HistoryManager({ annotations: session.annotations, pages: restoredPages });
      dirtySinceAutosave = false; // restored state is already the saved session
      set({
        fileName: session.fileName,
        fileBytes: bytes,
        pdfDoc,
        pages: restoredPages,
        annotations: session.annotations,
        currentPageIndex: Math.min(session.currentPageIndex, restoredPages.length - 1),
        zoom: session.zoom,
        docLoaded: true,
        activeSection: 'view',
        recovery: null,
        canUndo: false,
        canRedo: false,
      });
      store.toast('Session restored');
    } catch (error) {
      // Password-protected autosave: loadDocument without a password throws
      // PasswordException. Previously this path DELETED the autosaved session
      // (data loss). Keep the session — the user can reopen the file with its
      // password and redo, or restore again.
      if (error instanceof Error && error.name === 'PasswordException') {
        store.toast('Saved session is password-protected — reopen the file with its password');
        set({ recovery: null });
        return;
      }
      logCrash('restoreSession', error);
      await clearSession();
      set({ recovery: null });
      store.toast('Session could not be restored');
    }
  },

  /** Legacy hook — the persist middleware now writes every change itself
   * (debounced + pagehide flush); this just collapses any pending write. */
  autosave() {
    void flushPersistNow();
  },

  /** Set the OCR language used for automatic conversion pre-passes. */
  setOcrLanguage(ocrLanguage: string) {
    set({ ocrLanguage });
  },

  // ---- annotations ----

  addAnnotation(ann: NewAnnotation<AnyAnnotation>): AnyAnnotation {
    const full = { ...ann, id: ann.id ?? uid() } as AnyAnnotation;
    commit([...state.annotations, full], state.pages, { selectedAnnotationId: full.id });
    return full;
  },

  /** Atomic multi-insert (e.g. edit-text = whiteout + replacement, one undo step). */
  addAnnotations(list: Array<NewAnnotation<AnyAnnotation>>): AnyAnnotation[] {
    if (!list.length) return [];
    const fulls = list.map((ann) => ({ ...ann, id: ann.id ?? uid() })) as AnyAnnotation[];
    commit([...state.annotations, ...fulls], state.pages, {
      selectedAnnotationId: fulls[fulls.length - 1].id,
    });
    return fulls;
  },

  /** Live update without history (drag move / resize in progress). */
  updateAnnotationLive(id: string, patch: Partial<AnyAnnotation> | Record<string, unknown>) {
    set({
      annotations: state.annotations.map((a) =>
        a.id === id ? ({ ...a, ...patch } as AnyAnnotation) : a,
      ),
    });
  },

  /**
   * Eraser gesture (live, no history): run one erase pass with the eraser path
   * so far over the page's ink strokes. Fully-hit strokes are removed,
   * partially-hit strokes split into their surviving runs — all in ONE state
   * update so the canvas never shows a torn intermediate. The gesture ends
   * with commitAnnotationHistory() (single undo step).
   * Returns the number of strokes touched by this pass.
   */
  eraseInkLive(pageIndex: number, path: Array<{ x: number; y: number }>, radius: number): number {
    const strokes = state.annotations.filter(
      (a): a is Extract<AnyAnnotation, { type: 'draw' }> =>
        a.type === 'draw' && a.pageIndex === pageIndex,
    );
    if (!strokes.length || path.length === 0) return 0;
    const result = eraseInkPass<Extract<AnyAnnotation, { type: 'draw' }>>(strokes, path, radius);
    if (result.erasedCount === 0) return 0;
    const removed = new Set(result.removedIds);
    const additions: AnyAnnotation[] = result.added.map((run) => ({
      ...run,
      id: uid(),
    }));
    set({
      annotations: [
        ...state.annotations.filter((a) => !removed.has(a.id)),
        ...additions,
      ],
    });
    return result.erasedCount;
  },

  /** Commit after live interaction ends — pushes one history entry. */
  commitAnnotationHistory() {
    commit(state.annotations, state.pages);
  },

  updateAnnotation(id: string, patch: Partial<AnyAnnotation> | Record<string, unknown>) {
    commit(
      state.annotations.map((a) =>
        a.id === id ? ({ ...a, ...patch } as AnyAnnotation) : a,
      ),
      state.pages,
    );
  },

  deleteAnnotation(id: string) {
    commit(
      state.annotations.filter((a) => a.id !== id),
      state.pages,
      { selectedAnnotationId: null, propertiesOpen: false },
      'delete',
    );
  },

  duplicateAnnotation(id: string): AnyAnnotation | null {
    const src = state.annotations.find((a) => a.id === id);
    if (!src) return null;
    const copy = { ...JSON.parse(JSON.stringify(src)), id: uid(), x: src.x + 12, y: src.y + 12 };
    commit([...state.annotations, copy], state.pages, { selectedAnnotationId: copy.id }, 'duplicate');
    return copy;
  },

  bringToFront(id: string) {
    const ann = state.annotations.find((a) => a.id === id);
    if (!ann) return;
    commit(
      [...state.annotations.filter((a) => a.id !== id), ann],
      state.pages,
      undefined,
      'bringToFront',
    );
  },

  // ---- page operations ----

  rotatePage(pageIndex: number, dir: 'cw' | 'ccw') {
    const pages = state.pages.map((p, i) => {
      if (i !== pageIndex) return p;
      const next = ((p.rotation + (dir === 'cw' ? 90 : 270)) % 360) as Rotation;
      return { ...p, rotation: next };
    });
    commit(state.annotations, pages, undefined, 'rotate');
  },

  rotateAllPages(dir: 'cw' | 'ccw') {
    const pages = state.pages.map((p) => ({
      ...p,
      rotation: ((p.rotation + (dir === 'cw' ? 90 : 270)) % 360) as Rotation,
    }));
    commit(state.annotations, pages, undefined, 'rotateAll');
  },

  deletePage(pageIndex: number) {
    if (state.pages.length <= 1) {
      store.toast('Cannot delete the only page');
      return;
    }
    const pages = state.pages
      .filter((_, i) => i !== pageIndex)
      .map((p, i) => ({ ...p, index: i }));
    // annotations on removed page are dropped; others reindexed
    const annotations = state.annotations
      .filter((a) => a.pageIndex !== pageIndex)
      .map((a) => ({
        ...a,
        pageIndex: a.pageIndex > pageIndex ? a.pageIndex - 1 : a.pageIndex,
      }));
    commit(annotations, pages, {
      currentPageIndex: Math.min(state.currentPageIndex, pages.length - 1),
    }, 'deletePage');
    store.toast('Page deleted');
  },

  insertBlankPage(afterIndex: number) {
    const ref = state.pages[Math.min(afterIndex, state.pages.length - 1)];
    const blank: PageInfo = {
      index: 0,
      originalIndex: -1,
      width: ref?.width ?? 612,
      height: ref?.height ?? 792,
      rotation: 0,
      baseRotation: 0,
      isBlank: true,
    };
    const pages = [...state.pages];
    pages.splice(afterIndex + 1, 0, blank);
    const fixed = pages.map((p, i) => ({ ...p, index: i }));
    const annotations = state.annotations.map((a) =>
      a.pageIndex > afterIndex ? { ...a, pageIndex: a.pageIndex + 1 } : a,
    );
    commit(annotations, fixed, { currentPageIndex: afterIndex + 1 }, 'insertPage');
    store.toast('Blank page inserted');
  },

  reorderPages(from: number, to: number) {
    const n = state.pages.length;
    if (from === to || from < 0 || to < 0 || from >= n || to >= n) return;
    const pages = [...state.pages];
    const [moved] = pages.splice(from, 1);
    pages.splice(to, 0, moved);
    // R2 fix (audit bug B9): walk the positional permutation by OBJECT
    // IDENTITY. The previous remap matched pages by (originalIndex, isBlank),
    // which is ambiguous — blank pages all share originalIndex -1 and merged
    // documents can legitimately contain the same source page twice, so a
    // findIndex by those fields could attach annotations to the wrong page.
    // Splice moves the exact same object references, so identity is precise.
    const oldPos = new Map<PageInfo, number>();
    state.pages.forEach((p, i) => oldPos.set(p, i));
    const mapping = new Map<number, number>();
    pages.forEach((p, newIdx) => {
      const oldIdx = oldPos.get(p);
      if (oldIdx !== undefined && !mapping.has(oldIdx)) mapping.set(oldIdx, newIdx);
    });
    const fixed = pages.map((p, i) => ({ ...p, index: i }));
    const annotations = state.annotations.map((a) => ({
      ...a,
      pageIndex: mapping.get(a.pageIndex) ?? a.pageIndex,
    }));
    commit(annotations, fixed, { currentPageIndex: to }, 'reorder');
  },

  applyPages(newPages: PageInfo[], newAnnotations?: AnyAnnotation[]) {
    const fixed = newPages.map((p, i) => ({ ...p, index: i }));
    // Same B9-class fix as reorderPages: when the caller passes a PERMUTED
    // sequence of the current page objects (PageReorganizer), annotations must
    // follow their page by object identity — sequence-position attachment
    // would leave them on whatever content lands at their old index.
    let annotations = newAnnotations ?? state.annotations;
    if (!newAnnotations) {
      const oldPos = new Map<PageInfo, number>();
      state.pages.forEach((p, i) => oldPos.set(p, i));
      const mapping = new Map<number, number>();
      newPages.forEach((p, newIdx) => {
        const oldIdx = oldPos.get(p);
        if (oldIdx !== undefined && !mapping.has(oldIdx)) mapping.set(oldIdx, newIdx);
      });
      const isPermutation = mapping.size === state.pages.length;
      if (isPermutation) {
        annotations = state.annotations.map((a) => ({
          ...a,
          pageIndex: mapping.get(a.pageIndex) ?? a.pageIndex,
        }));
      }
    }
    commit(annotations, fixed, undefined, 'applyPages');
  },

  setPdfDoc(pdfDoc: PdfDocumentProxy) {
    clearRenderCache(); // backing document object changed — rasters are stale
    set({ pdfDoc });
  },

  /** Replace the whole document (merge result / image→pdf). History resets. */
  replaceDocument(bytes: Uint8Array, pdfDoc: PdfDocumentProxy, pages: PageInfo[], fileName?: string) {
    history = new HistoryManager({ annotations: state.annotations, pages });
    markDirty();
    clearRenderCache(); // new backing document — rasters are stale
    set({
      fileBytes: bytes,
      pdfDoc,
      pages,
      fileName: fileName ?? state.fileName,
      currentPageIndex: 0,
      canUndo: false,
      canRedo: false,
      selectedAnnotationId: null,
      propertiesOpen: false,
    });
    logAction('replace-doc', fileName ?? state.fileName, `${pages.length} pages`);
  },

  // ---- history ----

  undo() {
    if (!history) return;
    const snap = history.undo();
    if (!snap) return;
    markDirty(); // state diverged from the last saved copy
    set({
      annotations: snap.annotations,
      pages: snap.pages,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      selectedAnnotationId: null,
    });
    logAction('undo');
  },

  redo() {
    if (!history) return;
    const snap = history.redo();
    if (!snap) return;
    markDirty();
    set({
      annotations: snap.annotations,
      pages: snap.pages,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      selectedAnnotationId: null,
    });
    logAction('redo');
  },

  // ---- background tasks (OCR etc.) ----

  setBackgroundTask(task: BackgroundTask | null) {
    set({ backgroundTask: task });
  },

  setWatermark(watermark: WatermarkConfig | null) {
    set({ watermark });
    logAction('watermark', watermark ? watermark.text : 'off');
  },

  setBates(bates: BatesNumberConfig | null) {
    set({ bates });
    logAction('bates', bates ? 'on' : 'off');
  },

  setHeaderFooter(headerFooter: HeaderFooterConfig | null) {
    set({ headerFooter });
    logAction('headerfooter', headerFooter ? 'on' : 'off');
  },

  setFlattenForms(flattenForms: boolean) {
    set({ flattenForms });
  },

  setFlattenAnnotations(flattenAnnotations: boolean) {
    set({ flattenAnnotations });
    logAction('flatten-annotations', flattenAnnotations ? 'on' : 'off');
  },

  // ---- image XObject replacement (Task 26) ----

  addImageReplacement(rep: Omit<ImageReplacement, 'id'>): void {
    const id = newReplacementId();
    const cur = store.getSnapshot().imageReplacements;
    set({
      imageReplacements: [
        ...cur.filter((x) => !(x.pageIndex === rep.pageIndex && x.imageName === rep.imageName)),
        { ...rep, id },
      ],
    });
    logAction('image-replace', `p${rep.pageIndex}/${rep.imageName}`, rep.fileName);
  },

  removeImageReplacement(id: string): void {
    set({ imageReplacements: store.getSnapshot().imageReplacements.filter((x) => x.id !== id) });
    logAction('image-replace-reset', id);
  },

  selectImage(selectedImage: { pageIndex: number; imageName: string } | null): void {
    // opening the panel mirrors store.select() behavior for annotations
    set({ selectedImage, propertiesOpen: !!selectedImage });
  },

  // ---- crop ----

  setPageCrop(pageIndex: number, crop: CropRect | null) {
    const pages = state.pages.map((p, i) => {
      if (i !== pageIndex) return p;
      const next = { ...p };
      if (crop) next.crop = crop;
      else delete next.crop;
      return next;
    });
    commit(state.annotations, pages, undefined, 'crop');
  },

  setAllPagesCrop(crop: CropRect) {
    const pages = state.pages.map((p) => {
      // clamp the same crop rect to each page's effective (rotated) bounds
      const effW = p.rotation === 90 || p.rotation === 270 ? p.height : p.width;
      const effH = p.rotation === 90 || p.rotation === 270 ? p.width : p.height;
      const x = Math.max(0, Math.min(crop.x, effW - 12));
      const y = Math.max(0, Math.min(crop.y, effH - 12));
      const width = Math.max(12, Math.min(crop.width, effW - x));
      const height = Math.max(12, Math.min(crop.height, effH - y));
      return { ...p, crop: { x, y, width, height } };
    });
    commit(state.annotations, pages, undefined, 'cropAll');
  },

  /** Trim fixed margins off every targeted page's edges (Organize → Crop margins). */
  setCropMargins(
    margins: { top: number; bottom: number; left: number; right: number },
    scope: 'all' | 'odd' | 'even',
  ) {
    let applied = 0;
    const pages = state.pages.map((p, i) => {
      // 1-based display parity: "odd pages" = 1st, 3rd, … (index 0, 2, …)
      const want = scope === 'all' || (scope === 'odd' ? i % 2 === 0 : i % 2 === 1);
      if (!want) return p;
      applied++;
      const eff = effectiveDims(p.width, p.height, p.rotation);
      return { ...p, crop: cropFromMargins(eff.width, eff.height, margins) };
    });
    commit(state.annotations, pages, undefined, 'cropMargins');
    set({ cropMarginsPreview: null });
    store.toast(`Crop applied to ${applied} page${applied === 1 ? '' : 's'}`);
  },

  /** Live on-page preview of the pending margins crop (visual only). */
  setCropMarginsPreview(preview: { pageIndex: number; rect: CropRect } | null) {
    const cur = state.cropMarginsPreview;
    if (cur === preview) return;
    if (
      cur &&
      preview &&
      cur.pageIndex === preview.pageIndex &&
      cur.rect.x === preview.rect.x &&
      cur.rect.y === preview.rect.y &&
      cur.rect.width === preview.rect.width &&
      cur.rect.height === preview.rect.height
    ) {
      return;
    }
    set({ cropMarginsPreview: preview });
  },

  clearAllCrops() {
    const pages = state.pages.map((p) => {
      if (!p.crop) return p;
      const next = { ...p };
      delete next.crop;
      return next;
    });
    commit(state.annotations, pages, undefined, 'cropReset');
    store.toast('Crops reset');
  },

  setSaving(saving: boolean) {
    set({ saving, ...(saving ? {} : { lastSavedAt: Date.now() }) });
  },

  updateBackgroundTaskProgress(id: string, progress: number) {
    if (state.backgroundTask?.id === id) {
      set({ backgroundTask: { ...state.backgroundTask, progress } });
    }
  },

  clearRecent() {
    set({ recentFiles: clearRecentFiles() });
  },
};

export function useAppStore(): AppState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * Subscribe to ONE derived slice of state. Re-renders only when the selected
 * value changes (equality-checked, Object.is by default — pass a custom
 * `isEqual` for structural comparison). Selectors must return stable refs or
 * primitives: Map.get of `annotationsByPage`, arrays from state, numbers,
 * strings. Never return freshly-built objects/arrays from the selector.
 */
export function useAppSelector<T>(
  selector: (s: AppState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const lastRef = useRef<{ snap: AppState; value: T } | null>(null);
  const getSelection = (): T => {
    const snap = store.getSnapshot();
    const last = lastRef.current;
    if (last && last.snap === snap) return last.value;
    const value = selector(snap);
    if (last && isEqual(last.value, value)) {
      lastRef.current = { snap, value: last.value };
      return last.value;
    }
    lastRef.current = { snap, value };
    return value;
  };
  return useSyncExternalStore(store.subscribe, getSelection, getSelection);
}
