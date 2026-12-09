---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# System Map — PdfEditor

Module-level dependency map. `[FACT]` unless labeled. Sizes are approximate (2026-12-05); exact counts drift — trust the code.

## 1. Data flow topology

```mermaid
flowchart LR
    subgraph Browser tab (all client-side)
        USER[User actions] --> APP["PdfEditorApp.tsx<br/>shell + section switching"]
        APP --> STORE["zustand vanilla store<br/>store.ts (facade) + storeCore.ts<br/>+ actions/* — commit() = undo step"]
        STORE --> CV["Viewport.tsx + canvas/*<br/>PageCanvas, AnnotationLayer,<br/>tool hooks"]
        subgraph Render loop
            R["pdfRenderer.ts (pdf.js)<br/>LRU raster cache"] -->|"raster"| BG[Canvas background]
            CV --> OV[SVG/DOM annotation overlay]
        end
        APP --> TOOLB["toolbar/*.tsx per-section<br/>+ InkToolbar"]
        APP --> SB["ThumbnailSidebar.tsx"]
        APP --> PP["PropertiesPanel.tsx (dynamic)"]
        APP --> MODALS["Modals.tsx switch → modals/*.tsx"]
        STORE --> EA["exportActions.ts<br/>(lazy chunk)"]
        EA --> WOP["exportOps.ts → export.worker.js<br/>(worker first, sync fallback)"]
        WOP --> EXP["pdfExporter.ts + redact.ts<br/>+ reachabilityGc.ts + flatten.ts"]
        EA --> OFF["office/* converters<br/>(workerized via same worker)"]
        EA --> OCR["ocrRecognize.ts → ocrLayer.ts<br/>searchable PDF"]
        EXP --> DL[Download]
        OFF --> DL
        OCR --> DL
        STORE <-->|"persist 350ms + pagehide"| IDB[("IndexedDB pdfedito-session<br/>+ legacy pdfedito/workingState<br/>+ localStorage keys")]
    end
    STATIC[/"public/: pdfjs worker+cmaps+fonts,<br/>ocr worker+cores+eng lang, 18 fonts"/] -.->|same-origin static| R
    STATIC -.-> OCR
    JSDELIVR["cdn.jsdelivr.net<br/>(opt-in OCR langs only)"] -.-> OCR
    ADS["pagead2.googlesyndication.com<br/>(only if NEXT_PUBLIC_ADSENSE_CLIENT)"] -.-> WB["AdsBanner (Welcome only)"]
```

## 2. Module dependency table

### State layer

