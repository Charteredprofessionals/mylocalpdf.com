// OCR engine warm-up ("auto-fetch") — Task 58, ADR-0010.
//
// PRODUCT RULE (owner request: "auto-fetch OCR if required"): when a scanned
// document is detected, the app warms the OCR engine stack ON IDLE so the
// first OCR click is near-instant instead of paying ~10 MB of fetches + worker
// boot + WASM compile at click time.
//
// Policy boundaries (must never regress):
//   - The warmed stack is 100% same-origin (`/ocr/` assets + the tesseract.js
//     chunk): CSP connect-src 'self' covers it; zero third-party traffic.
//   - Bundled `eng` may warm freely (ADR-0003: fully offline, nothing implicit).
//   - A non-bundled language joins ONLY when its IndexedDB status is already
//     'ready' (getOcrLangStatus — a pure cache READ, never a fetch). A language
//     that was never downloaded is NEVER fetched implicitly (ocrLangs.ts
//     "nothing implicit" policy; e2e_ocr_langs A7/E pin it).
//   - Respects Save-Data / offline; idles behind requestIdleCallback; best-effort
//     and silent on failure (audit row only). The warmed worker is the SAME
//     per-language singleton the OCR paths reuse (getOcrWorker cache), so the
//     first real OCR run reuses it at zero boot cost.
//
// e2e_task53_ocr_no_autodl note: that gate concerns RESULT-file downloads
// (anchor clicks), not engine-asset fetching — warm-up cannot trip it, and the
// "OCR results never auto-download" rule stays intact (nothing here opens a
// modal, runs recognition, or triggers a download).

import { getOcrWorker } from './ocrRecognize';
import { getOcrLangStatus, isBundledOcrLang } from './ocrLangs';
import { logAction } from './audit';

/** Languages already warmed this session (per-page singleton stays cached). */
const warmed = new Set<string>();

/** Languages requested but not yet warmed (a second schedule while one is
 *  in-flight used to DROP the newly requested languages — Bug-Hunt C7). */
const pendingWarm = new Set<string>();

/** One idle warm-up scheduled at a time. */
let scheduled = false;

/**
 * Bug-Hunt C7 — the OCR batch paths terminate the warmed singleton when a
 * run finishes; the warmed set must forget it, or later scanned docs pay a
 * full re-boot while prefetch believes it is still warm. Called from
 * terminateOcrWorker (dynamic import — avoids the static module cycle).
 */
export function noteOcrWorkerTerminated(lang?: string): void {
  if (lang) warmed.delete(lang);
  else warmed.clear();
}

interface NavigatorConnection {
  connection?: { saveData?: boolean };
}

function saveDataRequested(): boolean {
  if (typeof navigator === 'undefined') return true;
  return (navigator as Navigator & NavigatorConnection).connection?.saveData === true;
}

function onIdle(cb: () => void, timeoutMs: number): void {
  if (typeof window === 'undefined') return;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(cb, { timeout: timeoutMs });
  } else {
    setTimeout(cb, 1200);
  }
}

/**
 * Schedule the background warm-up for the given languages (default: bundled
 * eng). Call when a scanned document is detected at open time. Best-effort:
 * network/Save-Data guards, idle-scheduled, failures are silent (audit only).
 */
export function scheduleOcrPrefetch(langs: readonly string[] = ['eng']): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (navigator.onLine === false) return;
  if (saveDataRequested()) return;
  for (const l of langs) {
    if (l && !warmed.has(l)) pendingWarm.add(l);
  }
  if (!pendingWarm.size || scheduled) return;
  scheduled = true;
  onIdle(() => {
    scheduled = false;
    const batch = [...pendingWarm];
    pendingWarm.clear();
    void warmOcr(batch);
  }, 8000);
}

async function warmOcr(langs: readonly string[]): Promise<void> {
  for (const lang of langs) {
    if (warmed.has(lang)) continue;
    // Non-bundled languages: warm only what the IDB cache already holds.
    // getOcrLangStatus never boots a worker and never fetches.
    if (!isBundledOcrLang(lang)) {
      const status = await getOcrLangStatus(lang);
      if (status !== 'ready') continue; // not cached — leave for explicit user action
    }
    try {
      // Boots the worker + fetches chunk/core/traineddata (all same-origin for
      // bundled langs; cached-IDB read for warmed non-bundled ones) and leaves
      // the singleton cached for the first real OCR run.
      // Bug-Hunt C8 (fail-closed): for non-bundled languages, boot with the
      // same-origin /ocr/lang path overriding the CDN langPath. A valid cache
      // is read from IDB (langPath never contacted); a corrupted/missing cache
      // can only 404 LOCALLY — upstream's deleteCache-and-refetch retry can
      // never turn the idle warm-up into an implicit CDN download.
      const override = isBundledOcrLang(lang) ? undefined : { langPath: '/ocr/lang' };
      await getOcrWorker(lang, undefined, override);
      warmed.add(lang);
      logAction('ocr-prefetch', lang, 'engine warmed');
    } catch (error) {
      // Leave unwarmed: the first explicit OCR run retries cleanly (the boot
      // watchdog in getOcrWorker reclaims hung boots).
      logAction('ocr-prefetch', lang, `skipped (${error instanceof Error ? error.message : 'failed'})`);
    }
  }
}
