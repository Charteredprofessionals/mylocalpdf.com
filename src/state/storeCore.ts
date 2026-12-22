// Store core — the engine room of the global state store. spec: docs/ARCHITECTURE.md §4
// Extracted from store.ts (Task 30 store split, tech-debt #4). This module
// owns everything that is NOT an action: the zustand vanilla store wrapped in
// the persist middleware (whole working session → IndexedDB via idb-keyval,
// debounced trailing write flushed on pagehide), the module-level state
// mirror, the HistoryManager commit path, the hydration gate and the
// useAppStore / useAppSelector hooks. The public actions facade lives in
// store.ts and composes action groups from ./actions/* over this core.

import { useRef, useSyncExternalStore } from 'react';
import { createStore } from 'zustand/vanilla';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import { HistoryManager } from '@/engine/historyManager';
import { logAction } from '@/engine/audit';
import { saveTheme } from '@/engine/storage';

import { initialState, type AppState } from './appState';
import { normalizeAnnotations } from './normalize';
import type { AnyAnnotation, PageInfo, ThemeName } from './types';

/** Fields written to IndexedDB by the persist middleware (everything needed
 * to bring the exact working session back on the next launch). pdfDoc,
 * annotationsByPage (derived) and all transient UI state are excluded. */
export interface PersistedState {
  fileName: string;
  fileBytes: Uint8Array | null; // structured-cloned into IDB — no base64, no JSON
  pages: PageInfo[];
  annotations: AnyAnnotation[];
  currentPageIndex: number;
  zoom: number;
  viewMode: 'single' | 'continuous';
  /** Task 93: two-page book-spread layout — persisted like viewMode. */
  twoPage: boolean;
  defaults: AppState['defaults'];
  theme: ThemeName;
  prefs: AppState['prefs'];
  watermark: AppState['watermark'];
  bates: AppState['bates'];
  headerFooter: AppState['headerFooter'];
  flattenForms: boolean;
  flattenAnnotations: boolean;
  imageReplacements: AppState['imageReplacements'];
  attachments: AppState['attachments'];
  attachmentsOpenOnLaunch: boolean;
  hasDigitalSignatures: boolean;
  signatureGateAck: boolean;
  activeSection: AppState['activeSection'];
  ocrLanguage: string;
}

export const PERSIST_NAME = 'pdfedito-session';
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
    twoPage: s.twoPage,
    defaults: s.defaults,
    theme: s.theme,
    prefs: s.prefs,
    watermark: s.watermark,
    bates: s.bates,
    headerFooter: s.headerFooter,
    flattenForms: s.flattenForms,
    flattenAnnotations: s.flattenAnnotations,
    imageReplacements: s.imageReplacements,
    attachments: s.attachments,
    attachmentsOpenOnLaunch: s.attachmentsOpenOnLaunch,
    hasDigitalSignatures: s.hasDigitalSignatures,
    signatureGateAck: s.signatureGateAck,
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

/** Bug-Hunt M-05 — persistence failures used to vanish (B10's guard kept the
 * session alive, but recovery then silently did not exist while the crash
 * screen claimed "your last session was autosaved"). One honest warning per
 * session — the latch keeps a failing write (which fires on every debounced
 * save near quota) from spamming toasts; the write itself stays non-blocking. */
let persistFailureAnnounced = false;

function announcePersistFailure(): void {
  if (persistFailureAnnounced) return;
  persistFailureAnnounced = true;
  logAction('persist-failed', 'IndexedDB', 'session autosave write rejected');
  // Note: this set() re-enters the persist pipeline (the toast write will fail
  // the same way) — the latch above makes that a one-shot, not a loop.
  set({
    toast: {
      message: 'Session autosave failed (storage full or file too large) — recovery may be unavailable',
      at: Date.now(),
      kind: 'warn' as const, // Task 90: honest warning icon, not a green check
    },
  });
}

