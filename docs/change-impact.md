# Change Impact — PdfEditor

The most important doc: **"If I change X, what else breaks?"**

Cross-cutting couplings first, then per-area table. FACT unless tagged.

## Global couplings (apply to almost any change)

1. **`src/state/types.ts` is the hub.** Adding/renaming a field here forces edits in: `store.ts` (defaults/commit), `PageCanvas.tsx` (rendering + interaction), `pdfExporter.ts` (export replay), `PropertiesPanel.tsx` (if user-editable), `debugHook.ts` (if state needs E2E access). Search consumers with `grep -rn "<TypeName>" src/`.
2. **Every annotation type exists in 4 places that must stay in sync** (INFERRED from code layout, FACT for each file's role):
   `types.ts` interface → `PageCanvas.tsx` draw/interact → `pdfExporter.ts` burn-to-PDF → optional `PropertiesPanel.tsx` controls. Miss one and you get silent no-ops (annotation renders but never exports, or vice versa).
3. **Tool additions**: `ToolType` union (`types.ts:24`) → toolbar buttons (`Toolbars.tsx`) → `activeTool` handling in `PageCanvas.tsx` → pointer-down/move/up state machine → export. Verify cursor changes, Escape/undo, and that `debugHook` `setTool` works (E2E relies on it).
4. **Font changes** touch THREE layers: preview (`src/styles/app.css` @font-face), types (`FONT_FAMILY_*` tables in `types.ts`), export (`FONT_FAMILY_TTF` embedding in `pdfExporter.ts` + files in `public/fonts/`). Missing one layer = canvas/PDF mismatch or export failure with `FONT_EMBED_FAILED`.
5. **Any new static asset path** must be added to the CSP matcher exclusion if it's served as a document (it usually isn't) and must respect `connect-src 'self'` — no external URLs anywhere.
6. **Undo/redo**: any new state that should undo goes through `commit()` (`store.ts:226`). Preview/draft state must NOT (see crop preview pattern: `cropMarginsPreview` — visual-only, dedupe-checked).

## Per-area table

