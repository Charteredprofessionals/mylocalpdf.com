---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---
# Testing — PdfEditor

FACT unless tagged. There is no unit-test runner; verification = tsc + eslint + shell-driven E2E against the real UI.

## Gates (run in this order before declaring any change done)

```bash
npx tsc --noEmit          # 0 errors required (build enforces too: next.config.ts)
npm run lint              # must be clean
bash scripts/e2e_*.sh     # relevant suite(s) below
```

## E2E organization

- **Driver**: `agent-browser` CLI (headless Chromium). Sessions MUST be `close`d after each suite — leaked browsers crashed the sandbox before (invariants §10).
- **Locator strategy**: prefers semantic helpers on `window.__pdfedit` (`store.setTool()`, `store.select()`), falls back to CSS/text selectors. Gotchas: eval needs explicit `(() => …)()`; click coords must avoid the top page-bar strip (use `x = width*0.08, y = height*0.35`); after `setTool` allow a settle delay.
- **Assertions**: DOM state + `window.__pdfedit.store` fields + exported-byte round-trips via `debugVerifyExport`/`debugPageText`. Every suite ends with **zero page/console errors** and a PASS/FAIL tally.

## Suites → guarded areas

| Suite | Checks | Guards |
|---|---|---|
| `scripts/e2e_task56_attachments.sh` | 37 | Task 56 document-level attachments: paperclip → drawer dialog contract (role/label/initial focus), empty state, add via file input (badge count, exact row size), live search filter, inline rename + description commit, two-step delete confirm, open-on-launch toggle, `debugExportFull` → pypdf round-trip (flat /EmbeddedFiles tree, raw `/application#2Fpdf` /Subtype, /UF BOM, no /CheckSum, /PageMode /UseAttachments, exact payload bytes), att-fixture hydration (/Desc, origin=source) + delete-survives-export, sig-fixture digital-signature blocking gate (cancel=no-op, continue=apply, ack, second op skips), focus trap + Esc + restore to paperclip, zero page errors. Companion bun harness `scripts/verify_attachments.ts` (49 checks) + fixtures via `scripts/make_attachments_fixtures.ts` |
| `scripts/e2e_task57_workflow_closeout.sh` | 17 | Task 57 Unified Workflow close-out: Recent Operations panel (newest-first rows, 'Only document changes' filter hides output-only rows, shows them when off), filename pattern (default `{name}-edited` preserved, custom pattern changes the REAL Ctrl+S download name via a createElement/createObjectURL spy, live preview, Reset restores), REAL Protect flow on att-fixture → downloaded encrypted copy → pypdf `enc=True` + BOTH hydrated attachment names + payload sizes survive (product-level proof of the @cantoo plaintext-string fix), protect modal copy mentions attachments, `encrypt` audit row carries the string count, zero page errors. Companion bun harness `scripts/verify_task57_closeout.ts` (30 checks: filename codec + trust-boundary validator; AES string round-trip via qpdf incl. plaintext-leak guard; pypdf arbiter) |
| `scripts/e2e_task58_perf_workerization.sh` | 21 | Task 58 workerization + OCR auto-fetch: in-page imageops worker ops under the REAL CSP (gray/bwpack/preprocess vs in-page reimplementation), scanned-open engine warm-up (`ocr-prefetch … engine warmed` audit row, worker.min.js same-origin, zero jsdelivr, `fra` stays not-downloaded, warm re-boot succeeds), text PDF in a FRESH profile fetches zero `/ocr/*` (session-restore gotcha — see invariants), thumbnail queue first-render + full drain, bw rasterize round-trip, 150-page latency probes (open/jump/crop/undo/export numbers recorded), zero page errors. Companion harnesses: `bun scripts/test_imageops_worker.ts` (15 checks — worker artifact byte-identical to the sync core) + `scripts/test_ocr_preprocess.mjs` (10 checks, pixel core; compile recipe in-file) + `scripts/make-large-fixture.mjs` (150-page probe fixture, regenerable) |
| `scripts/e2e_task50_crop_scope.sh` | 19 | Edit-workflow drag-crop confirm bar (This page / All pages / Cancel): single-page crop isolated to page 2 (exact dragged-rect match + audit row), /CropBox verified per page via pypdf round-trip (page 2 only; pages 1+3 full mediabox), single-undo revert, All-pages regression on 3 pages (same rect everywhere + crop-all audit), Escape cancel, clean console/dev.log |
| `scripts/check_viewport_mapping.ts` | 20 | Task 59 (Bug-Hunt A3 proof): compares the real `src/engine/geometry.ts` display→user mapping against pdf.js `getViewport().convertToPdfPoint` ground truth — 4 rotations × origin cases (origin-0, CropBox y-offset, offset x+y) for points AND rects. Run: `bun scripts/check_viewport_mapping.ts`. Guards the rot-180 y-formula correction and the view-origin translation against regression |
| `scripts/audit_contrast.py` | 35 | Task 64 WCAG 1.4.3 gate: computes contrast ratios for every design-token/surface pair the UI renders (5 themes × page bg/panel/panel-2/elevated, worst-surface + skip-link pairs) and asserts the values shipped in `src/styles/design-tokens.css` — **the script's value table and the CSS must be edited together**. Run: `python3 scripts/audit_contrast.py` (exit PASS requires 0 pairs below 4.5:1; also carries a solver mode for picking replacement tokens) |
| `scripts/test_office_worker.ts` | 22 | Task 65: the generated export worker executes the four office ops ('lines'/'docxpdf'/'docxpack'/'epubpack') in a real worker scope with structural parity vs the direct cores — PDF dims/page counts, `word/document.xml` byte equality + table/page-break reconstruction, zip entry-set parity, EPUB mimetype-first/STORE + opf item/spine counts. Byte-equality deliberately NOT asserted for docx/EPUB (both stamp timestamps — see invariants). Run: `bun scripts/test_office_worker.ts` |
| `scripts/test_streaming_export.ts` | 6 | Task 65 streaming gate: ≥100 MB fixture (`bun scripts/make_stream_fixture.mjs 60` → 105 MB, distinct per-page PNGs), samples RSS, asserts the Task 65 contract on the new tree — `ExportPipelineStats`: `sourceParses===1` (double-parse elimination), `copyBatches<pages` (batched copyPages), `copiedPages===pages`. `--baseline <worktree>` runs the PRE-change core for comparison — **the worktree MUST live outside the repo tree** (`git worktree add /tmp/task65-baseline …`; inside the tree it feeds baseline scripts/ into the tsc glob and verify.sh fails) |
| `scripts/verify_stream_export.py` | 9 | Task 65 pypdf arbiter over baseline+new outputs of the same fixture: parse, page count, per-page MediaBox parity old-vs-new, zero annotations; form-fields assertion tolerates the empty AcroForm the export core's unconditional `getForm()` creates (pypdf returns `{}`, not `None`). Run: `python3 scripts/verify_stream_export.py` |
| `scripts/e2e_task65_stream_office.sh` | 22 | Task 65 browser e2e: PDF→DOCX + PDF→EPUB through the worker-first wrappers with RESOURCE-TIMING SPAWN PROOF (export.worker.js fetched during the op), all four ops probed in-page under the REAL CSP, export parity (debugExport/Full/VerifyExport), 24-page image-heavy open+export probe, zero page errors. Steps 0 = baseline worktree run + pypdf arbiter. **NOTE (2026-12-05, RESTORED):** the baseline ref (lost in the earlier workspace realignment) has been recreated at the pre-Task-65 commit — v3.16.0 `0ff996e`, `src/engine/pdfExporter.ts` verified free of the batched-copyPages markers — and the suite runs end-to-end again: step 0 comparison + pypdf arbiter green (peak RSS 376.2→336.1 MB on the 105 MB/60-page fixture, `sourceParses` 1, `copyBatches` 1), full suite **PASS=22/FAIL=0** |
| `scripts/e2e_task66_quicktools.sh` | 14 | Task 66 browser e2e: welcome grid = exactly 12 unique-labeled cards; NO-REPEATS (no card repeats a hero action — Open / Create Blank / Image → PDF stay hero-only); headless path (Merge card → quickmerge dialog); the FULL real card flow for Organize Pages (click → shared picker input fired → DataTransfer synthetic pick → editor loads with the "Organize pages" modal — proves the `pickFor` local-state wiring end-to-end); all six new tools (reorganizer/textextract/headerfooter/bates/signature/preflight) open document-bound via `openFileThen`; zero page errors. Run: `bash scripts/e2e_task66_quicktools.sh` (uses `public/task66-fixture.pdf`, auto-generated) |
| `scripts/e2e_task13_ocr_engines.sh` | 17 | Nav buttons+keyboard (A1–A5), font dropdown groups+live switch (B1–B3), OCR modal+engine on 12-page scan: 756 words @95% conf, searchable layer (C1–C3), DOCX zip (D1), EPUB payload (E1), preflight (F1), DOCX→PDF render (G1), no errors (H1) |
| `scripts/e2e_task12_scanned.sh` | 20 | Scanned notice (exact copy, learn-more, dismissal persistence across reload), locate outlines, dual-mode text tool, too-small guard, empty-click box + undo, honest toasts |
| `scripts/e2e_crop_margins.sh` | 18 | Margins panel, live preview rect, odd/even scoping, single-step undo, /CropBox verified via pdf.js round-trip, degenerate guard, Escape close |
| `scripts/e2e_live_ink.sh` | — | Pen/highlighter progressive ink, commit, tail capture |
| `scripts/e2e_flex_sidebar_convert.sh` | — | Sidebar flex-hide, convert menu |
| others (one-off) | — | earlier task suites retained as regression bank (see worklog per task) |

