'use client';

// ocrConsentGate — Task 55 anti-loop latch for the Edit-Text OCR consent
// bridge (ScannedOcrModal). Reported bug: with the single-page OCR option,
// a page whose recognition returns ZERO words (blank-photo scan, noise,
// wrong language) put the user into an infinite consent loop — click page
// → consent modal → OCR runs → 0 words → scanned notice → click page →
// consent modal → … forever. The all-pages Advanced path never funnels
// through the consent bridge, which is why the loop was single-page-only.
//
// Fix: after a 0-word OCR attempt on a page of the CURRENT document session,
// the consent bridge must not re-open for that page. The next Edit-Text
// click shows an honest toast instead (editing scans is not supported;
// Advanced OCR stays reachable as the deliberate retry-with-language escape
// hatch — it renders its own result panel and cannot loop).
//
// The latch is a WeakMap keyed by the pdf.js document proxy: it dies with
// the doc (close tab, open another file, session restore) and a fresh
// explicit load of the same file is a NEW proxy — the bridge is available
// again, which is correct (the user just made a fresh choice to open it).

import type { PdfDocumentProxy } from './pdfRenderer';

const failedOcrPages = new WeakMap<PdfDocumentProxy, Set<number>>();

/** Record that OCR ran on `originalIndex` of this doc and recognized nothing. */
export function markOcrEmptyPage(pdfDoc: PdfDocumentProxy, originalIndex: number): void {
  let set = failedOcrPages.get(pdfDoc);
  if (!set) {
    set = new Set();
    failedOcrPages.set(pdfDoc, set);
  }
  set.add(originalIndex);
}

/** True when OCR already came up empty for this page in this doc session. */
export function hasOcrEmptyPage(
  pdfDoc: PdfDocumentProxy | null | undefined,
  originalIndex: number,
): boolean {
  return !!pdfDoc && failedOcrPages.get(pdfDoc)?.has(originalIndex) === true;
}

/** Task 55 — carry the latch across an OCR document swap. Both OCR flows
 * reopen the editor with a REBUILT document (the searchable copy): a bare
 * WeakMap latch would die with the previous proxy exactly when it matters —
 * the user clicks the still-unrecognizable page of the NEW document and the
 * consent loop re-arms (caught by e2e_task57 D6). Only the OCR flows call
 * this: unrelated opens (merge, split, session restore) must not inherit a
 * stale latch, their page N is different content. */
export function carryOverOcrLatch(
  previous: PdfDocumentProxy | null | undefined,
  next: PdfDocumentProxy | null | undefined,
): void {
  if (!previous || !next || previous === next) return;
  const set = failedOcrPages.get(previous);
  if (!set?.size) return;
  const target = failedOcrPages.get(next) ?? new Set<number>();
  for (const page of set) target.add(page);
  failedOcrPages.set(next, target);
}
