// Storage engine — spec: docs/api-contracts.md, docs/specs/schema.md §4
// IndexedDB `pdfedito` (store `workingState`) for session autosave/recovery.
// localStorage `pdfedito_recent_files` guarded LRU (validate, cap 10, no throw).

import { ERROR_CODES, wrapError } from './errors';
import { logAction } from './audit';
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
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(WORKING_STATE, 'readwrite');
      tx.objectStore(WORKING_STATE).put(session, 'session');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(wrapError(ERROR_CODES.STORAGE_FAILED, tx.error, 'saveSession'));
    });
  } catch (error) {
    // Storage failures must never break the editing session (guarded, B10) —
    // but they must not be FULLY silent (M-05): an audit-ring row is the
    // engine-level surface (the live persist pipeline additionally toasts via
    // storeCore's announcePersistFailure).
    logAction(
      'session-save-failed',
      'IndexedDB',
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    // Bug-Hunt C9 — close on EVERY path: a failed autosave used to leak one
    // IndexedDB connection per save (~every 1.5 s while editing near quota).
    db?.close();
  }
}

export async function loadSession(): Promise<WorkingSession | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const result = await new Promise<WorkingSession | null>((resolve, reject) => {
      const tx = db!.transaction(WORKING_STATE, 'readonly');
      const req = tx.objectStore(WORKING_STATE).get('session');
      req.onsuccess = () => resolve((req.result as WorkingSession) ?? null);
      req.onerror = () => reject(wrapError(ERROR_CODES.STORAGE_FAILED, req.error, 'loadSession'));
    });
    return result;
  } catch {
    return null;
  } finally {
    db?.close(); // Bug-Hunt C9 — same leak on the read path
  }
}

export async function clearSession(): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db!.transaction(WORKING_STATE, 'readwrite');
      tx.objectStore(WORKING_STATE).delete('session');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // guarded
  } finally {
    db?.close(); // Bug-Hunt C9 — same leak on the clear path
  }
}

// ---- recent files (localStorage, guarded LRU) ----

/** S-09 — stored names are length-capped and trimmed at BOTH the read and
 * write boundary; a tampered entry must not smuggle a multi-MB string into
 * every welcome-screen render. */
const MAX_RECENT_NAME_LENGTH = 200;

/** Keep a size only when it is a finite non-negative number (S-09: a NaN or
 * negative size would otherwise flow straight out of localStorage into the
 * recents UI); anything else drops the optional field. */
function saneRecentSize(size: unknown): number | undefined {
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : undefined;
}

export function loadRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // S-09 — every field is sanitized, not just checked for presence: names
    // are trimmed + length-capped, sizes finite non-negative, timestamps
    // finite, and duplicates (case-insensitive) collapse to the newest entry.
    const out: RecentFile[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (out.length >= 10) break;
      if (!item || typeof item.name !== 'string') continue;
      const name = item.name.trim().slice(0, MAX_RECENT_NAME_LENGTH);
      if (!name) continue;
      if (typeof item.lastOpened !== 'number' || !Number.isFinite(item.lastOpened)) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, lastOpened: item.lastOpened, sizeBytes: saneRecentSize(item.sizeBytes) });
    }
    return out;
  } catch {
    return [];
  }
}

export function addRecentFile(name: string, sizeBytes?: number): RecentFile[] {
  // S-09 — dedupe case-insensitively (matching uniquifyName's spirit) and
  // enforce the same name cap the load path applies, so a hostile File name
  // cannot grow the stored entry beyond what loadRecentFiles would accept.
  const clean = name.trim().slice(0, MAX_RECENT_NAME_LENGTH) || name;
  const list = loadRecentFiles().filter((f) => f.name.toLowerCase() !== clean.toLowerCase());
  list.unshift({ name: clean, lastOpened: Date.now(), sizeBytes: saneRecentSize(sizeBytes) });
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
  /** Task 92: the section-tool row under the app header is collapsed
   *  (chevron in the header) — persisted so the denser canvas survives reloads. */
  toolbarsCollapsed: boolean;
  /** Raster resolution (dpi) for pages burned by the Edit-Text export pass.
   *  96..400, snapped to the Settings select presets (150/200/300/400). */
  burnDpi: number;
  /** JPEG quality (0.5..1) of the burned pages' image. */
  burnJpegQuality: number;
  /** Output filename body for the central Save (Unified Workflow G4).
   *  Tokens: {name} = source base name, {date} = YYYY-MM-DD, {time} = HHmm.
   *  Validated at loadPrefs (trust boundary) and sanitized again at format time. */
  filenamePattern: string;
  /** Task 93: EPUB reader body font size (px, 12..32) — persisted so the
   *  reader reopens at the reader's chosen type size. */
  epubFontSize: number;
}