`scripts/audit-verify-encrypted-export.mjs` — byte-level verification of encrypted exports (protect flow). `platform-tests/*.sh` are platform runtime-build scripts, NOT app tests (renamed from `tests/` 2026-10-27). One-shot gate: `bash scripts/verify.sh [--quick]`.

**Regression battery**: `bash scripts/run_regression_battery.sh` — 19 suites, `timeout 420` each (`run_regression_battery.sh:6-33`). Status at v3.19.0 (2026-12-05): **19/19 OK**, incl. task65 streaming/office **22/22** (step-0 baseline ref recreated at v3.16.0 `0ff996e`). Known non-regression baselines: `e2e_flex_sidebar_convert.sh` (not in the battery) PASS=39/FAIL=3 byte-identical; ink suite flaky-on-wedged-daemon (green solo); back-to-back heavy suites can transiently add ~3 failures — re-run solo before treating as regression.

**Audit ledger**: `docs/audits/bughunt-2026-12-05-v3.16.0.md` — the Task 67 five-layer bug-hunt findings (P0–P3, file:line, fix batches). Consult it before touching `redact.ts`, the export gate (`exportActions.ts` exported-state flows), `reachabilityGc.ts` call sites, or the deduplicated toolbar surfaces — each finding documents why the current shape exists.

