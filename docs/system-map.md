# System Map — PdfEditor

FACT unless labeled otherwise. Line counts are approximate (`wc -l`, 2026-10-27).

## Data flow

```mermaid
flowchart LR
    subgraph Browser tab (all client-side)
        user[User actions] --> APP["PdfEditorApp.tsx<br/>(443 lines)"]
        APP --> STORE["store.ts<br/>useSyncExternalStore + HistoryManager"]
        STORE -->|"state + commit()"| CV["PageCanvas.tsx (1198)<br/>overlay events, editors"]
        subgraph Viewport render loop
            R["pdfRenderer.ts"] -->|"raster"| BG[Canvas background]
            CV --> OV[SVG/DOM annotation overlay]
        end
        APP --> TOOLB["Toolbars.tsx (674)"]
        APP --> SB["ThumbnailSidebar.tsx"]
        APP --> PP["PropertiesPanel.tsx"]
        APP --> MODALS["modals/*.tsx"]
        STORE --> EXPORT["exportActions.ts + pdfExporter.ts (692)"]
        EXPORT -->|"bytes"| DL[Download]
        STORE --> OCR["ocrRecognize/ocrLayer/ocrEngine"]
        OCR --> OCRDL[Searchable PDF]
        STORE --> OFFICE["office/*.ts converters"]
        OFFICE --> OFFICEDL[DOCX / EPUB / report]
        STORE <-->|autosave/recovery| IDB[("IndexedDB pdfedito<br/>+ localStorage keys")]
    end
    static[/public: pdfjs worker+cmaps+fonts,<br/>ocr worker+core+lang, fonts TTF/] -.->|static files| R
    static -.-> OCR
```

## Modules