/** DPI choices surfaced in Settings → Save & Export (also the snap targets). */
export const BURN_DPI_PRESETS = [150, 200, 300, 400] as const;

/** Default output name body for the central Save — preserves the historical
 *  `<base>-edited.pdf` behavior exactly (Unified Workflow close-out G4). */
export const DEFAULT_FILENAME_PATTERN = '{name}-edited';

const DEFAULT_PREFS: EditorPrefs = {
  wheelZoomInverted: false,
  scrollSensitivity: 1,
  shortcutProfile: 'default',
  sidebarFlex: true,
  toolbarsCollapsed: false,
  burnDpi: 200,
  burnJpegQuality: 0.92,
  filenamePattern: DEFAULT_FILENAME_PATTERN,
  epubFontSize: 18,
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
      toolbarsCollapsed:
        typeof p?.toolbarsCollapsed === 'boolean' ? p.toolbarsCollapsed : DEFAULT_PREFS.toolbarsCollapsed,
      burnDpi:
        typeof p?.burnDpi === 'number' && Number.isFinite(p.burnDpi)
          ? Math.round(Math.min(400, Math.max(96, p.burnDpi)))
          : DEFAULT_PREFS.burnDpi,
      burnJpegQuality:
        typeof p?.burnJpegQuality === 'number' && Number.isFinite(p.burnJpegQuality)
          ? Math.min(1, Math.max(0.5, p.burnJpegQuality))
          : DEFAULT_PREFS.burnJpegQuality,
      filenamePattern:
        typeof p?.filenamePattern === 'string' && isValidFilenamePattern(p.filenamePattern)
          ? p.filenamePattern
          : DEFAULT_PREFS.filenamePattern,
      epubFontSize:
        typeof p?.epubFontSize === 'number' && Number.isFinite(p.epubFontSize)
          ? Math.round(Math.min(32, Math.max(12, p.epubFontSize)))
          : DEFAULT_PREFS.epubFontSize,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/**
 * Build the central-Save output file name body from the user's pattern.
 * Tokens: {name} = source base name (extension stripped), {date} = YYYY-MM-DD,
 * {time} = HHmm (local time). The result is sanitized to a safe download
 * filename body — path separators become '-', other non-safe characters
 * become '_' — so a tampered localStorage pattern can never traverse paths
 * or smuggle control characters into the download name.
 */
export function formatExportFileName(pattern: string, baseName: string, now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const out = pattern
    .replace(/\{name\}/g, baseName)
    .replace(/\{date\}/g, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)
    .replace(/\{time\}/g, `${pad(now.getHours())}${pad(now.getMinutes())}`)
    .replace(/[\\/]+/g, '-')
    .replace(/[^\w .()-]/g, '_')
    .trim();
  return out || baseName || 'document';
}

/** Trust-boundary validation for a stored filename pattern (loadPrefs):
 *  only safe filename characters allowed outside tokens, and every '{' must
 *  belong to a {name}/{date}/{time} token — anything else falls back to the
 *  default instead of reaching formatExportFileName. */
export function isValidFilenamePattern(pattern: unknown): boolean {
  if (typeof pattern !== 'string' || pattern.length > 120 || !pattern.trim()) return false;
  const withoutTokens = pattern.replace(/\{(name|date|time)\}/g, '');
  return /^[A-Za-z0-9 .()_-]*$/.test(withoutTokens);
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
