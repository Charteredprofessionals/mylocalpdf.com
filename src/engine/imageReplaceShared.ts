// imageReplaceShared — tiny, pdf-lib-free seam for the image-analysis engine
// (Task 51). The store needs `invalidateImageAnalysis` and the page actions
// need `newReplacementId`, but importing them from imageReplace.ts used to
// drag redact/pdf-lib into the first-load bundle THROUGH THE STORE. The
// engine registers its cache reset here when it lazily loads; before that
// the cache is empty, so a no-op invalidation is semantically correct.

/** Collision-resistant id for image replacements (imr-<ts>-<rand>). */
export function newReplacementId(): string {
  return `imr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

type Invalidator = () => void;
const invalidators: Invalidator[] = [];

/** Called by imageReplace.ts at module load to register its cache reset. */
export function registerImageAnalysisInvalidator(fn: Invalidator): void {
  invalidators.push(fn);
}

/** Drop every cached XObject analysis (document switched / closed). */
export function invalidateImageAnalysis(): void {
  for (const fn of invalidators) fn();
}
