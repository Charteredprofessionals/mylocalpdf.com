// OCR language registry — bundled-vs-download model.
//
// English (`eng`) ships pre-bundled under /ocr/lang/ (ADR-0003: the default
// OCR path is fully offline). Every other language is opt-in: the first time
// the user runs OCR with it, tesseract.js fetches the traineddata from the
// jsDelivr CDN once and persists it in IndexedDB (cachePath 'pdfedit-ocr-langs'
// via idb-keyval, worker-script/browser/cache.js). After that the language
// works offline forever — the worker reads the cache before it ever touches
// the network. No server, no accounts, nothing implicit: a download only
// happens when the user picks a non-bundled language and runs OCR.
//
// Sizes below are the real Content-Length of the gzip files on the CDN
// (verified 2026-10-27); shown in the UI so the user knows what they fetch.
// CDN layout: https://cdn.jsdelivr.net/npm/@tesseract.js-data/<code>/4.0.0_best_int
// ("_best_int" = integer-quantized LSTM models — the same family the bundled
// eng file comes from, and the smallest variant that keeps LSTM_ONLY quality).

export interface OcrLangDef {
  /** Tesseract language code. */
  code: string;
  /** English display name. */
  name: string;
  /** Approximate gzip download size in MB (display only). */
  approxMb: number;
}

/**
 * Languages that ship inside the app bundle under /ocr/lang/.
 * Everything else in OCR_LANGS is download-on-demand.
 */
export const BUNDLED_OCR_LANGS: readonly string[] = ['eng'];

/** One-time IndexedDB cache namespace tesseract.js writes downloaded data to. */
export const OCR_LANG_CACHE_PATH = 'pdfedit-ocr-langs';

/**
 * CDN prefix for LSTM-only integer-quantized traineddata (per language).
 * The code is allowlisted against the registry before interpolation — the
 * persisted `ocrLanguage` is restore-time state that a tampered IndexedDB
 * record could set to any string, and it must never reach the URL raw
 * (audit SEC-A1). Unknown codes degrade to 'eng' (which callers never fetch
 * from the CDN anyway — it is bundled).
 */
export function ocrLangCdnUrl(code: string): string {
  const safe = OCR_LANGS.some((l) => l.code === code) ? code : 'eng';
  return `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${safe}/4.0.0_best_int`;
}

export const isBundledOcrLang = (code: string): boolean =>
  BUNDLED_OCR_LANGS.includes(code.trim().toLowerCase());

/** Primary languages most users need, ordered alphabetically after English. */
export const OCR_LANGS: readonly OcrLangDef[] = [
  { code: 'eng', name: 'English', approxMb: 2.8 },
  { code: 'ara', name: 'Arabic (العربية)', approxMb: 1.6 },
  { code: 'ben', name: 'Bengali (বাংলা)', approxMb: 1.3 },
  { code: 'ces', name: 'Czech (Čeština)', approxMb: 2.1 },
  { code: 'chi_sim', name: 'Chinese Simplified (简体中文)', approxMb: 1.6 },
  { code: 'chi_tra', name: 'Chinese Traditional (繁體中文)', approxMb: 1.6 },
  { code: 'dan', name: 'Danish (Dansk)', approxMb: 1.8 },
  { code: 'nld', name: 'Dutch (Nederlands)', approxMb: 2.9 },
  { code: 'deu', name: 'German (Deutsch)', approxMb: 1.3 },
  { code: 'ell', name: 'Greek (Ελληνικά)', approxMb: 1.3 },
  { code: 'fin', name: 'Finnish (Suomi)', approxMb: 3.6 },
  { code: 'fra', name: 'French (Français)', approxMb: 0.7 },
  { code: 'heb', name: 'Hebrew (עברית)', approxMb: 0.6 },
  { code: 'hin', name: 'Hindi (हिन्दी)', approxMb: 1.3 },
  { code: 'hun', name: 'Hungarian (Magyar)', approxMb: 2.7 },
  { code: 'ind', name: 'Indonesian (Bahasa Indonesia)', approxMb: 1.1 },
  { code: 'ita', name: 'Italian (Italiano)', approxMb: 1.6 },
  { code: 'jpn', name: 'Japanese (日本語)', approxMb: 1.9 },
  { code: 'kor', name: 'Korean (한국어)', approxMb: 1.5 },
  { code: 'tha', name: 'Thai (ไทย)', approxMb: 0.9 },
  { code: 'pol', name: 'Polish (Polski)', approxMb: 2.5 },
  { code: 'por', name: 'Portuguese (Português)', approxMb: 1.3 },
  { code: 'ron', name: 'Romanian (Română)', approxMb: 1.6 },
  { code: 'rus', name: 'Russian (Русский)', approxMb: 2.6 },
  { code: 'spa', name: 'Spanish (Español)', approxMb: 2.0 },
  { code: 'swe', name: 'Swedish (Svenska)', approxMb: 2.4 },
  { code: 'tur', name: 'Turkish (Türkçe)', approxMb: 2.0 },
  { code: 'ukr', name: 'Ukrainian (Українська)', approxMb: 2.0 },
  { code: 'vie', name: 'Vietnamese (Tiếng Việt)', approxMb: 1.4 },
] as const;

