# Invariants & Gotchas — PdfEditor

Things that must stay true; non-obvious behavior; past bugs with fixes. FACT unless tagged. "Past bug" entries are evidenced in `worklog.md` (Task IDs cited).

## Must-always-be-true (violations = broken app)

1. **Client-side only** — no runtime fetch to any server, no DB, no websockets in production. Enforced socially (ADR-0001) and technically by CSP `connect-src 'self'` (`src/proxy.ts:32`). Adding a fetch will silently work in dev (ws:/unsafe-eval relaxations) and fail in prod.
2. **Coordinate spaces**: annotations/crops live in **display space: top-left origin, y-down, 72 dpi** (`types.ts:8-10`). PDF user space is bottom-left y-up. All conversions via `src/engine/geometry.ts`. Never hand-roll a flip.
3. **Rotation is composed**: user `rotation` (0/90/180/270) on top of baked `baseRotation` (`types.ts:17-18`). Export and OCR layer both re-derive user-space coords through rotation-aware mapping (`ocrLayer.ts` displayPointToUser). Test with a 90°-rotated page before touching either.
4. **`pageIndex` mutable vs `originalIndex` immutable** (`types.ts:14-15`): reorganize/delete reindexes `pageIndex`; export and OCR stats always key by `originalIndex`. Blank pages (`isBlank`) exist only in-editor and are skipped by OCR (`ocrLayer.ts` filters `!p.isBlank`).
5. **One commit = one undo step** (`store.ts:226`). Batch user actions (e.g. odd/even crop margins across pages) must be a single commit. Preview state (`cropMarginsPreview`, crop drafts) never enters history.
6. **Encryption fork isolation**: `@cantoo/pdf-lib` is imported ONLY in `src/engine/protect.ts:7`. The plain `pdf-lib` cannot do standard security handlers. Don't "deduplicate" these imports.
7. **Self-hosted asset contract**: pdf.js worker `/pdfjs/pdf.worker.min.mjs` (`pdfRenderer.ts:19`), cMapUrl `/pdfjs/cmaps/`, standardFontDataUrl `/pdfjs/standard_fonts/`; Tesseract `workerPath '/ocr/worker.min.js'`, `corePath '/ocr/core'`, `langPath '/ocr/lang'`, LSTM_ONLY (`ocrRecognize.ts:52-54`). Worker version must match the `pdfjs-dist` npm version. CSP allows no other origins.
8. **tsc must stay 0-error** (`npx tsc --noEmit`); `next.config.ts typescript.ignoreBuildErrors: false` makes the build enforce it. `noImplicitAny: true` since 2026-10-27 (tech-debt #1 resolved) — keep it on.
9. **E2E depends on `window.__pdfedit`**: top-level members `store` (whose methods include `setTool` at `store.ts:305` and `select` at `store.ts:361`), `audit`, `debugExport`, `debugExportFull`, `debugVerifyExport`, `debugPageText`, `debugAdvancedOcr`, `debugConvertDocx`, `debugConvertEpub`, `debugPreflight`, `debugDocxToPdf` (`debugHook.ts`). Renames break all suites.
10. **process/sandbox hygiene**: agent-browser sessions must be explicitly closed; leaked debug browsers once exhausted the process table (`spawn EAGAIN`, worklog Task 14).
11. **Raster-cache invalidation**: the page-raster LRU (`pdfRenderer.ts`) is keyed by `docEpoch|page|zoom|dpr|rotation|size`. Any code that swaps the backing `pdfDoc` outside `loadDocument`/`setPdfDoc`/`replaceDocument` MUST call `clearRenderCache()` — otherwise pages render stale pixels. Annotation edits must NOT clear it.
12. **Annotations flow through `set()`/`commit()` only**: `state.annotationsByPage` (perf slice) is regrouped inside `set()`. Direct `state.annotations = …` mutations break per-page re-render isolation silently (no crash — stale overlays).

## Non-obvious behavior / ordering requirements

- **pdf.js v6 API drift**: no `paintJpegXObject`; scanned detection checks image-XObject ops via `OPS` (`textEdit.ts`). Upgrading pdf.js majors requires re-verifying `isPageScanned()` and text-geometry detection.
- **CSP nonce mechanics** (`src/proxy.ts`): the CSP header is set on the REQUEST headers so Next stamps bootstrap scripts with the nonce; `strict-dynamic` lets chunks inherit. `next.config.ts` comment still says "src/middleware.ts" — the file is `src/proxy.ts` (Next 16 rename). Stale comment, working code.
- **Dev vs prod CSP differ**: dev adds `'unsafe-eval'` + `ws: wss:` (React Refresh/HMR). A CSP regression that only manifests in prod is expected to exist in this gap — always smoke-test `npm run build && npm run start`.
- **Continuous-view page tracking** uses IntersectionObserver with a scrollend-based suppress guard (1500 ms fallback) so observer callbacks can't bounce `currentPageIndex` mid-scroll (Task 14 nav fix). Don't shorten the guard or re-introduce the 700 ms fixed suppress.
- **Keyboard nav is focus-guarded**: ArrowLeft/Right, PageUp/Down ignored while focus is in input/textarea/contenteditable (store nav handlers).
- **Scanned verdicts are per-file** (`PdfEditorApp.tsx` `scannedForRef`): detection is async; a stale verdict from doc A must never fire the notice for doc B (past bug, Task 12).
- **Scanned dismissal is sticky**: `localStorage['pdfedit.scanNotice.dismissed'] === '1'` permanently silences the notice; Edit Text then toasts honestly instead. E2E asserts persistence across reload.
- **Toolbars dropdowns are portalized** (can't be clipped by toolbar overflow) and re-anchor via ResizeObserver when panel height changes (e.g. crop-margins schematic). If a dropdown clips/floats wrong, check the portal, not the toolbar overflow.
- **Export uses object streams**: pdf-lib saves with `useObjectStreams`, so byte-searching the exported file for plain tokens (`/CropBox`) FAILS even when present — verify via pdf.js round-trip (`debugVerifyExport`), not grep (Task 9 gotcha).
- **FontFile2 needs /Length1 and pdf-lib doesn't write it** (Task 36): every export/merge/split path must run `ensureFontFileLength1(doc)` before `doc.save()`. pdf-lib defers font embedding to save-time (`flush()`), so the helper flushes first (idempotent — `PDFFont.embed()` is `modified`-guarded). Acrobat refuses to extract FontFile2 lacking /Length1 — "Cannot extract the embedded font 'X-<n>'" — while pdf.js renders fine, so the bug is invisible in-app and in browser E2E; only `scripts/verify_font_export.ts` (qpdf-backed) and Acrobat itself catch it. Custom TTF embeds also pass `customName` (file stem, e.g. `Carlito-Bold`) so BaseFont is a clean PostScript name instead of pdf-lib's random `-<n>` suffix. Do NOT remove the `await doc.flush()` — without it the patch runs before any font object exists and silently no-ops.
- **Text-edit pages burn to raster on export — and that is page-level, on purpose** (Task 37): `commitTextEdit` tags the whiteout cover + replacement text with `origin:'textedit'`; `exportModifiedPdf` then rebuilds the output replacing every flagged page with a pdf.js render of the vector intermediate at the user-chosen resolution (Task 38: `EditorPrefs.burnDpi/burnJpegQuality` → `ExportInput.burnDpi/burnJpegQuality`, clamped by `resolveBurnDpi/resolveBurnQuality`; absent/invalid → 200 DPI / q0.92). Load-bearing details: (1) the burn runs AFTER true redaction and BEFORE `ensureFontFileLength1` — reorder and burned pages could resurrect un-redacted pixels or skip the font heal; (2) unedited pages MUST go through `copyPages` verbatim — do not "optimize" into in-place `/Contents` mutation, that would keep the original glyphs extractable in the raw file; (3) detection is `origin === 'textedit'` on ANY annotation — plain whiteout/text from other tools must NEVER get the tag or they would silently rasterize their pages; (4) the pass is fail-open (render failure → vector export + `burn-textedit-failed` audit row) — saving must never break because of the burn; (5) EVERY new export entry point that can burn must pass the prefs through (Save, Compress-lossless, Protect bake-in, debug exports) — the defaults silently applying is not an error but a fidelity bug users will report as "my setting does nothing". Verified by `e2e_burn_textedit.sh` (browser, incl. 300-DPI pref plumbing) + `verify_burn_failopen.ts` (bun).
- **debugExportFull must return real base64**: it once returned a raw latin1 binary string in `b64` (Task 9 fix, `debugHook.ts`). Keep `btoa` encoding.
- **OCR workers are per-language singletons** — create once, `terminateOcrWorker()` on teardown; forgetting leaks WASM workers and RAM in long sessions.
- **Crop floors**: interactive crop and margin-crop clamp kept area ≥ 12 pt (`geometry.ts cropFromMargins`, PageCanvas min-area). The margins panel additionally warns/degrades at < 24 pt usable.
- **Text hit-testing threshold**: in-place editor only opens when `fontSize * zoom ≥ 5` px ("too small" toast). Locate-mode outlines cap at 140 lines (`LOCATE_MAX`).
- **`noValidate`-style trust**: annotations render straight from state — there is no sanitization boundary between store and DOM for coordinates; only text content passes through React escaping. New annotation fields must avoid `dangerouslySetInnerHTML`.

## Fragile areas — do not touch without reading X

| Area | Read first | Why fragile |
|---|---|---|
| `PageCanvas.tsx` (1198 lines) | change-impact.md PageCanvas row | 15 tools' interaction state machines + 3 preview systems in one file; z-index ladder (locate 69/hover 70) relied on by tests |
| `pdfExporter.ts` (692) | invariants 2-4, 6; `geometry.ts` | display→user mapping, rotation composition, crop→/CropBox, font subsetting all intersect here |
| `store.ts` (909) | change-impact store row | commit/history/ModalId/nav/toasts/backgroundTask; lazy storage imports (lines 274, 493) |
| `src/proxy.ts` | invariants 7; ADR-0004 | one wrong directive = white screen or audit regression |
| `office/docxToPdf.ts` (710) | ADR-0006, IMPLEMENTATION_STATUS §7 | hand-rolled OOXML layout engine; SmartArt/charts/OMML intentionally skipped |
| `public/ocr/` (46 MB) | ADR-0003 | versioned worker+core+lang must stay mutually consistent; never partially update |

## Past bugs & fixes (from worklog; keep fixes intact)

- **IntersectionObserver nav bounce** (Task 14): continuous mode bounced `currentPageIndex` during programmatic scroll; fixed with scrollend-based guard (1500 ms fallback). Don't replace with plain observer.
- **Stale scanned verdict cross-file** (Task 12): doc A's scan verdict fired doc B's notice; fixed with per-file `scannedForRef` keying.
- **debugExportFull latin1-as-base64** (Task 9): `atob` consumers crashed; fixed with proper `btoa`.
- **agent-browser eval no-op**: bare function expressions return `{}` without executing — scripts must use explicit `(() => …)()`. E2E-script bug class, not app bug (Task 9).
- **agent-browser same-URL open is a NO-OP** (Task 38): `open http://localhost:3000` while already there does not reload — a real reload needs an `about:blank` hop between the two opens. Symptom: freshly-seeded localStorage "not loaded" by the app.
- **E2E prefs seeding MUST go through `store.setPrefs`** (Task 38): seeding raw `localStorage['pdfedito_prefs']` is silently stomped at boot — the zustand persist middleware restores `prefs` from the IndexedDB session and `hydrateMerge` (storeCore.ts) lets IDB values override localStorage values in the `{...current, ...persisted}` spread. Real users are unaffected (setPrefs writes localStorage AND the store AND IDB), but test seeding must follow the same path or assert stale values. Symptom: store shows defaults although localStorage has the seeded value.
- **Click coordinates vs page-bar**: E2E clicks must avoid the top page-bar strip (use `y = height*0.35`); overlay hit-testing treats that strip specially.
- **dev-server torn state** after sandbox crash caused phantom "nav doesn't work" reports (Task 14) — verify with a clean dev server before debugging nav.
- **Unused scaffold broke tsc** (Task 14): deleted `src/components/ui`, `src/hooks`, `src/lib` (deps not installed); if you re-add shadcn-style components, install their deps first.
