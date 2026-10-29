// Storage engine — spec: docs/api-contracts.md, docs/specs/schema.md §4
// IndexedDB `pdfedito` (store `workingState`) for session autosave/recovery.
// localStorage `pdfedito_recent_files` guarded LRU (validate, cap 10, no throw).

import { ERROR_CODES, wrapError } from './errors';
import type { AnyAnnotation, PageInfo, RecentFile } from '@/state/types';

const DB_NAME = 'pdfedito';
const DB_VERSION = 1;
const WORKING_STATE = 'workingState';
const RECENTS_KEY = 'pdfedito_recent_files';
const THEME_KEY = 'pdfedito_theme';
const PREFS_KEY = 'pdfedito_prefs';

export interface WorkingSession {
  fileName: string;
  fileBytes: ArrayBuffer;
  annotations: AnyAnnotation[];
  pages: PageInfo[];
  currentPageIndex: number;
  zoom: number;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WORKING_STATE)) db.createObjectStore(WORKING_STATE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(wrapError(ERROR_CODES.STORAGE_FAILED, req.error, 'open IndexedDB'));
  });
}

export async function saveSession(session: WorkingSession): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WORKING_STATE, 'readwrite');
      tx.objectStore(WORKING_STATE).put(session, 'session');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(wrapError(ERROR_CODES.STORAGE_FAILED, tx.error, 'saveSession'));
    });
    db.close();
  } catch {
    // Storage failures must never break the editing session (guarded, B10)
  }
}

export async function loadSession(): Promise<WorkingSession | null> {
  try {
    const db = await openDb();
    const result = await new Promise<WorkingSession | null>((resolve, reject) => {
      const tx = db.transaction(WORKING_STATE, 'readonly');
      const req = tx.objectStore(WORKING_STATE).get('session');
      req.onsuccess = () => resolve((req.result as WorkingSession) ?? null);
      req.onerror = () => reject(wrapError(ERROR_CODES.STORAGE_FAILED, req.error, 'loadSession'));
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WORKING_STATE, 'readwrite');
      tx.objectStore(WORKING_STATE).delete('session');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // guarded
  }
}

export function loadRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (f): f is RecentFile =>
          f && typeof f.name === 'string' && typeof f.lastOpened === 'number',
      )
      .slice(0, 10);
  } catch {
    return [];
  }
}

export function addRecentFile(name: string, sizeBytes?: number): RecentFile[] {
  const list = loadRecentFiles().filter((f) => f.name !== name);
  list.unshift({ name, lastOpened: Date.now(), sizeBytes });
  const capped = list.slice(0, 10);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(capped));
  } catch {
    // quota — guarded
  }
  return capped;
}

export function clearRecentFiles(): RecentFile[] {
  try {
    localStorage.removeItem(RECENTS_KEY);
  } catch {
    // guarded
  }
  return [];
}

// ---- preferences (localStorage) ----

export interface EditorPrefs {
  wheelZoomInverted: boolean;
  scrollSensitivity: number; // 0.5..2
  shortcutProfile: 'default' | 'acrobat';
  /** Flex page sidecar: hidden until the pointer nears the left edge. */
  sidebarFlex: boolean;
  /** Raster resolution (dpi) for pages burned by the Edit-Text export pass.
   *  96..400, snapped to the Settings select presets (150/200/300/400). */
  burnDpi: number;
  /** JPEG quality (0.5..1) of the burned pages' image. */
  burnJpegQuality: number;
}

/** DPI choices surfaced in Settings → Save & Export (also the snap targets). */
export const BURN_DPI_PRESETS = [150, 200, 300, 400] as const;

const DEFAULT_PREFS: EditorPrefs = {
  wheelZoomInverted: false,
  scrollSensitivity: 1,
  shortcutProfile: 'default',
  sidebarFlex: true,
  burnDpi: 200,
  burnJpegQuality: 0.92,
};

export function loadPrefs(): EditorPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    // Schema-validate every field: tampered/stale localStorage values must not
    // reach zoom math (`"0.9"` string would turn zoom into NaN) or crash
    // callers using .toFixed() on a non-number.
    const p = JSON.parse(raw) as Partial<EditorPrefs> | null;
    return {
      wheelZoomInverted: typeof p?.wheelZoomInverted === 'boolean' ? p.wheelZoomInverted : DEFAULT_PREFS.wheelZoomInverted,
      scrollSensitivity:
        typeof p?.scrollSensitivity === 'number' && Number.isFinite(p.scrollSensitivity)
          ? Math.min(2, Math.max(0.5, p.scrollSensitivity))
          : DEFAULT_PREFS.scrollSensitivity,
      shortcutProfile: p?.shortcutProfile === 'acrobat' ? 'acrobat' : DEFAULT_PREFS.shortcutProfile,
      sidebarFlex: typeof p?.sidebarFlex === 'boolean' ? p.sidebarFlex : DEFAULT_PREFS.sidebarFlex,
      burnDpi:
        typeof p?.burnDpi === 'number' && Number.isFinite(p.burnDpi)
          ? Math.round(Math.min(400, Math.max(96, p.burnDpi)))
          : DEFAULT_PREFS.burnDpi,
      burnJpegQuality:
        typeof p?.burnJpegQuality === 'number' && Number.isFinite(p.burnJpegQuality)
          ? Math.min(1, Math.max(0.5, p.burnJpegQuality))
          : DEFAULT_PREFS.burnJpegQuality,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: EditorPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // guarded
  }
}

export function loadTheme(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

export function saveTheme(theme: string) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // guarded
  }
}

// ---- store-level auto download (decoupled from React lifecycle) ----

export function triggerAutoDownload(fileName: string, content: BlobPart, mimeType: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
