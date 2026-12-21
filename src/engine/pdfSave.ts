// pdfSave — the ONE save exit for every user-facing PDF byte stream (export
// core, pendingBurn intermediate, burn fallback/finisher, merge, extract,
// images→PDF, text→PDF, OCR layer, protect).
//
// WHY IT EXISTS (Task 89 — user-reported "when we change fonts in text, it
// does not embed perfectly"): pdf-lib's save() runs
// `updateFieldAppearances()` whose `getDefaultFont()` unconditionally embeds
// an UNEMBEDDED Helvetica base-14 (AcroForm default-appearance font) even
// when the document has NO fields, and its `formCache.getValue()` lazily
// materializes an empty AcroForm — so EVERY export shipped exactly one
// viewer-substituted font reference (/Helv) no matter what the user drew.
// This helper:
//   1. drops the AcroForm when the document has no fields (widget-bearing
//      docs keep theirs — /DR fonts are required for field rendering);
//   2. passes `updateFieldAppearances` only for field-bearing documents, so
//      save() never re-creates the default font behind the sweep's back
//      (gcUnreferencedObjects runs BEFORE save — a post-GC creation would
//      serialize an orphan).
// Fail-closed on field-presence errors: keep the form + appearance updates
// (the historical behavior) rather than guess.
//
// ADR-0001: no new dependency — pdf-lib option plumbing only.

import { PDFName, type PDFForm } from 'pdf-lib';

/** Structural document surface — accept BOTH pdf-lib and the @cantoo fork
 * (protect.ts encrypts with the fork, ADR-0002; a nominal PDFDocument param
 * would reject it: the two classes have incompatible private declarations). */
interface SaveableDoc {
  catalog: {
    // `object` (not PDFName) — pdf-lib and the @cantoo fork have distinct
    // nominal PDFName classes; method-syntax bivariance accepts both.
    get(key: object): unknown;
    delete(key: object): unknown;
  };
  save(o: { useObjectStreams?: boolean; updateFieldAppearances?: boolean }): Promise<Uint8Array>;
}

export async function savePdfBytes(
  doc: SaveableDoc,
  opts?: { form?: PDFForm | null; useObjectStreams?: boolean },
): Promise<Uint8Array> {
  const useObjectStreams = opts?.useObjectStreams ?? true;
  const form = opts?.form ?? null;
  let formHasFields = false;
  if (form) {
    try {
      formHasFields = form.getFields().length > 0;
    } catch {
      formHasFields = true; // undeterminable — keep the historical behavior
    }
    if (!formHasFields) doc.catalog.delete(PDFName.of('AcroForm'));
  } else {
    // No PDFForm instance handed in: save()'s formCache.getValue() would
    // create one — honor an AcroForm that came from the SOURCE document.
    formHasFields = !!doc.catalog.get(PDFName.of('AcroForm'));
  }
  return doc.save({ useObjectStreams, updateFieldAppearances: formHasFields });
}
