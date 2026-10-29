# Troubleshooting — PdfEditor

Symptom → likely cause → where to look → fix. FACT unless tagged. Logs: `dev.log` (repo root, written by `npm run dev` via `tee`), browser DevTools console, and the in-app audit trail (`window.__pdfedit.audit()`).

## Reading logs first

1. **`dev.log`** — Next dev/compile output. Look for `✓ Compiled`, type errors (`Type error:`), module-not-found. A torn/killed dev server leaves stale `.next` state: `rm -rf .next && npm run dev`.
2. **Browser console** — app errors surface as page errors; E2E suites assert **zero page/console errors** (H1 checks), so any console noise is a regression.
3. **`window.__pdfedit.audit()`** — in-app action log (`src/engine/audit.ts logAction()`); every crop/protect/export action appends here.
4. **`window.__pdfedit.store` state** — `annotations`, `pages`, `currentPageIndex`, `modal`, `toast`. Inspect before assuming the UI lied.

## Symptom table

| Symptom | Likely cause | Where to look | Fix |
|---|---|---|---|
| **White page after build/prod start** | CSP too strict (nonce mismatch) or missing `wasm-unsafe-eval`/`worker-src blob:` | `src/proxy.ts` directives; DevTools console for CSP violation lines naming the directive | Restore directive(s); keep nonce+strict-dynamic intact; prod-smoke (`npm run build && npm run start`) |
| Works in dev, fails in prod | Dev-only CSP relaxations (`unsafe-eval`, `ws:`) hide the issue | `src/proxy.ts:23-31` (isDev gates) | Reproduce with production build; fix without widening prod CSP |
| **Page navigation `<` `>` seems dead** | Stale/torn dev server (past incident), or scroll-guard regression in continuous mode | `dev.log` freshness; `store.ts` nav handlers; Viewport IntersectionObserver suppress guard (scrollend-based, 1500 ms fallback) | Clean restart `rm -rf .next && npm run dev`; if regression, see invariants (nav fix) — do NOT revert to 700 ms suppress |
| **"Scanned documents are not supported" fires for a text PDF** | Detection misfire: <20 chars on sampled page + image ops, or stale cross-file verdict | `textEdit.ts isPageScanned/isDocumentScanned`; `PdfEditorApp.tsx scannedForRef` keying | Verify per-file keying intact; sample set is 5 leading pages, majority vote |
| Edit Text opens nothing on a scanned page | Expected: raster has no text layer | `ScannedNotice.tsx` copy; honest toast path | Run Protect → Advanced OCR → "Open in editor"; not a bug |
| **Export produces empty/garbled file** | Annotation burn skipped (type not handled in exporter), or font embed failure | `pdfExporter.ts` per-type burn; DevTools for `FONT_EMBED_FAILED`; `window.__pdfedit.debugVerifyExport()` | Add missing burn case; check `public/fonts/*.ttf` present (18 files) and HTTP 200 |
| Exported PDF differs from canvas text | Font fell back (Garamond → Standard-14 Times by design) or missing @font-face | `types.ts FONT_FAMILY_TTF/PDF` tables; `app.css` @font-face | Expected for Garamond; otherwise add missing TTF/table row |
| **Acrobat: "Cannot extract the embedded font 'X-<n>'. Some characters may not display or print correctly."** | pdf-lib writes /FontFile2 without the spec-required /Length1 and names subsets with a random "-<n>" suffix — Acrobat cannot extract the font program (pdf.js renders fine, so it's invisible in-app) | `pdfExporter.ts ensureFontFileLength1` (runs before every save: flush → stamp /Length1); `scripts/verify_font_export.ts` regression (qpdf-backed) | Fixed 2026-10-29 (v3.7.2): re-save the affected file once through the updated app to heal it. If a NEW export path is added, call the helper before save |
| **After Edit Text, saved page is an image (text not selectable) / looks different than expected** | By design (v3.7.3): pages touched by Edit Text are burned to an image on export so edits are WYSIWYG in every viewer and the original glyphs are gone. Resolution/quality configurable since v3.7.4 (Settings → Save & Export; default 200 DPI / JPEG 92%) | `pdfExporter.ts burnTextEditedPages` + `collectTextEditedPages`; `EditorPrefs.burnDpi/burnJpegQuality`; annotation `origin:'textedit'` tag from `useTextTools.commitTextEdit`; `e2e_burn_textedit.sh` | Expected for edited pages (rest of the document stays vector). If the burn should not apply, delete the Edit-Text annotations before saving. If a burned page renders blank, check `burn-textedit-failed` audit rows — the fail-open path kept the vector form instead |
| **OCR fails / hangs** | `/ocr/` assets missing or version-mismatched; worker leaked | Network tab: `/ocr/worker.min.js`, `/ocr/core/*`, `/ocr/lang/eng.traineddata.gz` all 200; `ocrRecognize.ts:52-54` paths; worker count | Restore assets; hard-reload to reset singleton worker; `terminateOcrWorker()` on teardown |
| OCR accuracy poor | Preprocessing skipped or skewed input | `ocrEngine.ts` chain (grayscale→stretch→Otsu→denoise→de-skew); `performPageOcr(canvas, idx, scale, …)` scale param (higher = better, slower) | Ensure `enhance=true` default path; raise renderWidth (1600 default) |
| **DOCX/EPUB output unreadable** | Zip assembly or WinAnsi sanitize regression | `office/pdfToEpub.ts` (mimetype must be first STORE entry), `office/winAnsi.ts sanitizeForWinAnsi` | Verify zip entry order/compression; run `e2e_task13_ocr_engines.sh` D1/E1 |
| DOCX→PDF missing SmartArt/charts | Known limitation, by design | `docs/IMPLEMENTATION_STATUS.md` §7; `office/docxToPdf.ts` | Not a bug; extend `docxToPdf.ts` if requirements change |
| **Type error at build** (`npm run build`) | Scaffold re-added without deps, or tsc drift | `tsconfig.json` excludes (`examples`, `scripts`, `tests`, `upload`, `mini-services` are OUT of tsc); offending file path in error | Fix types; if re-adding shadcn-style components install deps first (past bug) |
| eslint fails after edit | Next core-web-vitals rules | `eslint.config.mjs` (several rules deliberately off — don't re-enable casually) | `npm run lint`; fix code, not config |
| Undo does too much / too little | Batch not wrapped in single `commit()` or preview leaked into history | `store.ts:226 commit`; `cropMarginsPreview` pattern | Coalesce into one commit; previews stay history-free |
| Session lost on reload | Autosave/recovery not firing | `storage.ts` (IndexedDB `pdfedito`, store `workingState`), `store.ts` lazy imports (lines 274, 493) | Check IndexedDB in DevTools → Application; `clearSession()` only on explicit user action |
| **E2E suite fails on `window.__pdfedit is undefined`** | Debug hook not installed (only on `/` in same tab) or renamed | `debugHook.ts` install in `PdfEditorApp.tsx` | Restore hook names; never rename (see invariants §9) |
| E2E clicks land on wrong element | Click hit the page-bar strip or page scrolled between steps | test script coords (use `x=width*0.08, y=height*0.35`); known agent-browser eval gotcha: must use `(() => …)()` | Adjust script, not app (Task 9/12 gotchas) |
| Sandbox "spawn EAGAIN" / port 3000 stuck | Leaked debug browser processes | `ps` for stray agent-browser/chrome | Close sessions (`close`) after each suite; restart sandbox if D-state persists |
| `DATABASE_URL` error at build/start | Prisma vestige triggered | `prisma/`, `db/custom.db` — **unused by app code** | Ignore or remove vestige (tech-debt); app never imports prisma |

## Key error codes (`src/engine/errors.ts`)

`PDF_LOAD_FAILED`, `PAGE_RENDER_FAILED`, `EXPORT_FAILED`, `FONT_EMBED_FAILED`, `FORM_FIELD_FAILED`, `IMAGE_EMBED_FAILED`, `MERGE_FAILED`, `SPLIT_FAILED`, `OCR_FAILED`, `STORAGE_FAILED`, `INVALID_RANGE`, `UNKNOWN` — thrown as typed engine errors; message + code appear in console and toast. Grep the code string to find the throw site.

## Reproduce locally / roll back

- **Reproduce**: `npm run dev` → open a fixture (`public/test-doc.pdf` text doc, `public/degraded-scan.pdf` scan, `public/vitae.pdf` 11-page pure scan) via Welcome/Open; drive tools; inspect `window.__pdfedit`.
- **Roll back a change**: `git log --oneline` (3 commits exist; work is per-task) — `git stash` or checkout the file; there is no CI/deploy pipeline, so rollback = code checkout + restart dev server.
- **Prod check**: `npm run build && npm run start` (standalone, port per `package.json start` script).