export type OcrLangStatus = 'bundled' | 'ready' | 'not-downloaded' | 'unknown';

/**
 * IDB calls here must NEVER hang the caller. Chromium can leave a
 * deleteDatabase/open request queued indefinitely when probes race (multiple
 * tabs, a flush while the modal is open) — every step below is therefore
 * wrapped in a hard timeout and the whole probe is serialized through a
 * module-level mutex so parallel calls can't interleave open/delete requests
 * against the same database.
 */
function withIdbTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`idb ${label} timed out (${ms}ms)`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Serialized probe queue — one getOcrLangStatus IDB section at a time. */
let probeQueue: Promise<unknown> = Promise.resolve();

async function probeOcrLangCache(c: string): Promise<OcrLangStatus> {
  const run = async (): Promise<OcrLangStatus> => {
    // Enumerate existing dbs; only ever open one that already exists (see
    // the cache-poisoning note in getOcrLangStatus).
    const existing = await withIdbTimeout(
      (indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }).databases?.() ?? Promise.resolve([]),
      2000,
      'databases',
    );
    if (!existing.some((d) => d.name === 'keyval-store')) return 'not-downloaded';
    const has = await withIdbTimeout(
      new Promise<boolean>((resolve, reject) => {
        const req = indexedDB.open('keyval-store');
        req.onsuccess = () => {
          const db = req.result;
          try {
            if (!db.objectStoreNames.contains('keyval')) {
              db.close();
              // Self-heal a poisoned db (created empty by an older probe
              // build): deleting it lets the worker's next write recreate
              // the store correctly. Timeout-guarded — a blocked delete
              // (another tab holds a connection) must not hang us.
              try {
                const del = indexedDB.deleteDatabase('keyval-store');
                del.onsuccess = del.onerror = del.onblocked = () => resolve(false);
              } catch {
                resolve(false);
              }
              return;
            }
            const get = db.transaction('keyval').objectStore('keyval').get(`${OCR_LANG_CACHE_PATH}/${c}.traineddata`);
            get.onsuccess = () => {
              db.close();
              resolve(typeof get.result !== 'undefined');
            };
            get.onerror = () => {
              db.close();
              reject(get.error ?? new Error('idb get failed'));
            };
          } catch (e) {
            db.close();
            reject(e instanceof Error ? e : new Error('idb probe failed'));
          }
        };
        req.onerror = () => reject(req.error ?? new Error('idb open failed'));
      }),
      2500,
      'open+get',
    );
    return has ? 'ready' : 'not-downloaded';
  };
  // Chain through the mutex; a timed-out predecessor must not stall the queue
  // forever — the chain advances as soon as its promise settles.
  const gate = probeQueue.then(run, run);
  probeQueue = gate.catch(() => undefined);
  return gate;
}

/**
 * Probe the tesseract.js IndexedDB cache (idb-keyval default DB
 * 'keyval-store' / store 'keyval', key `${OCR_LANG_CACHE_PATH}/${code}.traineddata`)
 * WITHOUT booting a worker. Any failure (private mode, IDB blocked) degrades to
 * 'unknown' — the engine still works, the UI just can't promise readiness.
 */
export async function getOcrLangStatus(code: string): Promise<OcrLangStatus> {
  const c = code.trim().toLowerCase();
  if (isBundledOcrLang(c)) return 'bundled';
  try {
    if (typeof indexedDB === 'undefined') return 'unknown';
    // IMPORTANT: this probe must NEVER create the database. tesseract.js's
    // idb-keyval cache creates its 'keyval' object store in onupgradeneeded —
    // which only fires when the db is CREATED. An unconditional
    // indexedDB.open('keyval-store') here would leave an empty version-1 db on
    // fresh profiles and the worker's cache writes would fail forever after
    // (silently — download works, nothing is persisted). The actual probe
    // (probeOcrLangCache) enumerates existing dbs and only opens one that
    // already exists, serialized + timeout-guarded so it can never hang.
    return await probeOcrLangCache(c);
  } catch {
    return 'unknown';
  }
}

/** Status for every registry language (parallel-safe, used by the OCR modal + debug hook). */
export async function getOcrLangsStatus(): Promise<Array<OcrLangDef & { status: OcrLangStatus }>> {
  return Promise.all(
    OCR_LANGS.map(async (l) => ({ ...l, status: await getOcrLangStatus(l.code) })),
  );
}
