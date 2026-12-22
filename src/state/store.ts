// Global state store — the public actions facade. spec: docs/ARCHITECTURE.md §4
//
// The store is split (Task 30, tech-debt #4) into:
//   appState.ts   — AppState shape + initialState (types only)
//   normalize.ts  — session-restore annotation schema migration
//   storeCore.ts  — zustand vanilla store + persist middleware (IndexedDB),
//                   state mirror, HistoryManager commit path, hydration gate,
//                   useAppStore/useAppSelector hooks
//   actions/*     — document lifecycle, annotation and page action groups,
//                   each receiving the core through an injected ctx
//   store.ts (this file) — rehydrateDocument, the base facade (small tools +
//                   the openBytes pivot) and the composition of all groups
//                   into the single `store` object.
//
// The public surface is unchanged from the pre-split monolith: `store`,
// useAppStore, useAppSelector and the AppState/ModalId/ToolDefaults types,
// so no component or E2E hook is touched by the split.

import { HistoryManager } from '@/engine/historyManager';
import { logAction, logCrash } from '@/engine/audit';
import {
  loadPrefs,
  loadRecentFiles,
  loadTheme,
  savePrefs,
  type EditorPrefs,
} from '@/engine/storage';
import type { ToastKind } from './appState';
import { invalidateImageAnalysis } from '@/engine/imageReplaceShared';
import { destroyPdfDoc, loadDocument, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { SearchMatch, SearchRect, SearchStatus } from '@/engine/textSearch';
import type { BookmarkItem } from '@/engine/bookmarks';
// VALUE imports from engine/bookmarks would drag pdf-lib into the first-load
// graph (Task 86 diet) — the cap is duplicated here as a literal; the engine
// re-clamps on write, so drift is impossible to exploit.
const MAX_BOOKMARK_LEVEL = 3;
import type { ThemeName, ToolType, WorkflowSection, PageInfo, AnyAnnotation } from './types';

import { initialState, EMPTY_SEARCH_MATCHES, type AppState, type ModalId, type NewAnnotation, type ToolDefaults } from './appState';
import { normalizeAnnotations } from './normalize';
import {
  PERSIST_NAME,
  applyTheme,
  commit,
  flushPersistNow,
  getHistory,
  getState,
  idbPersistStorage,
  ready,
  registerRehydrate,
  set,
  setHistory,
  uid,
  useAppSelector,
  useAppStore,
  zustandSnapshot,
  zustandSubscribe,
} from './storeCore';
import { annotationActions } from './actions/annotationActions';
import { attachmentActions, clearPendingAttachmentOp } from './actions/attachmentActions';
import { documentActions } from './actions/documentActions';
import { pageActions } from './actions/pageActions';

// re-exported for compatibility with the pre-split import surface
export type { AppState, ModalId, NewAnnotation, ToolDefaults } from './appState';
export { useAppSelector, useAppStore } from './storeCore';

/** Toast without going through the composed object (used by the base facade
 * and rehydrate before/without self-references). Task 90: toasts carry an
 * optional kind — 'success' (default, green check) | 'info' | 'warn' — so
 * guidance toasts ("scanned pages need OCR first") no longer masquerade as
 * success confirmations behind a green checkmark. */
const toastNow = (message: string, kind: ToastKind = 'success') =>
  set({ toast: { message, at: Date.now(), kind } });

/** Task 56: late-bound attachment hydration hook — base.openBytes triggers
 * source-attachment parsing through this indirection instead of calling the
 * attachment action group directly. A direct call would create a circular
 * type-inference chain (base → attachmentApi → ctx → base.openBytes) that
 * collapses the composed store type to `any` downstream (debugHook,
 * ProtectModals implicit-any cascade). */
let loadSourceAttachmentsHook: ((bytes: Uint8Array) => void) | null = null;

/** Reload the persisted document (pdfDoc is not serializable) after hydration. */
async function rehydrateDocument(): Promise<void> {
  // M-08: a stashed signature-gate op belongs to a specific document moment —
  // a session restore must never inherit one (defensive: nothing can open a
  // document before hydration, but the reset is the same at every swap site).
  clearPendingAttachmentOp();
  const s = getState();
  if (!s.fileBytes || s.pages.length === 0 || s.pdfDoc) return;
  try {
    const { pdfDoc } = await loadDocument(s.fileBytes);
    if (getState().pdfDoc) return; // user opened another file meanwhile
    const restoredPages: PageInfo[] = s.pages.map((p, i) => ({ ...p, index: i }));
    // M-10: page context is known here — normalizeAnnotations clamps every
    // restored annotation's pageIndex into [0, restoredPages.length-1].
    const restoredAnnotations = normalizeAnnotations(s.annotations, restoredPages.length);
    setHistory(new HistoryManager({ annotations: restoredAnnotations, pages: restoredPages }));
    set({
      fileName: s.fileName || 'document.pdf',
      pdfDoc,
      pages: restoredPages,
      annotations: restoredAnnotations,
      // M-06-class clamp: Math.min alone trusted a persisted negative index;
      // a non-finite one (IDB clones NaN verbatim) must fall back to 0 too.
      currentPageIndex: Math.max(
        0,
        Math.min(restoredPages.length - 1, Number.isFinite(s.currentPageIndex) ? s.currentPageIndex : 0),
      ),
      docLoaded: true,
      activeSection: 'view',
      recovery: null,
      canUndo: false,
      canRedo: false,
      selectedAnnotationId: null,
      searchOpen: false,
      searchStatus: 'idle' as SearchStatus,
      searchMatches: EMPTY_SEARCH_MATCHES,
      searchRectsByPage: new Map<number, SearchRect[]>(),
      searchActiveMatch: -1,
      // Task 93: the restored session is a PDF — reader/reflow never survive
      // a reload anyway (transient), but a manual restore mid-EPUB must close
      // the reader so the editor is visible
      reflowOpen: false,
      epubDoc: null,
      epubChapter: 0,
      epubTocOpen: false,
    });
    void import('@/engine/storage').then(({ clearSession }) => clearSession()); // legacy copy superseded
    toastNow('Previous session restored');
    logAction('session-restored', s.fileName, `${restoredPages.length} pages`);
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      // Encrypted autosave — route through the Unlock gate (data is NOT lost;
      // the persisted state stays until the user opens the file with its password).
      set({
        passwordGate: { fileName: s.fileName || 'document.pdf', bytes: s.fileBytes, size: s.fileBytes.length },
      });
      set({ modal: 'password' });
      return;
    }
    logCrash('sessionRestore', error);
    await idbPersistStorage.removeItem(PERSIST_NAME);
    toastNow('Saved session could not be restored');
  }
}

