---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---
# Tech Debt — PdfEditor

Statuses updated 2026-12-04 (original cleanup run: worklog Task 17; refresh: Task 27; Task 28 batch; Task 29 security-audit batch; Task 30 outline-export + limits + store split; Task 31 god-component split + supply-chain guardrails). Resolved items kept for history; remaining items ordered by risk-to-future-work.

## Resolved (2026-12-04, Task 62)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 8 | **No CI** | **Workflow added** — `.github/workflows/ci.yml`: npm ci → system font sources → `restore-vendored-assets.sh` (219/219 sha256 fail-closed) → tsc → eslint → generated-worker drift checks (imageops + export) → `build:static` → `verify_csp_headers`. **CONFIRMED LIVE 2026-12-07 (Task 73): the workflow runs on the remote and is green** (12 runs, 12× success through `3e0a010`; further green on the curated-push releases); open-questions #13 resolved. Browser E2E stays local-only (agent-browser needs a display) | workflow file; worklog Tasks 62+73; CHANGELOG 3.20.1 |
| 15 (remaining measurement half) | **Image-heavy >100-page docs unbenchmarked** | **Measured** — `scripts/make_image_heavy_fixture.mjs` (deterministic PNG synthesis, no canvas) + probe section in `e2e_task62_export_worker.sh`: 24-page full-bleed-image doc (42 MB, 150 dpi) → open→first paint 171 ms, full export 354 ms (export worker), compress rasterize 1382 ms. The EXTREME end was measured honestly too: a 151 MB / 60×200 dpi pathological doc wedged the tab during export (structured-clone + main-thread debug-b64 blowup) — the export worker's zero-copy handoff (owned-copy transfer) came out of that finding; streaming export for ≥100 MB single docs DELIVERED in Task 65 (v3.17.0): one parse not two, copyPages batched (60→1 on the fixture), burn-path re-serialization eliminated; machine-checked via ExportPipelineStats + test_streaming_export.ts (105 MB fixture, RSS-sampled, baseline-compared against a temp worktree) + verify_stream_export.py pypdf arbiter — peak RSS stays source+output-dominated (pdf-lib streams are views; true byte-streaming output needs a pdf-lib writer replacement, documented limitation) | e2e_task62 D numbers; e2e_task65 numbers; worklog Tasks 62+65 |
| — | **Export pipeline ran fully on the main thread** (Task 58 workerized only the pixel math) | **Workerized (ADR-0010 discipline generalized)** — `pdfExporter.ts` split into a pure pdf-lib core; new `exportWorker.ts`/`exportOpsClient.ts`/`exportOps.ts` (worker-first + identical sync fallback) + `rasterize.ts` (main-thread pdf.js passes: rasterize, burn finisher); pdf-lib no longer statically reachable from eagerly-loaded chunks; the burn keeps its fail-open contract via the pendingBurn handoff | `scripts/test_export_worker.ts` 25/25; `e2e_task62_export_worker.sh` 14/14 |
| — | **Redundant tracked files re-accumulated (round 2)** | **Purged** — 82 stale tracked files (5 generated e2e artifacts in scripts/, `references/docs_extracted/` 44 frozen doc copies, 33 stale `download/` delivery files, untracked `.zscripts/dev.pid`), every deletion evidence-checked; load-bearing fixtures retained (public/vitae.pdf, scripts/fixtures/*.jpg) | purge commit 70a5a2b; worklog Task 62 |

## Resolved (2026-11-23, Task 58)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 15 (measurement half) | **Large-doc performance untested (>100 pages)** | **Measured** — `scripts/make-large-fixture.mjs` (150-page synthetic, regenerable + gitignored) + probe section in `e2e_task58_perf_workerization.sh`: open→first paint 219 ms, jump-to-page-141 122–173 ms, setAllPagesCrop 1 ms, undo 0–1 ms, full export 190–244 ms (dev server, text-only fixture). The REMAINING scaling risk is image-heavy docs (render+encode per page) and sequential per-page OCR — measured before optimizing, optimization still future work. | e2e F-section numbers; worklog Task 58 |
| — (ADR-006 promise) | **`ocr.worker.ts` never landed — OCR pixel enhance ran fully on the main thread** (the parked Task-55 draft depended on functions that never shipped) | **Landed properly (ADR-0010)** — `src/engine/imageOpsCore.ts` (ONE pure algorithm source) + generated `public/workers/imageops.worker.js` (drift-checked in verify.sh) + `imageOpsClient.ts` (transferables, permanent sync-fallback latch); OCR enhance + rasterize gray/Otsu/1-bit math now run off-thread with byte-identical fallback. The parked draft's drifted compiled copy is superseded, never shipped. | `scripts/test_imageops_worker.ts` 15/15 (worker byte-identical to sync core); `e2e_task58_perf_workerization.sh` 21/21 |
| 9 (recurrence) | **Transient artifacts re-accumulated as tracked files** (13 tool-results dumps, scratch/ dupes, upload/ extracted-tree dupes, one-off probe scripts, stale split parts, tracked `.ocrbuild`) | **Purged (~55 MB)** — every deletion evidence-checked (md5/diff/zero-reference) before `git rm`; regenerable classes now blocked in `.gitignore` (`/scratch/`, `scripts/annot_page1.txt`, `scripts/.ocrbuild/`, `public/ink-outline-check.pdf`, `/public/large-bench-*.pdf`); the stale phantom gate `e2e_task53_ocr_no_autodl.sh` moved to `references/parked-2026-11-19/` | `git status` deletion set; worklog Task 58 purge section |

## Resolved (2026-10-29, Task 31)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 4 (remainder, closed) | **God components `Toolbars.tsx` (800) + `PropertiesPanel.tsx` (621)** | **Fixed** — same extract-then-verify discipline as PageCanvas (Task 28) and store.ts (Task 30): Toolbars → 16-line re-export facade + 7 modules in `src/components/pdfedit/toolbar/` (shared Dropdown/ColorPicker + one file per tab; extracted JSX proven byte-identical by diff); PropertiesPanel → 168-line orchestrator + 13 store-free per-type sections in `src/components/pdfedit/properties/` (props-threaded, all store subscriptions + `propertiesOpen` gate + `??` fallbacks kept in the orchestrator). #4 is now fully closed. | tsc 0; eslint clean; annotate 21/21, cloud_bump 8/8, compress_toolbar 14/14, task13 17/17 green on the split tree |
| 19 | **Supply-chain / guardrail polish** (audit SEC-A3/A4): no integrity hash on vendored `public/pdfjs/*` + `public/ocr/*` assets; nothing blocked an ungated `installDebugHook()` import | **Fixed** — committed sha256 manifest `docs/asset-integrity.json` over all 219 vendored files (200 npm-sourced with `source` pointers into node_modules = lockfile authority, 19 vendor-only incl. fonts + eng traineddata); `scripts/check_vendored_assets.ts` in verify step 4 fails on hash drift, source drift, or unmanifested files in the vendored dirs (tamper probe: corrupted cmap → FAIL → restore → OK). eslint `no-restricted-imports` pins `debugHook` imports to `PdfEditorApp.tsx` (probed both ways) + verify step 3 asserts the NODE_ENV guard and zero import leaks. Regeneration documented: `bun scripts/gen_asset_manifest.ts`. | tamper probe output; eslint probe (2 errors → removed → full lint clean) |
| — | **storeCore leftovers observed during the Task 30 split**: write-only `dirtySinceAutosave` flag (R7 leftover; persist middleware owns autosave) + never-subscribed `listeners` Set notified from `set()` | **Removed** — flag + `markDirty`/`resetDirty` plumbing unwound from `storeCore.ts`/`store.ts`/`documentActions.ts`/`pageActions.ts`; `listeners` Set + its notify deleted (zustand is the single notification path). Behavior-exact: no reader existed. | grep zero references; tsc 0; session_restore 12/12 + annotate/ink suites green |

## Resolved (2026-10-28, Task 30)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 18 | **No uncompressed-size ceilings** (decompression bomb → tab OOM; self-DoS, audit SEC-B4) — page count (2000) and image bytes (25 MB) were capped but decompressed output was not | **Fixed** — `src/engine/limits.ts`: 512 MB ceiling; zip central-directory declared sizes checked pre-allocation (`assertZipTotal` + per-entry `assertDeclaredSize` in `convert.ts`/`office/docxToPdf.ts`); streaming `inflateWithCeiling()` (native DecompressionStream, mid-inflate abort) for redaction's async content streams; post-decode `assertActualSize` at the sync decode sites (redact CMap/form-XObjects, imageReplace); user-facing `DecompressionLimitError` | `scripts/test_decompression_limits.ts` 37/37 (lying-central-dir zip + 600 MB flate bomb + end-to-end redact bomb refusal); verify 5/16 |
| — | **Ink export drew the Chaikin centerline while the canvas drew the perfect-freehand outline** (documented WYSIWYG divergence since Task 28; user: "add the ink exporter to emit the smoothed outline too") | **Fixed** — `inkOutlinePoints()` shared contour; per-vertex `displayPointToUser` mapping + y pre-flip through `drawSvgPath`'s `scale(1,-1)` anchor (rotation-true); dashed/wavy/1-point keep the centerline fallback | `e2e_ink_tools.sh` G reworked (8/8: outline ops + CTM-aware MediaBox walk + md5 determinism); NEW `scripts/check_ink_outline.ts` 10/10 (centerline wrapped by outline, rot-0 + rot-90) — verify 5/15 |
| 4 (part 2) | **God module `store.ts`** (1389 lines: types + initialState + persist + normalize + rehydrate + core + 100-action facade in one file) | **Fixed** — split into `appState.ts` (231) + `normalize.ts` (111) + `storeCore.ts` (322) + `actions/{document,annotation,page}Actions.ts` (190/126/372) + a 305-line facade composing the groups over an injected ctx; public surface (`store`/hooks/types) unchanged; zero behavior change | tsc 0; eslint clean; full suite set green after the split (session-restore 12/12, annotate 21/21, ink 20/20, cloud-bump 8/8, compress 14/14, image-replace 13/13, flatten 8/8, ocr suites) |

## Resolved (2026-10-28, Task 29 security audit)

Full report with coverage evidence: `docs/SECURITY_AUDIT.md`.

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 17 | **SEC-B1 (High): source-PDF annotation actions survived export** — `copyPages` deep-copies `/A` (`/JavaScript`, `/Launch`, any-scheme `/URI`), `/AA` triggers and media/file-attachment annots; the `isSafeLinkUrl` gate only covered editor-created annotations | **Fixed** — `src/engine/exportSanitize.ts` `sanitizePageActiveContent()`: page/annot `/AA` deleted, `/A` kept only for `/URI` actions passing the allowlist (with `/Next` chains stripped), all other actions deleted, payload-carrying subtypes removed; wired into `exportModifiedPdf` + `mergePdfBytes` + `extractPagesBytes` (fail-closed), `sanitize-actions … defused:N` audit entries | tsc 0; full verify.sh PASS; export of a hostile-annot fixture strips actions |
| — | **SEC-B2 (Med): quadratic operand-buffer rescan** in the redaction executor + unbounded growth inside an open `[` array | **Fixed** — O(1) `arrayDepth` tracking; >60 000 tokens inside an open array throws fail-closed instead of OOM/hang | redaction suite green (behavior identical for legitimate streams) |
| — | **SEC-A1 (Low): `ocrLangCdnUrl` interpolated persisted `ocrLanguage` unvalidated** | **Fixed** — allowlisted against `OCR_LANGS`; unknown codes degrade to bundled `eng` | code review + audit report |
| — | **SEC-B3b (Low): superlinear `stripInlineMd`** on pathological single lines | **Fixed** — >8 192-char lines skip the pass | convert.ts guard |
| — | **SEC-A5/B5 (Low): restored sessions not enum/URL-validated** | **Fixed** — `normalizeAnnotations` coerces `fontFamily` (registry), `draw.style` (ink union), and re-validates `link.url` via `isSafeLinkUrl` at the trust boundary | session-restore suite green |
| — | **SEC-B6 (Info): EPUB `xml:lang` unescaped** | **Fixed** — `escapeXml(bookLanguage)` | pdfToEpub.ts |
| — | **Revision-cloud bump density was hard-coded auto** (follow-up to Task 28's cloud) | **Fixed** — `bumpDensity` knob (0.5–2.5, 1 = auto) end-to-end: geometry band scaling, PropertiesPanel slider, exporter parity, session-restore default | NEW `e2e_cloud_bump.sh` 8/8 (verify 5/14) |

## Resolved (2026-10-28, Task 28 batch)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 4 (part 1) | **God component `PageCanvas.tsx`** (1868→2070 lines after Task 23/28 features) | **Fixed** — split into a 347-line orchestrator + 20 focused modules under `src/components/pdfedit/canvas/` (per-family pointer hooks `useShapeTools/useInkTools/usePlaceTools/useTextTools/useManipulate/useCropTool`, per-type renderers `ShapeShapes/InkShapes/MarkupBars/TextAndSticky/CalloutView/StampView/EraserAndWhiteout/FormAndLink/AnnotationLayer`, `previews/handles/cropOverlays/shared`). Zero behavior change; PageCanvas public API unchanged; all 6 browser suites re-run green after the split | `bunx tsc` 0, eslint clean, annotate 21/21, ink 19/19, compress 14/14, flatten 8/8, image-replace 13/13, session-restore 12/12 |
| 11 | **DOCX→PDF skips SmartArt/charts/OMML** | **Fixed** — `office/docxChart.ts` (vector chart re-draw), `office/docxOmml.ts` (OMML linearized to readable text), `office/docxSmartArt.ts` (labeled node boxes) wired into `docxToPdf.ts`; unsupported constructs keep the old skip | `e2e_task13_ocr_engines.sh` §G (DOCX→PDF open-path); `scripts/test_docx_rich.ts` |
| — | **Garamond font: export silently used Times metrics** (open-questions #6) | **Fixed by removal** (user decision) — Garamond stripped from all font tables; persisted sessions migrate `garamond→times` in `normalizeAnnotations()`; `textEdit.familyFromName` still coerces imported /garamond/ embedded fonts to Times | full verify.sh PASS |
| — | **Toolbar duplication (user-reported)**: Organize tab repeated page-bar Rotate CCW/CW; Export tab repeated the global Save PDF button | **Fixed** — both duplicates removed; rotation lives on the page bar + thumbnails, saving on the app bar + Ctrl+S | `e2e_compress_toolbar.sh` A1–A4, B1–B3 |
| — | **HistoryManager clone cost**: JSON round-trip serialized 0.5–4 MB image dataUrls on every push/undo/redo | **Fixed** (adaptive clone, "28-c") — per-kind shape estimator picks `structuredClone` for string-dominated payloads (3–6× faster there), JSON path otherwise; 64 MB mass budget; benched in `scripts/bench_history.ts` (estimator accuracy +0.01…+12% vs true JSON length) | bench output; all suites green |

## Resolved (2026-10-28)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 10 | OCR limited to `eng` | **Fixed** (Task 22) — `src/engine/ocrLangs.ts` 28-language registry; `eng` pre-bundled 100% offline (default); every other language downloads traineddata once from jsDelivr (user-initiated, the only third-party `connect-src`) and persists in IndexedDB for offline reuse; poisoned-IDB probe + hung-boot watchdog fixed | `e2e_ocr_langs.sh` 15/15 |
| 16 | Restored old-schema annotations carried `undefined` additive fields → React uncontrolled→controlled input warning (PropertiesPanel callout color inputs) + unguarded exporter reads | **Fixed** (Task 27) — `store.ts` `normalizeAnnotations()` fills every per-type additive field with creation defaults during session restore; PropertiesPanel controlled inputs coalesce `??` fallbacks | full verify.sh PASS; `e2e_session_restore` suite |

## Resolved (2026-10-27)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 1 | `noImplicitAny: false` | **Fixed** — flipped to `true`; exactly 1 error surfaced (bracket-index on a `Map` in `pdfExporter.ts`) and was corrected to `.set()`. tsc 0 errors under full strictness. | `tsconfig.json:12`; `pdfExporter.ts` Map fix site (line drifted since — the fix is the invariant, not the number) |
| 2 | ~30 `@radix-ui/*` deps installed with ZERO imports | **Fixed** — all 27 removed from `package.json` (38 → 11 dependencies), lockfile re-synced, dev restarted, tsc/eslint/E2E re-verified. | `package.json` dependencies |
| 3 | Vestigial backend scaffolding | **Fixed** — deleted `src/app/api/` (hello-world route), `prisma/`, `db/`, `mini-services/`, `examples/`; `tsconfig.json` excludes updated. Re-introducing a backend now requires ADR-0001 revision. | repo tree; `docs/config-and-env.md` |
| 5 | `tests/` dir is not app tests | **Fixed** — renamed to `platform-tests/`; `tsconfig.json` exclude updated. | `platform-tests/` |
| 6 | Stale comment: CSP attributed to `src/middleware.ts` | **Fixed** — `next.config.ts:12` now names `src/proxy.ts` with a do-not-rename warning. | `next.config.ts` |
| 9 | Repo weight: transient test artifacts committed | **Fixed** — deleted `scripts/e2e-*.png`, `scripts/b64*.txt`, `scripts/audit_*.{pdf,html}`; `.gitignore` now blocks them + `tool-results/`. | `.gitignore`, `scripts/` |
| 14 | Debug hook unversioned, silent-breakage risk | **Mitigated** — `scripts/verify.sh` step 3 statically asserts every `window.__pdfedit` member + store methods + localStorage key (ADR-0007 guard). Full versioning still open. | `scripts/verify.sh` |

## Remaining (intentionally deferred — do not "fix" casually)

| # | Debt | Where | Why deferred / Notes |
|---|---|---|---|
| 7 | **Two pdf-lib forks both shipped** (`pdf-lib` + `@cantoo/pdf-lib`) | `pdfExporter.ts` vs `protect.ts:7` | ADR-0002 forbids consolidation until a byte-level parity audit proves @cantoo equivalence for every export op |
| 12 | **eslint heavily relaxed** (`no-explicit-any`, `exhaustive-deps` off) | `eslint.config.mjs:11-27` | Re-enabling `exhaustive-deps` is the valuable one but will churn canvas/event code — schedule with dedicated review |
| 13 | **`reactStrictMode: false`** | `next.config.ts:10` | Re-enabling double-invokes effects; canvas/worker lifecycles untested against it (open-questions #2) |
| 14 | Debug-hook full versioning (typed const, deprecation window) | `debugHook.ts` | Static guard added; full versioning only worth it if the hook surface grows |
| 15 | **Large-doc scaling: sequential per-page OCR; ≥100 MB single-doc export cliff** | `ocrLayer.ts`, Viewport, exportOps | Image-heavy baseline MEASURED 2026-12-04 (Task 62 — see Resolved): 24p×150dpi full-bleed images → open 171 ms / export 354 ms / rasterize 1382 ms. Remaining: the sequential OCR loop, and the measured ≥100 MB export wedge (streaming/chunked export is the future fix). |
| — | **`eslint-config-next` 16.4.3 lags `next` 16.5.0**; `bun.lock` workspace-name mismatch (`nextjs_tailwind_shadcn_ts` vs `pdfeditor`) | `package.json:29-39`; `bun.lock:5` | Cosmetic/lint-only lag — reconciled at the runtime level in v3.19.3 (`bun install` aligned next 16.5.0); rename would churn the lockfile for zero behavior |