| Path | Responsibility | Depends on | Depended on by |
|---|---|---|---|
| `src/state/types.ts` | All data types: `ToolType`, annotation interfaces, `PageInfo`, font tables, themes | — | store, engine, components |
| `src/state/appState.ts` | State shape + `initialState` + `ModalId` union (22 ids incl. `dsc`, `appState.ts:33-58`) + defaults | types | storeCore |
| `src/state/normalize.ts` | Trust-boundary migration/repair of restored numerics + annotations | types | storeCore, documentActions |
| `src/state/storeCore.ts` | zustand vanilla store + persist middleware (IDB `pdfedito-session`, 350 ms debounce, pagehide flush) + `commit()` history push | appState, normalize, historyManager, idb-keyval | actions/*, store |
| `src/state/actions/documentActions.ts` | open/convert/unlock/blank/restoreSession/autosave/`openFileThen` (pendingModal) | storeCore, convert, pdfRenderer, storage | store facade |
| `src/state/actions/annotationActions.ts` | annotation CRUD — all undoable mutations via `commit` | storeCore | store facade |
| `src/state/actions/pageActions.ts` | rotate/delete/insert/reorder/crop/undo/redo/protect-config setters | storeCore | store facade |
| `src/state/actions/attachmentActions.ts` | embedded-file session model + signature gate (ADR-0009) | storeCore, attachments | store facade |
| `src/state/store.ts` | Facade: `Object.assign(base, …actions)`; nav/zoom/toasts; `openBytes` pivot; pendingModal consumption | all actions | every component |

### UI layer (`src/components/pdfedit/`)

| Path | Responsibility | Depends on | Depended on by |
|---|---|---|---|
| `PdfEditorApp.tsx` | Shell: sections, file inputs, autosave wiring, shortcuts, debug-hook install, RecoveryBanner | store, Viewport, ThumbnailSidebar, PropertiesPanel (dynamic), StatusBar, Modals, ActivityRail | `src/app/page.tsx` |
| `Viewport.tsx` + `canvas/*` | Scroll/zoom container; per-page `PageCanvas` composite; `ContinuousScroller` (sidecar/chevron/keyboard page selection in continuous mode — jump guard + IO root + scrollend, CHANGELOG 3.22.3); tool hooks (`useTextTools`, `useShapeTools`, `useInkTools`, `useManipulate`, `useCropTool`, `usePageRender`) | store, geometry, textEdit, pdfRenderer | PdfEditorApp |
| `toolbar/*.tsx` | View/Edit/Organize/Annotate/Protect/Export toolbars (split per section, tech-debt #4) + `InkToolbar.tsx` floating | store, exportActions | PdfEditorApp |
| `ThumbnailSidebar.tsx` | Page cards, drag-reorder, per-page ops | store, pdfRenderer | PdfEditorApp |
| `PropertiesPanel.tsx` + `properties/*` | Selected-annotation properties (lazy: "engine chain loads only when the properties drawer is first shown", `PdfEditorApp.tsx:27-28`) | store, types | PdfEditorApp |
| `Modals.tsx` + `modals/*` | 22-id modal switch; every modal is `next/dynamic`; exhaustiveness guard is a compile error (`Modals.tsx:85-90`) | store, engine modules, exportActions | PdfEditorApp |
| `exportActions.ts` | All export/conversion actions; **owns the fail-closed `getExportedStateBytes` gate** (`exportActions.ts:324-357`) | exportOps, pdfExporter, office/*, ocrLayer, convert | toolbars, modals, debugHook |
| `debugHook.ts` | `window.__pdfedit` contract (18-member, verify.sh-pinned); dev-only install (`debugHook.ts:19`) | store, exportActions | E2E scripts ONLY |
| `ErrorBoundary.tsx` | Per-area React boundaries; app-level "reload only" fallback | audit | PdfEditorApp wrappers |
| `AdsBanner.tsx` | Single env-gated ad surface (Welcome only) | env vars | WelcomeScreen |
| `ScannedNotice.tsx` | Scanned-doc notice + Advanced OCR handoff | store, localStorage `pdfedit.scanNotice.dismissed` | PdfEditorApp, AdvancedModals |
| `WelcomeScreen.tsx` | Hero (Open/Create Blank/Image→PDF) + 13 Quick Tools cards (incl. the DSC card, Task 74) with no-repeats policy (`WelcomeScreen.tsx:5-9,132-199`) | store, AdsBanner | PdfEditorApp |

### Engine layer (`src/engine/`)

| Path | Responsibility | Depends on | Depended on by |
|---|---|---|---|
| `pdfRenderer.ts` | pdf.js wrapper: load (2000-page cap `:36`), render w/ LRU cache, text/image extraction | pdfjs-dist, vendored `/pdfjs/*` | Viewport/canvas, ThumbnailSidebar, documentActions, rasterize |
| `pdfExporter.ts` | Lossless mutation pipeline: `exportModifiedPdfCore` `:873`, streaming batched copyPages `:880-893`, merge/split/images, text-edit burn, redact orchestration, GC invocation | pdf-lib, fontkit, redact, exportSanitize, reachabilityGc, flatten, textEdit, attachments, ink, geometry, limits | exportOps, exportWorker |
| `exportOps.ts` | Worker-first op wrappers with IDENTICAL sync fallback (`:4-8,157-337`); audit replay; burn finisher | exportWorker source, pdfExporter, office/* | exportActions, debugHook |
| `exportOpsClient.ts` | Worker client: serialized op chain, permanent disable latch on fatal/timeout (`:148-161`), `ExportWorkerTimeoutError` | — | exportOps |
| `exportWorker.ts` | Worker source; COMPILED artifact `public/workers/export.worker.js` ("NEVER hand-edit", `:9-11`) | pdfExporter, office, redact, audit | generated artifact |
| `redact.ts` | True redaction glyph surgery (1502 lines): kill boxes `mul(tm, ctm)` page-space (`:654-685,1143-1153`), `'`/`"` T* advance (`:1027-1040`), `replaceStream` dict preservation (`:1238-1260`), awaited `pendingWrites` (`:1475-1486`) | pdf-lib, limits | pdfExporter, debugHook |
| `reachabilityGc.ts` | Mark-and-sweep orphan GC before final save; `scrubMergedBaseCatalog` (`:231-287`); encrypted skip (`:97-98`) | pdf-lib | pdfExporter, rasterize, exportOps |
| `exportSanitize.ts` | Strips /AA + hostile /A actions + media subtypes from copied pages | pdf-lib | pdfExporter |
| `sanitize.ts` | Link URL allowlist + image file validation (25 MB cap) | — | components, state |
| `limits.ts` | Decompression ceilings (512 MB global; declared/streaming/post-decode layers) | DecompressionStream | redact, imageReplace, convert, docxToPdf |
| `flatten.ts` | Bakes source `/Annots` into content on export | pdf-lib | pdfExporter |
| `rasterize.ts` | MAIN-THREAD pdf.js raster passes: compress presets, burn finisher (`finishExportWithBurn` `:208`) | pdfRenderer, pdfExporter | exportOps, exportActions |
| `historyManager.ts` | Deep-cloned undo/redo snapshots (100 / 64 MB, adaptive clone) | — | storeCore |
| `storage.ts` | Legacy IDB session (`pdfedito`/`workingState`) + localStorage recents/prefs/theme | idb-keyval | documentActions, components |
| `textEdit.ts` | Edit-existing-text line reconstruction + paragraph clustering + scanned detection | pdfRenderer | canvas hooks, pdfExporter |
| `textLayout.ts` | Pure text typesetting core (`linesToPdfBytesCore` `:31`) | pdf-lib | pdfExporter, worker |
| `ink.ts` | Stroke geometry shared by render+export (perfect-freehand) | perfect-freehand | canvas, pdfExporter |
| `imageReplace.ts` / `imageReplaceShared.ts` | In-place image XObject replacement; pdf-lib-free seam keeps first-load small | pdf-lib, limits | exportOps, components |
| `convert.ts` / `convertRoute.ts` | Open-time conversion to PDF (images/text/office routing); 20 MB text gate (`:226`) | jszip, docx model, limits | documentActions |
| `attachments.ts` | Embedded files (100 MB cap) + digital-signature detection (`hasDigitalSignatures` `:401`) | pdf-lib | attachmentActions, pdfExporter |
| `protect.ts` | AES-256 via `@cantoo/pdf-lib`, single import site (`:13,34`) | @cantoo/pdf-lib | AdvancedModals |
| `sign/*` (8 files) | DSC digital signing, ZERO new dependencies (ADR-0011): `pkcs12.ts` (RFC 7292 parse, PBE ciphers, MAC), `ciphers.ts` (DES/3DES/RC2/RC4, PBES2), `cert.ts` (X.509 minimal reader), `asn1.ts` (DER), `cms.ts` (RFC 5652 SignedData), `rsa.ts` (BigInt PKCS#1 v1.5 + CRT), `incremental.ts` (revision append + `/Prev` xref chain), `pdfsign.ts` (ByteRange embedding + widget/stamp on pdf-lib) | pdf-lib (pdfsign only) | DscModal, ProtectToolbar, welcome DSC card |
| `pageSpec.ts` | Order-preserving page-selection parser (`parsePageSpec :75`: ranges, open-ended, reversed, `#`, arithmetic steps, `0` = blank) + `applyPageSelection` (`:162`, blank materialization) — online2pdf parity (Task 72) | — | AdvancedModals (compress/split/extract), pdfExporter |
| `audit.ts` | 250-entry in-memory ring logger + drain (`drainLogsSince` `:63`) | — | everywhere, worker, debugHook |
| `errors.ts` | `PdfEditError` + 12 `ERROR_CODES` + `wrapError` | — | engine modules |
| `ocrEngine.ts` / `ocrRecognize.ts` / `ocrLayer.ts` / `ocrPrefetch.ts` / `ocrLangs.ts` | OCR stack: preprocess, Tesseract singleton w/ watchdog (`ocrRecognize.ts:227-246`), invisible text layer, idle warm-up, language registry | tesseract.js, imageOpsCore, idb-keyval | modals, ScannedNotice, PdfEditorApp |
| `imageOpsCore.ts` / `imageOpsWorker.ts` / `imageOpsClient.ts` | DOM-free pixel ops (ONE algorithm source) + generated worker artifact + client | — | ocrEngine, ocrRecognize, generated artifact |
| `office/*` (9 files) | Hand-rolled DOCX→PDF, PDF→DOCX/EPUB, chart/SmartArt/OMML, PDF/A preflight, WinAnsi guards | pdf-lib, jszip, docx, limits | convert, exportOps, exportWorker |

## 3. Entry points

| Entry | Evidence |
|---|---|
| `/` → `PdfEditorApp` | `src/app/page.tsx:1-5` |
| `/about`, `/help`, `/privacy` → SeoShell pages | `src/app/about/page.tsx:12-14`, `help/page.tsx:12-15`, `privacy/page.tsx:11-14` |
| `sitemap.ts` (4 URLs), `robots.ts` | `src/app/sitemap.ts:12-20`, `robots.ts:13-15` |
| Workers (background) | `public/workers/export.worker.js` + `imageops.worker.js` — generated from `src/engine/exportWorker.ts` / `imageOpsWorker.ts` via `scripts/gen_export_worker.ts` / `gen_imageops_worker.ts` |
| `src/proxy.ts` | Nonce CSP middleware (server mode only) |

## 4. External service touchpoints

| Touchpoint | Direction | Gate | Evidence |
|---|---|---|---|
| `cdn.jsdelivr.net` | inbound fetch | user opt-in only for non-bundled OCR languages; `connect-src` sole exception | `ocrLangs.ts:44-47`; `gen_cloudflare_headers.mjs:123` |
| AdSense | inbound script/frame/img | build-time env `NEXT_PUBLIC_ADSENSE_CLIENT`+`SLOT`; Welcome surface only; ADR-0009 | `AdsBanner.tsx:29-30,106` |
| Cloudflare Pages | deploy-time | `CLOUDFLARE_API_TOKEN` env; script-driven | `deploy_cloudflare.sh:20-24` |
| Same-origin static | `/pdfjs/`, `/ocr/`, `/fonts/` | sha256 manifest `docs/asset-integrity.json` (219 files) | `check_vendored_assets.ts:4-9` |

`[INFERRED]` Vendor lock-in: Cloudflare Pages (`_headers` format + wrangler deploy) and jsDelivr are the only external dependencies at runtime; both have documented fallback-free behavior (CSP has no other hosts).
