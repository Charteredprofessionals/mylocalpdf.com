# Change Impact Analysis

## Change Area Blast Radius & Verification Matrix

| Change Area | Blast Radius | Files to Re-verify | Tests to Run |
| :--- | :--- | :--- | :--- |
| **History & Undo/Redo** (`src/engine/historyManager.ts`) | State rollback, toolbar button reactivity, snapshot integrity | `src/state/store.ts`, `src/state/historySlice.ts` | `npm test tests/engine/history_coverage.test.ts`, `npm test tests/state/store.test.ts` |
| **PDF Exporter & Modules** (`src/engine/export/*`) | Output PDF file structure, annotation embedding, redaction, forms | `src/engine/pdfExporter.ts`, `src/engine/export/*.ts` | `npm test tests/engine.test.ts`, `npm test tests/engine/export_modular.test.ts` |
| **Security Sanitizer** (`src/engine/export/sanitize.ts`) | Removal of malicious catalog keys & executable action scripts | `src/engine/export/sanitize.ts`, `src/components/Modals/SecurityModal.tsx` | `npm test tests/engine/security_sanitizer.test.ts` |
| **Error Handling** (`src/engine/errors.ts`) | Exception catching, error codes, fault tolerance across async workers | `src/engine/compressEngine.ts`, `src/engine/ocrEngine.ts` | `npm test tests/engine/error_propagation.test.ts` |
| **Multi-Page Viewport** (`src/components/Viewport/MultiPageView.tsx`) | Windowed virtualization, page rendering, scroll tracking | `src/components/Viewport/DocumentViewport.tsx` | `npm test tests/ui/multi_page_virtualization.test.tsx` |
| **Compression Engine** (`src/engine/compressEngine.ts`) | File size reduction, raster downsampling, page capacity guards | `src/engine/compressEngine.ts`, `src/components/Workspaces/CompressWorkspace.tsx` | `npm test tests/engine/perf_load.test.ts` |