| Path | Responsibility | Depends on | Depended on by |
|---|---|---|---|
| `src/app/page.tsx` / `layout.tsx` | Mount `PdfEditorApp`; document metadata | layout → globals.css | — |
| `src/app/api/route.ts` | Vestigial hello-world GET (template) | — | nothing — see tech-debt |
| `src/proxy.ts` | Per-request nonce CSP (+ security headers set in `next.config.ts`) | `next/server` | every HTML response (Next 16 "middleware") |
| `src/components/pdfedit/PdfEditorApp.tsx` | Layout shell: sections (home/view/edit/annotate/protect/organize/export), file open, autosave wiring, toasts, debug-hook install | store, Viewport, Toolbars, ThumbnailSidebar, PropertiesPanel, StatusBar, Modals, ScannedNotice, ActivityRail | page.tsx |
| `src/components/pdfedit/Viewport.tsx` | Scroll/zoom container, single/continuous view, IntersectionObserver page tracking | store, PageCanvas, pdfRenderer | PdfEditorApp |
| `src/components/pdfedit/PageCanvas.tsx` | Per-page composite: background raster, annotation overlay, tool interactions (text editor, crop handles, ink, form fields), locate/hover boxes | store, types, geometry, textEdit | Viewport |
| `src/components/pdfedit/Toolbars.tsx` | All toolbars + dropdowns (portalized), section switching | store, exportActions | PdfEditorApp |
| `src/components/pdfedit/ThumbnailSidebar.tsx` | Page cards, drag-reorder, per-page ops | store, pdfRenderer | PdfEditorApp |
| `src/components/pdfedit/PropertiesPanel.tsx` | Selected-annotation properties (incl. grouped font dropdown) | store, types (FONT_GROUPS) | PdfEditorApp |
| `src/components/pdfedit/modals/*.tsx` | Signature, Settings, Protect suite (password/watermark/bates/header-footer/redact/flatten), Document suite (merge/extract/split/compress/imagetopdf), Advanced (OCR/Formats/Preflight/Link), base Modal | store, engine modules | PdfEditorApp (via `Modals.tsx` switch on `ModalId`) |
| `src/components/pdfedit/ScannedNotice.tsx` | Scanned-doc notice (exact copy, dismissal persistence) | store, localStorage key `pdfedit.scanNotice.dismissed` | PdfEditorApp, AdvancedModals ("Run Advanced OCR now") |
| `src/components/pdfedit/exportActions.ts` | High-level export/conversion actions invoked by Toolbars | pdfExporter, convert, office/* | Toolbars, debugHook |
| `src/components/pdfedit/debugHook.ts` | `window.__pdfedit` contract: store + debug* functions (audit, debugExport, debugExportFull, debugVerifyExport, debugPageText, debugAdvancedOcr, debugConvertDocx, debugConvertEpub, debugPreflight, debugDocxToPdf) | store, exportActions, ocrLayer, office/* | E2E scripts ONLY |
| `src/state/store.ts` (909) | Single store (`useSyncExternalStore`), `ModalId` union, `commit()` (line 226) = one undo step, tool defaults, nav, zoom, toasts, backgroundTask | types, historyManager, storage (lazy) | every component |
| `src/state/types.ts` (393) | All data types: `ToolType`, annotation interfaces, `PageInfo`, `FontFamilyKey`+font tables, themes | — | store, engine, components |
| `src/engine/pdfRenderer.ts` (318) | pdf.js bootstrap (`import('pdfjs-dist')`, workerSrc `/pdfjs/pdf.worker.min.mjs`), page raster to canvas | pdfjs-dist, public/pdfjs | Viewport, PageCanvas, ThumbnailSidebar, OCR/converters (via render.ts) |
| `src/engine/pdfExporter.ts` (692) | Export: replay annotations/crops/pages into pdf-lib bytes; fontkit TTF embedding; rotation/crop mapping | pdf-lib, @pdf-lib/fontkit, geometry, textEdit (font detection), public/fonts | exportActions, debugHook |
| `src/engine/protect.ts` | AES encrypt/decrypt via `@cantoo/pdf-lib` (ONLY user of the fork) | @cantoo/pdf-lib | ProtectModals |
| `src/engine/convert.ts` (670) | Legacy/format-bridge conversions (incl. `docx` npm use, text extract routes) | docx, pdfjs | exportActions, DocumentModals |
| `src/engine/ocrEngine.ts` (440) | Image preprocessing: grayscale, contrast stretch, Otsu, denoise, skew estimate | — | ocrRecognize |
| `src/engine/ocrRecognize.ts` | Tesseract worker singleton per lang (`/ocr/worker.min.js`, corePath `/ocr/core`, langPath `/ocr/lang`, LSTM_ONLY), `performPageOcr()` | tesseract.js, ocrEngine, pdfRenderer | ocrLayer, office converters, AdvancedOcrModal |
| `src/engine/ocrLayer.ts` | `buildSearchableOcrPdf()`: invisible text layer burn (TextRenderingMode 3, rotation-aware) | pdf-lib, ocrRecognize, geometry | AdvancedOcrModal, debugHook |
| `src/engine/office/pdfToDocx.ts` | PDF→DOCX (clustering, tables, styles, OCR path) | jszip, docx, render.ts, ocrRecognize | exportActions |
| `src/engine/office/pdfToEpub.ts` | PDF→EPUB 3 (container, chapters) | jszip, render.ts, ocrRecognize | exportActions |
| `src/engine/office/docxToPdf.ts` (710) | OOXML parse → layout → PDF | pdf-lib, jszip, render.ts, winAnsi | exportActions |
| `src/engine/office/preflight.ts` | PDF/A-1b checks → `PreflightReport` | — | AdvancedModals, debugHook |
| `src/engine/office/render.ts`, `winAnsi.ts` | Shared rasterization + WinAnsi sanitize/color/XML helpers | pdfRenderer | office engines |
| `src/engine/geometry.ts` | Coordinate transforms (display↔user, rotation), `cropFromMargins()` | — | PageCanvas, pdfExporter, store |
| `src/engine/textEdit.ts` (353) | Text-geometry detection (pdf.js), scanned detection (`isPageScanned`/`isDocumentScanned`), `familyFromName()` | pdfRenderer | PageCanvas, pdfExporter |
| `src/engine/historyManager.ts` | Transactional undo/redo stack | — | store |
| `src/engine/storage.ts` | IndexedDB `pdfedito` (`workingState` autosave/recovery) + localStorage recents LRU | — | store (lazy imports) |
| `src/engine/audit.ts` | `logAction()` audit trail (viewable via debug hook) | — | store, actions |
| `src/engine/errors.ts` | `ERROR_CODES`: PDF_LOAD_FAILED, PAGE_RENDER_FAILED, EXPORT_FAILED, FONT_EMBED_FAILED, FORM_FIELD_FAILED, IMAGE_EMBED_FAILED, MERGE_FAILED, SPLIT_FAILED, OCR_FAILED, STORAGE_FAILED, INVALID_RANGE, UNKNOWN | — | engine modules |

## Entry points, jobs, external services

- **Entry points (FACT)**: single route `/` (`src/app/page.tsx`). HTTP `GET /api` returns hello-world (vestigial). Static assets under `/pdfjs/`, `/ocr/`, `/fonts/`, fixtures.
- **Background jobs (FACT)**: none server-side. In-tab async work: OCR (`backgroundTask` state channel in store), conversions, autosave to IndexedDB.
- **External services (FACT)**: none at runtime — CSP `connect-src 'self'` (`src/proxy.ts:32-36`), no CDN. INFERRED: anything else would be blocked by CSP and violate ADR-0001.