| Change area | Blast radius | Files to re-verify | Tests to run |
|---|---|---|---|
| **PageCanvas interaction** (pointer, hit-testing, editors) | All tools' UX; locate/hover; crop previews | `Viewport.tsx` (event routing, zoom math), `store.ts` (tool state), `textEdit.ts` (detection), `geometry.ts` (coords), `app.css` (overlay z-order: locate 69 < hover 70) | `e2e_task12_scanned.sh`, `e2e_task13_ocr_engines.sh` (A,B), `e2e_live_ink.sh` if ink touched, `e2e_crop_margins.sh` if crop touched |
| **`store.ts` commit/history** | Every undo/redo, every tool | `historyManager.ts`, all callers of `commit` (grep `commit(` — store.ts has 10+), `debugHook.ts` (store shape exposed) | All suites; specifically undo checks in `e2e_crop_margins.sh` (single-step batch) |
| **pdfRenderer / pdf.js upgrade** | Rendering, text detection, OCR input, conversions | `getPdfJs()` worker path (`pdfRenderer.ts:19`), `public/pdfjs/` version match (worker must match npm version), `textEdit.ts` (operator/geometry APIs differ between pdf.js majors — pdfjs 6 has no `paintJpegXObject`), `office/render.ts`, **page-raster cache** (`renderPageToCanvas` — see Raster cache row) | `e2e_task13_ocr_engines.sh` (C), `e2e_task12_scanned.sh` |
| **Page-raster cache** (`pdfRenderer.ts` — perf) | Background rendering correctness | Cache key = `docEpoch\|pageIndex\|zoom\|dpr\|rotation\|WxH`; `docEpoch++` + `clearRenderCache()` in `loadDocument`; `clearRenderCache()` also in `store.setPdfDoc` + `store.replaceDocument`. **If you add ANY new path that swaps the backing pdfDoc, call `clearRenderCache()`** or pages show stale pixels. Annotation edits intentionally do NOT clear it (background is unchanged — that's the win) | `e2e_task13_ocr_engines.sh` A-suite (nav both directions = cache round-trip), H1 |
| **`annotationsByPage` slice** (`store.ts` — perf) | Overlay correctness per page | ALL annotation mutations must flow through `set()`/`commit()` — `set()` regroups the per-page Map (referential-stable per page). Bypassing `set` for annotations breaks re-render isolation. PageCanvas selects slices via `useAppSelector`; `React.memo` on PageCanvas/Thumb. Selectors must return stable refs (Map.get / state fields), never fresh objects | `e2e_task12_scanned.sh` (typing/hover flows), `e2e_task13_ocr_engines.sh` B-suite |
| **pdfExporter export replay** | Every saved file | annotation burn per type, `geometry.ts` display→user mapping, rotation composition (`rotation`+`baseRotation`), `/CropBox` (`applyCropBox`), font embedding path, text-edit burn pass (`collectTextEditedPages`/`burnTextEditedPages` — runs after redaction, before `ensureFontFileLength1`, fail-open; dpi/quality from `ExportInput.burnDpi/burnJpegQuality` via `resolveBurnDpi/resolveBurnQuality` — see invariants Task 37/38), `debugHook.debugVerifyExport` | `e2e_crop_margins.sh` (verifies /CropBox via pdf.js round-trip), `e2e_task13_ocr_engines.sh`, `e2e_burn_textedit.sh` + `verify_burn_failopen.ts` (text-edit burn incl. 300-DPI pref plumbing), `verify_font_export.ts` |
| **Fonts (`public/fonts/`, FONT_* tables)** | Properties dropdown, Edit Text re-detection, export fidelity | `types.ts` (FontFamilyKey, FONT_GROUPS/LABELS/TTF/PDF), `PropertiesPanel.tsx` (optgroup), `pdfExporter.ts` (fetchTtf cache, subset embed + customName, `ensureFontFileLength1` — MUST run before every save, see invariants Task 36), `textEdit.ts familyFromName()`, `app.css` @font-face | `e2e_task13_ocr_engines.sh` B1–B3, `scripts/verify_font_export.ts` (Acrobat FontFile2//Length1 regression, qpdf-backed) |
| **OCR pipeline** (`ocrEngine/ocrRecognize/ocrLayer`) | Advanced OCR, scanned-doc flows, converters' OCR path | `public/ocr/` assets present + paths (`ocrRecognize.ts:52-54`), `AdvancedModals.tsx` (progress UI), `ScannedNotice.tsx` ("Run Advanced OCR now"), converters' `performPageOcr` calls, worker termination on unmount | `e2e_task13_ocr_engines.sh` C-suite + H1 (no console errors) |
| **Scanned detection** (`textEdit.ts`) | Notice firing, Edit Text gating | `ScannedNotice.tsx` copy + localStorage key `pdfedit.scanNotice.dismissed`, `PdfEditorApp.tsx` per-file verdict keying (`scannedForRef` — stale-verdict bug), `PageCanvas.tsx` toasts | `e2e_task12_scanned.sh` (20 checks) |
| **office converters** | DOCX/EPUB/Preflight outputs | `office/render.ts`, `office/winAnsi.ts` (sanitize before embedding text), exportActions wiring, FormatsModal matrix copy, debugHook converters | `e2e_task13_ocr_engines.sh` D1/E1/F1/G1 |
| **protect.ts / encryption** | Password protect + decrypt-rebuild | Must stay `@cantoo/pdf-lib` only; `ProtectModals.tsx`; `exportActions.rebuildDecryptedCopy`; `scripts/audit-verify-encrypted-export.mjs` exists for byte-level verification | that audit script + manual protect flow |
| **`src/proxy.ts` (CSP)** | Everything — a too-strict CSP white-screens the app; too-loose defeats the audit fix (R10) | `next.config.ts` headers, `public/pdfjs/` + `/ocr/` (worker/WASM needs `wasm-unsafe-eval`, `worker-src blob:`), inline styles (`style-src 'unsafe-inline'` for Next), dev-only `unsafe-eval`+`ws:` must stay dev-gated | `npm run build` + prod-mode smoke (`npm run start`), full E2E (dev CSP differs) |
| **storage.ts / autosave** | Session recovery, recents | `store.ts` lazy imports (lines 274, 493), IndexedDB name `pdfedito` v `DB_VERSION`, localStorage keys (`pdfedito_recent_files` cap 10, prefs/theme/scanNotice) | manual reload-recovery + `e2e_task12_scanned.sh` (dismissal persistence across reload) |
| **debugHook.ts** | ALL E2E (breaking hook = 6 suites fail) | keep `window.__pdfedit.store` + every `debug*` name stable; `debugExportFull` must return proper base64 (latin1 bug fixed once already) | run all suites |
| **New modal (`ModalId`)** | All modal wiring is switch-based and greppable | `store.ts` (ModalId union `:45-66` + `openModal` `:353`), `Modals.tsx` (exhaustive `switch` at `:29` — add case), `Toolbars.tsx` (menu entry), engine module if it invokes one, `debugHook.ts` (probe if E2E must trigger/verify it), `types.ts` (any payload state) | new suite or extend `e2e_task13_ocr_engines.sh`; all suites for regression |
| **Toolbars/dropdowns** | All menus | portalized Dropdown must re-anchor on content resize (ResizeObserver), section switching in store, exportActions wiring | suites touching affected menu |
| **types.ts PageInfo/pages ops** | Reorder/rotate/delete/insert, export mapping | `originalIndex` preservation, ThumbnailSidebar DnD, reorganizer modal, exporter page mapping | `e2e_flex_sidebar_convert.sh` (sidebar DnD) + manual: **no dedicated organize suite exists** (testing.md gaps) |
| **Tailwind/app.css** | Every visual | `globals.css` → tailwind, `app.css` custom classes (z-index ladder for overlays), theme variables (`ThemeName`: light/sepia/nordic/dark/oled) | visual smoke + affected suite |

## Environment/config coupling

- Only runtime env var: `process.env.NODE_ENV` (`src/proxy.ts:23` dev-CSP gate). See `config-and-env.md` — it is short.
- No server-side config exists. The former `prisma/` + `db/` vestiges were deleted 2026-10-27 (tech-debt #3 resolved) — any re-introduction of a backend requires ADR-0001 revision.

## API contracts coupling

- Internal-only. `window.__pdfedit` hook + storage keys + export byte contracts documented in `api-contracts.md`; changing any of them is a breaking change for E2E, not for users.