// ---- base facade: hydration-aware plumbing + the openBytes pivot ----
// Methods that other action groups call back into (toast/openModal/select/
// setZoom/openBytes/getSnapshot/subscribe) live HERE so the composed object
// needs no self-references (no circular type inference, no TDZ hazards).

const base = {
  subscribe(listener: () => void) {
    return zustandSubscribe(listener);
  },

  getSnapshot(): AppState {
    return zustandSnapshot();
  },

  /** Resolves once the persisted session has (not) been read from IndexedDB —
   * document-opening actions await it so hydration can never clobber them. */
  ready,

  init() {
    const theme = (loadTheme() as ThemeName) || 'dark';
    applyTheme(theme);
    set({ theme, recentFiles: loadRecentFiles(), prefs: loadPrefs() });
    // Legacy-session banner — only meaningful when the persist middleware has
    // nothing newer; wait for hydration so a live auto-restore never races it.
    void ready.then(() => {
      if (getState().docLoaded) return; // persist already restored a session
      import('@/engine/storage').then(({ loadSession }) =>
        loadSession().then((session) => {
          if (session && !getState().docLoaded) {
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
    const prefs = { ...getState().prefs, ...patch };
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
    set({ defaults: { ...getState().defaults, ...patch } });
  },

  setZoom(zoom: number) {
    // Non-finite guard: NaN/±Infinity must never poison the session — IDB
    // structured clone round-trips a NaN verbatim, and a persisted NaN zoom
    // would NaN every coordinate on every page (Math.max(0.25, NaN) = NaN).
    if (!Number.isFinite(zoom)) return;
    set({ zoom: Math.min(4, Math.max(0.25, zoom)) });
  },

  zoomIn() {
    base.setZoom(getState().zoom * 1.2);
  },

  zoomOut() {
    base.setZoom(getState().zoom / 1.2);
  },

  fitWidth(viewportWidthPx: number) {
    const s = getState();
    const page = s.pages[s.currentPageIndex];
    if (!page) return;
    const eff = page.rotation === 90 || page.rotation === 270 ? page.height : page.width;
    // Task 93 — two-page spread: "Fit" must fit the SPREAD (both pages plus
    // the 16px gutter), not double-size one page. The cover spread renders
    // alone (book pairing), so it fits like a single page.
    const spread = s.twoPage && s.pages.length > 1 && s.currentPageIndex > 0 ? 2 : 1;
    base.setZoom((viewportWidthPx - 48 - (spread - 1) * 16) / (eff * spread));
  },

  // ---- Task 93: reflow reading view (transient) ----

  /** Toggle the reflow column over the page canvas. Re-opening a new document
   *  closes it (openBytes) — the extracted text belongs to the old doc. */
  toggleReflow() {
    const open = !getState().reflowOpen;
    set({ reflowOpen: open });
    logAction('view', open ? 'reflow-open' : 'reflow-close');
  },

  setReflowOpen(reflowOpen: boolean) {
    set({ reflowOpen });
  },

  setReflowFontSize(reflowFontSize: number) {
    if (!Number.isFinite(reflowFontSize)) return;
    set({ reflowFontSize: Math.round(Math.min(32, Math.max(12, reflowFontSize))) });
  },

  setReflowColumnWidth(reflowColumnWidth: 0 | 1 | 2) {
    set({ reflowColumnWidth });
  },

  // ---- Task 93: EPUB reading (transient — books are never persisted) ----

  /** Open an EPUB into the dedicated reader. Parsing is a dynamic import so
   *  JSZip only loads when a book is actually opened (first-load diet). */
  async openEpub(file: File): Promise<void> {
    await ready;
    set({ pendingModal: null }); // quick-tool promises are PDF-only
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { loadEpub, loadEpubProgress } = await import('@/engine/epub');
      const book = await loadEpub(bytes, file.name);
      const progress = loadEpubProgress(book.progressKey);
      set({
        epubDoc: book,
        epubChapter: progress && progress.chapter < book.chapters.length ? progress.chapter : 0,
        epubTocOpen: false,
        modal: null,
        recovery: null,
        recentFiles: (await import('@/engine/storage')).addRecentFile(file.name, file.size),
      });
      logAction('epub-open', file.name, `${book.chapters.length} chapters${progress ? ', position restored' : ''}`);
      toastNow(`Opened ${book.title || file.name} — ${book.chapters.length} chapter${book.chapters.length === 1 ? '' : 's'}`);
    } catch (error) {
      logCrash('epubOpen', error);
      toastNow(`Could not open EPUB: ${error instanceof Error ? error.message : 'unknown error'}`, 'warn');
    }
  },

  /** Close the reader (back arrow / Escape): whatever was behind it (welcome
   *  or editor) shows again; the reading position is already saved. */
  closeEpub() {
    set({ epubDoc: null, epubChapter: 0, epubTocOpen: false });
    logAction('epub-close', getState().fileName || '(book)');
  },

  setEpubChapter(epubChapter: number) {
    const book = getState().epubDoc;
    if (!book) return;
    const clamped = Math.max(0, Math.min(book.chapters.length - 1, epubChapter));
    set({ epubChapter: clamped, epubTocOpen: false });
  },

  toggleEpubToc() {
    set({ epubTocOpen: !getState().epubTocOpen });
  },

  setEpubTocOpen(epubTocOpen: boolean) {
    set({ epubTocOpen });
  },

  setViewMode(viewMode: 'single' | 'continuous') {
    set({ viewMode });
  },

  /** Task 93: two-page book-spread layout (persisted with the session like
   *  viewMode). Direct set — the toolbar toggle passes the next value. */
  setTwoPage(twoPage: boolean) {
    set({ twoPage });
    logAction('view', twoPage ? 'two-page' : 'single-page');
  },

  toggleTwoPage() {
    base.setTwoPage(!getState().twoPage);
  },

  setCurrentPage(currentPageIndex: number) {
    set({ currentPageIndex: Math.max(0, Math.min(getState().pages.length - 1, currentPageIndex)) });
  },

  // ---- Ctrl+F search (task 83; transient UI state — never persisted) ----

  openSearch() {
    set({ searchOpen: true });
  },

  /** Closes the bar and clears matches/highlights; the query text is kept
   *  (Chrome find-bar behavior — reopening restores the last needle). */
  closeSearch() {
    set({
      searchOpen: false,
      searchStatus: 'idle' as SearchStatus,
      searchMatches: EMPTY_SEARCH_MATCHES,
      searchRectsByPage: new Map<number, SearchRect[]>(),
      searchActiveMatch: -1,
    });
  },

  setSearchQuery(searchQuery: string) {
    set({ searchQuery });
  },

  setSearchCase(searchCaseSensitive: boolean) {
    set({ searchCaseSensitive });
  },

  /** Publishes a finished (or started) search pass and activates match 0. */
  setSearchResults(matches: SearchMatch[], rectsByPage: Map<number, SearchRect[]>, status: SearchStatus) {
    set({
      searchMatches: matches,
      searchRectsByPage: rectsByPage,
      searchStatus: status,
      searchActiveMatch: matches.length ? 0 : -1,
    });
  },

  setActiveMatch(searchActiveMatch: number) {
    set({ searchActiveMatch });
  },


  toggleSidebar() {
    set({ sidebarOpen: !getState().sidebarOpen });
  },

  /** Pin/unpin the page sidecar open (flex overlay stays until unpinned). */
  setSidebarOpen(sidebarOpen: boolean) {
    set({ sidebarOpen });
  },

  /** Task 92: immersive view — hide the app header, tool row and status bar
   *  so the document fills the window (H or the header button; Esc restores).
   *  Entering announces the escape hatches once via an info toast. */
  toggleChromeHidden() {
    const hidden = !getState().chromeHidden;
    set({ chromeHidden: hidden });
    if (hidden) toastNow('Immersive view — press H or Esc to bring the menus back', 'info');
    logAction('chrome', hidden ? 'hidden' : 'shown');
  },

  /** Direct set (hotspot hover / Escape restore) — no announcement. */
  setChromeHidden(chromeHidden: boolean) {
    set({ chromeHidden });
  },

  toast(message: string, kind?: ToastKind) {
    toastNow(message, kind);
  },

  openModal(modal: ModalId, linkTargetId: string | null = null) {
    set({ modal, linkTargetId });
  },

  closeModal() {
    set({ modal: null, linkTargetId: null });
  },

  // ---- bookmarks (document outline) editor — Task 91 ----

  toggleBookmarksDrawer() {
    set({ bookmarksOpen: !getState().bookmarksOpen });
  },

  /** Replace the whole list (drawer ops may batch). */
  setBookmarks(items: BookmarkItem[]) {
    set({ bookmarks: items });
  },

  /** Add a bookmark for the current page (level 0, appended at the end). */
  addBookmark() {
    const s = getState();
    const page = s.pages[s.currentPageIndex];
    if (!page) return;
    const items = [...s.bookmarks, {
      id: uid(),
      title: `Page ${s.currentPageIndex + 1}`,
      pageIndex: s.currentPageIndex,
      level: 0,
    }];
    set({ bookmarks: items, bookmarksOpen: true });
    logAction('bookmark-add', s.fileName, `page ${s.currentPageIndex + 1}`);
  },

  updateBookmark(id: string, patch: { title?: string; pageIndex?: number }) {
    set({ bookmarks: getState().bookmarks.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
  },

  /** Nest one level deeper (max 3); only legal when an earlier item sits at
   *  the same level (it becomes the parent). */
  indentBookmark(id: string) {
    const s = getState();
    const idx = s.bookmarks.findIndex((b) => b.id === id);
    if (idx <= 0) return;
    const item = s.bookmarks[idx];
    const prev = s.bookmarks[idx - 1];
    if (item.level >= prev.level + 1 || item.level >= MAX_BOOKMARK_LEVEL) return;
    set({ bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, level: b.level + 1 } : b)) });
  },

  /** Flatten one level (min 0). */
  outdentBookmark(id: string) {
    const s = getState();
    set({ bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, level: Math.max(0, b.level - 1) } : b)) });
  },

  /** Swap with the adjacent flat-list entry (up = −1, down = +1). */
  moveBookmark(id: string, dir: -1 | 1) {
    const s = getState();
    const idx = s.bookmarks.findIndex((b) => b.id === id);
    const next = idx + dir;
    if (idx < 0 || next < 0 || next >= s.bookmarks.length) return;
    const items = [...s.bookmarks];
    [items[idx], items[next]] = [items[next], items[idx]];
    set({ bookmarks: items });
  },

  deleteBookmark(id: string) {
    set({ bookmarks: getState().bookmarks.filter((b) => b.id !== id) });
  },

  // ---- signature fields (Sign-Here overlay + DSC preselect) — Task 91 ----

  /** Overlay click: stash the target field, then open the DSC modal. */
  openDscForField(field: { refNum: number; name: string; page: number | null }) {
    set({
      sigFieldTarget: { refNum: field.refNum, name: field.name, page: field.page ?? 0 },
      modal: 'dsc',
      linkTargetId: null,
    });
    logAction('sign-here', field.name, `field ${field.refNum}${field.page ? ` page ${field.page}` : ''}`);
  },

  setSigFieldTarget(target: { refNum: number; name: string; page: number } | null) {
    set({ sigFieldTarget: target });
  },

  select(id: string | null) {
    const ann = id ? getState().annotations.find((a) => a.id === id) : null;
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
    await ready; // hydration must land first — a late session restore must not clobber this doc
    invalidateImageAnalysis(); // Task 26: drop any cached XObject analysis for the previous file
    clearPendingAttachmentOp(); // Task 56: a stashed signature-gate op must never leak across documents
    const { pdfDoc, pages } = await loadDocument(bytes, undefined, password);
    const prevDoc = getState().pdfDoc;
    setHistory(new HistoryManager({ annotations: [], pages }));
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
      // Bug-Hunt B8 — export-time configs are per-document; openBytes used to
      // leak doc A's watermark/Bates/header-footer into doc B (unlike the
      // attachments family, which IS reset — inconsistent, now consistent).
      watermark: null,
      bates: null,
      headerFooter: null,
      // Task 56: attachments reset to empty until the async source parse lands
      // (loadSourceAttachments hydrates embedded files + signature scan)
      attachments: [],
      attachmentsOpenOnLaunch: false,
      attachmentsDrawerOpen: false,
      hasDigitalSignatures: false,
      signatureGateAck: false,
      // Task 91: bookmarks + signature fields are per-document — reset until
      // the async source parse lands (hydrateDocExtras, off the open path)
      bookmarks: [],
      bookmarksOpen: false,
      sigFields: [],
      sigFieldTarget: null,
      recovery: null,
      passwordGate: null,
      // task 83: search highlights belong to the previous document — the bar
      // closes and the needle is dropped with it (no stale match navigation
      // pointing into doc B's pages)
      searchOpen: false,
      searchQuery: '',
      searchStatus: 'idle' as SearchStatus,
      searchMatches: EMPTY_SEARCH_MATCHES,
      searchRectsByPage: new Map<number, SearchRect[]>(),
      searchActiveMatch: -1,
      // Task 93: reflow text + the EPUB reader belong to the previous file —
      // a PDF open must land in the editor, never inside a stale reflow column
      // or behind a still-open book
      reflowOpen: false,
      epubDoc: null,
      epubChapter: 0,
      epubTocOpen: false,
      recentFiles: (await import('@/engine/storage')).addRecentFile(fileName, size),
    });
    // Task 56: hydrate source attachments + signature scan off the open path
    // (parse must not delay first render; identity-guarded against doc switch;
    // hook is bound after the attachment action group exists — see its comment)
    loadSourceAttachmentsHook?.(bytes);
    // Task 91: hydrate the outline + signature-field listings the same way —
    // dynamic imports keep pdf-lib off the critical path (identity-guarded:
    // a doc switch mid-parse discards the stale result)
    void (async () => {
      try {
        const [{ loadBookmarks }, { listSignatureFields }] = await Promise.all([
          import('@/engine/bookmarks'),
          import('@/engine/sign/pdfsign'),
        ]);
        const [bms, sigs] = await Promise.all([loadBookmarks(bytes), listSignatureFields(bytes)]);
        if (getState().fileBytes !== bytes) return; // the user opened another file
        set({ bookmarks: bms, sigFields: sigs });
        logAction('doc-extras', fileName, `${bms.length} bookmarks, ${sigs.length} sig fields`);
      } catch {
        // non-fatal: outline/field listing is best-effort
      }
    })();
    // M-04: the previous document's pdf.js proxy is unreferenced now — tear
    // down its worker and parsed data AFTER the swap (in-flight renders on it
    // reject; the render hook's cancel/epoch handling discards them).
    destroyPdfDoc(prevDoc);
    toastNow(`Opened ${fileName}`);
    // Quick-tools flow: a WelcomeScreen card picked this file to jump straight
    // into a tool — open the promised modal now that the document is loaded.
    // (Encrypted opens resolve here only after the password gate succeeds.)
    const pendingModal = getState().pendingModal;
    if (pendingModal) set({ pendingModal: null, modal: pendingModal, linkTargetId: null });
  },

  /** Task 91: swap the document bytes for the Clean-Scan rebuild. The engine
   *  guarantees the page ORDER, COUNT and SIZES are preserved (out-of-scope
   *  pages are copied verbatim), so annotations and export configs survive;
   *  the session history resets (the apply IS the user's commit). */
  async applyCleanedScan(bytes: Uint8Array, fileName: string): Promise<void> {
    const prevDoc = getState().pdfDoc;
    const { pdfDoc, pages } = await loadDocument(bytes, undefined, undefined);
    if (pages.length !== getState().pages.length) {
      // defensive: the rebuild always keeps the page count — never half-swap
      destroyPdfDoc(pdfDoc);
      toastNow('Cleaned scan returned a different page count — reload aborted', 'warn');
      return;
    }
    invalidateImageAnalysis(); // cleaned pages carry new image XObjects
    clearPendingAttachmentOp();
    setHistory(new HistoryManager({ annotations: getState().annotations, pages }));
    set({
      fileName,
      fileBytes: bytes,
      pdfDoc,
      pages,
      currentPageIndex: Math.min(getState().currentPageIndex, pages.length - 1),
      docLoaded: true,
      selectedImage: null,
      reflowOpen: false,
      epubDoc: null,
      epubChapter: 0,
      epubTocOpen: false,
      // the raster rebuild strips signatures and outlines from the bytes —
      // the listings must not claim otherwise
      hasDigitalSignatures: false,
      signatureGateAck: false,
      bookmarks: [],
      bookmarksOpen: false,
      sigFields: [],
      sigFieldTarget: null,
      recovery: null,
      passwordGate: null,
    });
    destroyPdfDoc(prevDoc);
    void (async () => {
      try {
        const { listSignatureFields } = await import('@/engine/sign/pdfsign');
        if (getState().fileBytes !== bytes) return;
        set({ sigFields: await listSignatureFields(bytes) });
      } catch {
        // best-effort
      }
    })();
    logAction('scan-cleanup-apply', fileName, `${pages.length} pages`);
    toastNow(`Cleaned scan applied — ${fileName}`);
  },
};

