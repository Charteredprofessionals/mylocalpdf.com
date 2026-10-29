# Architecture Specification: PdfEditor

## 1. High-Level Architecture

PdfEditor employs a decoupled dual-layer architecture:
- **Presentation & Viewport Layer**: Multi-layer HTML5 Canvas + SVG + DOM overlay inside hardware-accelerated WebView2 / Modern browser.
- **Engine Layer**: Direct byte manipulation engine using `pdf-lib` + WebAssembly / Rust native bindings for high-throughput PDF generation.

```
┌────────────────────────────────────────────────────────────────────────┐
│                          PdfEditor Application                          │
├────────────────────────────────────────────────────────────────────────┤
│  Top Toolbar: Tools [Text, Links, Forms, Images, Sign, Whiteout, ...]  │
├───────────────────┬────────────────────────────────────────────────────┤
│ Thumbnail Sidebar │ Viewport & Multi-Layer Canvas                      │
│ - Page cards      │ ┌────────────────────────────────────────────────┐ │
│ - Drag reorder    │ │ Layer 3: Selection Handles & Active Gizmo      │ │
│ - Page delete     │ ├────────────────────────────────────────────────┤ │
│                   │ │ Layer 2: Vector Annotations / Text / Overlays  │ │
│                   │ ├────────────────────────────────────────────────┤ │
│                   │ │ Layer 1: Rasterized Background Page (PDF.js)   │ │
│                   │ └────────────────────────────────────────────────┘ │
├───────────────────┴────────────────────────────────────────────────────┤
│  Bottom Page Bar: [Page 1 of N] [Delete] [Zoom -/+] [Rotate] [Insert]  │
└────────────────────────────────────────────────────────────────────────┘
```

## 2. Coordinate Transformation Matrix (CTM)

To ensure pixel-perfect fidelity across different DPIs, zoom levels, and rotations:
- **PDF User Unit Space**: Standard 72 DPI coordinate system where $(0,0)$ is bottom-left (or top-left normalized).
- **Viewport Canvas Space**: Scaled by devicePixelRatio and user zoom level $Z \in [0.25, 4.0]$.
- **Projection Formula**:
  $$x_{\text{canvas}} = (x_{\text{pdf}} \cdot Z) + \text{offsetX}$$
  $$y_{\text{canvas}} = (y_{\text{pdf}} \cdot Z) + \text{offsetY}$$
  $$x_{\text{pdf}} = \frac{x_{\text{canvas}} - \text{offsetX}}{Z}$$
  $$y_{\text{pdf}} = \frac{y_{\text{canvas}} - \text{offsetY}}{Z}$$

## 3. Lossless PDF Mutation Pipeline

When user triggers **Export**:
1. Base PDF document is loaded into memory buffer.
2. For each page in order (respecting deleted, inserted, or reordered pages):
   - Apply geometric rotation (`page.setRotation(...)`).
   - Draw whiteout redaction boxes using vector drawRectangle with solid fill.
   - Inject text annotations with exact font metrics and RGB color vectors.
   - Embed rasterized signatures / images with PNG/JPEG format transcoding.
   - Draw vector paths for freehand drawings, arrows, lines, and shapes.
   - Inject interactive AcroForm widget fields for text fields & checkboxes.
3. Save modified document into unified Uint8Array binary and trigger immediate streaming download / file save.

---

## 4. Global State Store (`src/state/store.ts`)

A minimal external store (no third-party state library) backed by React's `useSyncExternalStore`. It is the single source of truth for document state, UI/theme state, undo/redo history, and **background tasks**.

Key members:
- `ui.theme` — one of `'light' | 'sepia' | 'nordic' | 'dark' | 'oled'`.
- `ui.activeBackgroundTask` — an in-flight async job (currently OCR) so downloads can complete after the originating component unmounts.
- `triggerAutoDownload(fileName, content, mimeType)` — creates its own anchor element and triggers a browser download independent of any mounted component. This decouples long-running exports/OCR from the React component lifecycle.

## 5. Theme Engine (`src/styles/design-tokens.css`)

All visual surfaces are driven by CSS custom properties. Five variant token sets are defined as classes on `<body>`:
`theme-light`, `theme-sepia`, `theme-nordic`, `theme-dark` (default), `theme-oled`.

- Selection is persisted to `localStorage` (`pdfedito_theme`) and applied as `body.theme-<name>`.
- `App.tsx` maps `theme !== 'light' && theme !== 'sepia'` to the `isDarkMode` flag for components that still branch on it.

## 6. Settings & Preferences Subsystem (`src/components/Modals/SettingsModal.tsx`)

A single tabbed modal (opened from the Activity Rail gear icon) replaces scattered preference UIs. Tabs:
1. **Themes & Display** — 5 theme selector cards with descriptions.
2. **Mouse & Keyboard** — wheel-zoom direction, scroll sensitivity, shortcut-profile selector.
3. **Save & Export** (Task 38) — text-edit burn resolution (DPI select: 150/200/300/400, clamped 96–400 in `loadPrefs` + `resolveBurnDpi`) and burned-page JPEG quality (0.5–1 slider); persisted via `EditorPrefs` (`pdfedito_prefs`), consumed by the export burn pass through `ExportInput.burnDpi/burnJpegQuality`.
4. **Bug & Crash Capture** — live diagnostic log from `src/engine/audit.ts` with Export JSON / Clear.
5. **Keyboard Shortcuts** — the full shortcut reference (migrated here from the former standalone `KeyboardShortcutsModal`, which has been removed).

## 7. Audit / Diagnostics Logger (`src/engine/audit.ts`)

A process-wide ring logger capturing action events (`open`, `encrypt`, `ocr`, etc.) used by the Settings → Bug & Crash Capture tab. Supports `logAction`, `getLogs`, and `clear`, and is exported as JSON for bug reports.

## 8. Page Reorder Indexing (`OrganizeWorkspaceView` / `PageReorganizerModal`)

Each page card exposes two distinct indices:
- **Original** (`PageItem.originalIndex`) — the page's source position in the original PDF (immutable during a session).
- **New Sequence** (array position `idx`) — the page's current position after reordering.

The top-left grip badge shows `Orig #N`; the bottom label shows `Page N (current sequence)` so users can tell where a page came from versus where it now sits.

## 9. OCR Background Task Flow (`OcrWorkspaceView`)

`handleRunOcr` registers `appStore.setBackgroundTask(...)`, runs Tesseract across pages, then calls `triggerAutoDownload()` to emit the `.txt` result. Because the download is performed by the store-level helper (not a component effect), it fires even if the user switches workspaces mid-job.

