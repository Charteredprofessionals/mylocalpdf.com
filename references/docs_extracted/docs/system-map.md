# System Map

## Component & Data Flow Topology

```mermaid
graph TD
    User([User / Browser]) -->|Loads App| UI[React App Shell / ActivityRail]
    UI -->|Loads PDF| PDFRenderer[pdfRenderer.ts / PDF.js]
    PDFRenderer -->|Page Proxies & Bytes| Store[AppStore / State Layer]
    Store -->|History Actions| History[HistoryManager]
    Store -->|Document Mutations| Workspaces[Workspaces & Viewport]
    Workspaces -->|Export / Modify| Exporter[pdfExporter.ts / Export Modules]
    Workspaces -->|OCR Tasks| OCR[ocrEngine.ts / Tesseract.js Worker]
    Workspaces -->|Security / Sanitize| Sanitize[sanitize.ts / Security Sanitizer]
    Exporter -->|Final PDF Bytes| Download[triggerAutoDownload]
```

## Module Responsibility Table

| Module Path | Responsibility | Depends On | Depended On By |
| :--- | :--- | :--- | :--- |
| `src/state/store.ts` | Central application state & React sync store | `HistoryManager`, `types.ts` | UI components, Workspaces |
| `src/engine/historyManager.ts` | Deep-clone undo/redo snapshot stack | `types.ts` | `store.ts`, History tests |
| `src/engine/pdfExporter.ts` | Modular export coordinator | `export/*`, `pdf-lib` | Workspaces, Export modals |
| `src/engine/export/*.ts` | Granular export renderers (annotations, forms, bates, etc.) | `pdf-lib`, `types.ts` | `pdfExporter.ts` |
| `src/engine/compressEngine.ts` | PDF stream compression & raster downsampling | `pdf-lib`, `pdfRenderer.ts` | Compress workspace, Batch |
| `src/engine/ocrEngine.ts` | Local Tesseract OCR worker wrapper | `tesseract.js` | OCR workspace, Background worker |
| `src/engine/export/sanitize.ts` | Security stripping of catalog trees & executable actions | `pdf-lib` | Exporter, Security workspace |
| `src/components/Viewport/` | Canvas, SVG overlay, and MultiPage virtualization | `pdfjs-dist`, `types.ts` | App shell, Workspaces |

## Entry Points, Background Jobs, & External Services

- **App Entry Point:** `src/main.tsx` mounting into `#root` in `index.html` [FACT].
- **Background Jobs:** Local Web Workers (`export.worker.ts`, `ocr.worker.ts`, `operations.worker.ts`) offload heavy PDF rendering, export, and OCR tasks [FACT].
- **External Services:** None required. Zero cloud tracking or telemetry [FACT: `README.md`]. Tesseract.js language assets are bundled locally in `public/tesseract/` [FACT: `public/tesseract/`].