// ---- composition ----
// One ctx across all groups; every cross-action call (toast/openModal/
// openBytes/getSnapshot) resolves against `base`, never against the composed
// object — so group modules stay free of circular imports.

const ctx = {
  getState,
  set,
  commit,
  uid,
  getHistory,
  setHistory,
  ready,
  toast: toastNow,
  openModal: (modal: ModalId, linkTargetId: string | null = null) => base.openModal(modal, linkTargetId),
  openBytes: base.openBytes,
  openEpub: base.openEpub,
  flushPersistNow,
};

const attachmentApi = attachmentActions(ctx);
loadSourceAttachmentsHook = (bytes) => void attachmentApi.loadSourceAttachments(bytes);

// Task 56: a flat Object.assign with FIVE sources escapes TypeScript's typed
// overloads (lib.es2015 covers 2..4 sources) and falls back to
// `(...sources: any[]) => any` — silently collapsing `store` to `any` and
// cascading implicit-any errors through every consumer. Nesting keeps every
// call inside the typed overloads so the intersection type survives.
export const store = Object.assign(
  Object.assign(
    Object.assign(
      Object.assign(base, documentActions(ctx)),
      annotationActions(ctx),
    ),
    pageActions(ctx),
  ),
  attachmentApi,
);

// The persist middleware's rehydrate callback fires before this module's eval
// completes, so the session loader registers through the core's late hook.
registerRehydrate(() => void rehydrateDocument());
