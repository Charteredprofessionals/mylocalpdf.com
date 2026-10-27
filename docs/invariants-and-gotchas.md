# Invariants & Gotchas

## Non-Negotiable Invariants

1. **Immutable History Snapshots [FACT: `src/engine/historyManager.ts`]:**
   - Every snapshot pushed into `HistoryManager` or restored via `undo()` / `redo()` must be deep-cloned via `JSON.parse(JSON.stringify(...))` to prevent shared object reference mutations.
2. **Explicit Error Wrapping [FACT: `src/engine/errors.ts`]:**
   - All critical engine functions must catch raw errors and convert them into `PdfEditError` instances with precise error codes (`ERROR_CODES` constant dictionary).
3. **Local-First Processing Guarantee [FACT: `README.md`]:**
   - No PDF bytes, extracted text, or OCR results may be transmitted over network requests. All operations run in-browser.

## Fragile Areas & Hidden Coupling

- **PDF.js Worker Resolution [FACT: `vite.config.ts`, `src/engine/pdfRenderer.ts`]:**
  - pdfjs-dist requires correct worker asset loading. Modifying Vite build configuration or worker bundling can break document loading in test environments.
- **Tesseract.js WASM Assets [FACT: `public/tesseract/`]:**
  - OCR workers rely strictly on local Tesseract core and training data files placed in `public/tesseract/`. Deleting or moving these files causes OCR failure unless CDN fallback is enabled.
- **Snapshot Field Coverage [FACT: `src/state/types.ts`]:**
  - `HistorySnapshot` requires exactly five fields (`annotations`, `pages`, `textEdits`, `formValues`, `insertedAssets`). Omitting any field breaks full undo/redo state parity.