## Coverage gaps (what is NOT guarded — INFERRED from suite list)

- No automated coverage: protect/password flow (manual only + audit script), merge/split modals, signature modal, form fields, links, image stamping, themes, recents/autosave recovery, prod-mode (CSP) smoke, i18n, mobile viewports.
- Accessibility: token contrast is machine-gated (audit_contrast.py) and the structural ARIA/keyboard surface is exercised incidentally by suites, but a full screen-reader walkthrough (NVDA/VoiceOver over the canvas editing flow) remains manual-only.
- Large-doc: text-only 150-page baseline MEASURED (Task 58, e2e F-section); image-dense scaling MEASURED (Task 62: 24-page full-bleed 42 MB fixture); ≥100 MB single-doc export MEASURED + contract-gated (Task 65: 105 MB fixture, streaming harness + pypdf arbiter — peak RSS is dominated by the irreducible source+output buffers; true byte-streaming output would need replacing pdf-lib's writer, documented limitation). The sequential per-page OCR loop remains unbenchmarked at scale (tech-debt #15 remainder).
- OCR asserted with `eng` only; other languages untested beyond the e2e_ocr_langs download/cache lifecycle.

## How to verify a change safely

1. Map the change to change-impact.md rows → run the listed suites (minimum: the suite guarding that area + `e2e_task13_ocr_engines.sh` as the widest smoke).
2. Touching export/coordinates? Add a `debugVerifyExport` round-trip assertion to your manual check before trusting visuals.
3. Touching `src/proxy.ts`/CSP? Dev suites CANNOT catch it — run `npm run build && npm run start` and load `/` once.
4. Touching store/history? Verify undo granularity manually (one action = one undo step).
5. New fixture files go in `public/` (committed) so suites stay reproducible.
6. After green: update affected docs (change-impact rows, invariants, CHANGELOG) + `worklog.md` entry with suite name and pass counts (existing convention).