export function flushPersistNow(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const value = pendingPersist;
  pendingPersist = null;
  if (value === null || typeof indexedDB === 'undefined') return Promise.resolve();
  return idbSet(PERSIST_NAME, value).catch(() => {
    /* storage failures must never break the session (guarded, B10) — but they
       must not stay fully silent either (M-05): one honest warning per session */
    announcePersistFailure();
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
export const idbPersistStorage: PersistStorage<PersistedState> = {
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

// ---- module-level state mirror + history ----

let state: AppState = initialState;

/** Live read of the current state (actions and rehydrate need it; React
 * consumers go through useAppStore/useAppSelector instead). */
export function getState(): AppState {
  return state;
}

let history: HistoryManager | null = null;

export function getHistory(): HistoryManager | null {
  return history;
}

export function setHistory(h: HistoryManager | null): void {
  history = h;
}

// Hydration gate: openFile/createBlank await `store.ready` so a late-landing
// persisted session can never clobber a document the user just opened.
let resolveReady: () => void = () => {};
const readyPromise = new Promise<void>((resolve) => {
  resolveReady = resolve;
});

export const ready: Promise<void> = readyPromise;

// Rehydrate hook: the persist middleware fires onRehydrateStorage before
// store.ts finished evaluating (the actions facade registers the session
// loader), so the callback is registered here and invoked late. Module eval
// of store.ts always completes before the async IndexedDB hydration lands.
let rehydrateHook: () => void = () => {};
export function registerRehydrate(fn: () => void): void {
  rehydrateHook = fn;
}

/**
 * Hydration merge — zustand's default merge is SHALLOW: a persisted `defaults`
 * object written by an older build replaces initialState.defaults wholesale,
 * so numeric fields added in newer versions (eraserSize, eraserBrush, …) come
 * back `undefined`, and `undefined * zoom = NaN` crashes renderers with
 * "`NaN` is an invalid value for the `left` css style property" (eraser ring
 * gizmo). Worse, the stale object never heals — every re-save persists it
 * again. Backfilling the two config dicts over the fresh initial objects
 * guarantees every field a newer build knows about exists after hydration,
 * while fields the older build DID know still win (persistence semantics
 * unchanged). zoom gets an explicit finite check: IDB structured clone
 * faithfully round-trips a NaN, unlike JSON.
 */
function hydrateMerge(persisted: unknown, current: AppState): AppState {
  const p = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as Partial<PersistedState>;
  const merged: AppState = { ...current, ...p };
  merged.defaults = { ...current.defaults, ...p.defaults };
  merged.prefs = { ...current.prefs, ...p.prefs };
  if (!Number.isFinite(merged.zoom)) merged.zoom = 1;
  return merged;
}

export const zustandStore = createStore<AppState>()(
  persist(() => initialState, {
    name: PERSIST_NAME,
    version: PERSIST_VERSION,
    storage: idbPersistStorage,
    partialize: (s) => partializeState(s),
    merge: hydrateMerge,
    // M-10 — migrate is a trust boundary, not a cast: annotation numerics are
    // sanitized (NaN/±Infinity survive the IDB structured clone verbatim) and
    // page indices clamped against the persisted page count before anything
    // downstream reads them. rehydrateDocument normalizes again with the same
    // page context — idempotent, and it covers the hydrated (non-migrated) path.
    migrate: (persisted) => {
      const p = persisted as PersistedState;
      if (p && Array.isArray(p.annotations)) {
        const pageCount = Array.isArray(p.pages) ? p.pages.length : 0;
        return { ...p, annotations: normalizeAnnotations(p.annotations, pageCount) };
      }
      return p;
    },
    onRehydrateStorage: () => () => {
      resolveReady();
      if (typeof window !== 'undefined') void rehydrateHook();
    },
  }),
);

// Keep the module-level mirror in sync with the zustand store — hydration
// (and any external setState) bypasses our facade `set()`. Registered before
// the async hydration resolves, so rehydrateDocument always sees merged state.
zustandStore.subscribe((s) => {
  state = s;
});

export function set(patch: Partial<AppState>) {
  if (patch.annotations && patch.annotations !== state.annotations) {
    patch = { ...patch, annotationsByPage: regroupAnnotations(state.annotationsByPage, patch.annotations) };
  }
  state = { ...state, ...patch };
  // Single notification path: zustand (→ persist middleware → debounced IDB
  // write) and every useSyncExternalStore subscriber.
  zustandStore.setState(state);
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

export function uid(): string {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Commit a mutation through the HistoryManager (invariant #1). */
export function commit(
  annotations: AnyAnnotation[],
  pages: PageInfo[],
  patch: Partial<AppState> = {},
  action = 'edit',
) {
  if (history) history.push({ annotations, pages });
  set({
    annotations,
    pages,
    canUndo: history?.canUndo ?? false,
    canRedo: history?.canRedo ?? false,
    ...patch,
  });
  logAction(action);
}

export function applyTheme(theme: ThemeName) {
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

// ---- React bindings ----

export function useAppStore(): AppState {
  return useSyncExternalStore(zustandSubscribe, zustandSnapshot, zustandSnapshot);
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
    const snap = zustandStore.getState();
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
  return useSyncExternalStore(zustandSubscribe, getSelection, getSelection);
}

// Stable subscribe/snapshot pair for the hooks above — store.ts re-exports
// the same bindings on the actions facade (store.subscribe / getSnapshot).
export function zustandSubscribe(listener: () => void): () => void {
  return zustandStore.subscribe(() => listener());
}

export function zustandSnapshot(): AppState {
  return zustandStore.getState();
}
