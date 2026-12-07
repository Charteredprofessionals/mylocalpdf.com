---
last-verified: 2026-12-07
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---

# Troubleshooting — PdfEditor

Diagnostic matrix first, then reproduction/rollback procedures. `[FACT]` unless tagged. There are no server logs — the diagnostics surfaces are: the in-memory audit ring (Settings → Bug & Crash Capture; `src/engine/audit.ts:1-6`, 250 entries, "Local-only, never transmitted"), `ErrorBoundary` → `logCrash('render-boundary:…')` ("Audit + console: troubleshooting.md points here first", `src/components/pdfedit/ErrorBoundary.tsx:27-31`), browser console, and `dev.log` in dev (`package.json` dev script pipes to it).

## 1. Diagnostic matrix

| Symptom / Error signature | Likely cause | Where to look first | Fix / mitigation |
|---|---|---|---|
| White screen in production; app fine in dev | CSP regression (prod uses nonce + strict-dynamic + frame-ancestors; dev ships nonce-free `'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'` — `src/proxy.ts:78-91`) | Console for CSP violation report; `src/proxy.ts`; static build: `out/_headers` | Every new inline script needs a hash — `node scripts/verify_csp_headers.mjs` cross-checks both directions (`verify_csp_headers.mjs:71-83`); regenerate `_headers` via `npm run build:static`. WASM needs `'wasm-unsafe-eval'`, workers `blob:` — never tighten those |
| Preview only: page renders, CSS + route links work, every click/keyboard handler dead ("mouse click does not work") | Preview gateway mispairs the per-request nonce CSP (cached HTML vs fresh header, or attributes stripped) → ALL scripts blocked, SSR HTML left dead (Task 69, ADR-0004 amendment) | Dev CSP is now nonce-free (`src/proxy.ts:78-91`) — if still seen, hard-refresh the preview (stale tab), then check the response header for a nonce in `script-src` (would mean a regression re-introduced pairing) | Do not re-add a nonce to the dev branch; production keeps strict nonce CSP and static export ships hashes |
| `CSP VERIFY FAIL` / missing `sha256-` hash for an inline script | HTML regenerated after `_headers` was built (build order drift) | `out/_headers` vs `out/*.html` inline `<script>` set | Re-run `npm run build:static` (headers are generated AFTER the export, `build-cloudflare.sh:45`) |
| `verify.sh` step 4 FAIL: "export-worker DRIFT" / imageops drift | TS source changed without regenerating the committed artifact | `gen_export_worker.ts:25-33` message tells the command | `bun scripts/gen_export_worker.ts` (and/or `gen_imageops_worker.ts`); never hand-edit `public/workers/*.js` |
| Export silently slow; audit shows `export-worker-failed` | Worker spawn failed OR a previous op timed out — permanent session latch ("every current and future caller takes the synchronous fallback", `exportOpsClient.ts:148-161`) | `drainLogsSince` rows; console | Expected degradation, not corruption — sync pipeline is identical (`exportOps.ts:4-8`); reload the tab to restore the worker |
| Export throws `ExportWorkerTimeoutError` | Op exceeded its per-op timeout (30–180 s, `exportOps.ts:166-329`) on a huge doc | `ExportPipelineStats` audit row (`exportOps.ts` stats); doc size | Retry or use a smaller doc; latch means sync fallback already ran |
| Saved PDF opens blank in Acrobat, fine in-app | FontFile2 missing `/Length1` (invisible in pdf.js) — or text-edit burn skipped | `scripts/verify_font_export.ts` (qpdf-backed, the ONLY local catcher) | `ensureFontFileLength1(doc)` must run before EVERY save (`invariants-and-gotchas` Task 36); check export order |
| Redacted text still extractable from output | Redaction failed closed (export would have thrown) — OR the file predates v3.19.0 fixes; OR raster pixels under boxes (S-05, honest limitation) | `redactStats` audit rows; `debugRedactVerify`; `docs/audits/bughunt-2026-12-05-v3.16.0.md` P0 R-01/R-02 | Verify with `e2e_redaction.sh`; rasterized-page pixels under redact boxes are a documented limitation |
| DOCX/EPUB/OCR/text export contains redacted content | Export surface bypassed `getExportedStateBytes` (must never happen post-v3.19.0) | grep new export path for the gate (`exportActions.ts:324-357`) | Route through the gate; gate is fail-closed — "NEVER fall back to raw bytes" |
| `DECOMPRESSION_LIMIT_EXCEEDED` | File inflates past 512 MB ceiling (bomb or genuinely huge object) — "a bomb is a bomb", never retried (`limits.ts:97-98`) | Which pass threw: `inflateWithCeiling` (streams), `assertZipTotal` (zip), `assertActualSize` (post-decode) | Expected refusal (SEC-B4); no override by design |
| "Session autosave failed (storage full or file too large)" toast | IndexedDB quota exceeded (fileBytes + attachments can be large) | `storeCore.ts:90-109` (one-time latch, `persist-failed` audit row) | Free space or clear session (Settings); recovery may be unavailable — message is honest |
| Session did not restore / restore lost edits | Persist middleware failure earlier; OR legacy session normalize+clamp (M-06) dropped invalid data; OR password-gated session | `documentActions.ts:169-229` restore path; audit `restoreSession` crash row | Password-protected sessions are KEPT with a toast (`:216-224`); hard failures clear + toast honestly (`:225-228`) |
| OCR hangs or language pack fetch fails | jsDelivr outage (non-bundled langs); boot watchdog reaps at 120–300 s (`ocrRecognize.ts:242`); per-caller 60 s deadline (`:253-266`) | Audit rows `ocr-prefetch …`; network tab (worker fetches are invisible to page resource timing — `invariants-and-gotchas` Task 58) | Retry; bundled `eng` is offline-safe (same-origin). Warm-up NEVER downloads implicitly (`ocrPrefetch.ts:11-24`) |
| OCR output empty for non-Latin text | Pre-v3.19.0 build (DejaVuSans embed fix) — or missing lang pack | CHANGELOG v3.19.0 (C-03 fix); `ocrLayer.ts:122` font fetch | Update build; verify `performPageOcr` returns words |
| DOCX→PDF crash on charts / CR-LF | Pre-v3.19.0 build (C-01/C-02 WinAnsi guards) | `office/docxChart.ts`, `office/winAnsi.ts` | Update build |
| Scanned pages show stale pixels after rapid zoom/flip | Pre-v3.19.0 build (M-01 stale-token fix) — or a NEW doc-swap path missing `clearRenderCache()` | `pdfRenderer.ts:130-137` cache keying; change-impact raster-cache row | Add `clearRenderCache()` to any new pdfDoc-swap path |
| Pages render but edits lost after reload | Autosave persist failure (quota) — see storage toast above | audit `persist-failed` | — |
| Undo does too much/too little | Action bypassed `commit()` or batched wrongly | `storeCore.ts:300-315`; change-impact commit row | One commit = one undo step; preview state must not commit |
| `spawn EAGAIN` / sandbox process table exhausted | Leaked agent-browser sessions from E2E runs | `docs/testing.md` §E2E organization | Always `close` sessions; wedged daemon also makes ink suite flaky (green solo) |
| E2E suite FAIL=3 on `e2e_flex_sidebar_convert.sh` | Pre-existing byte-identical baseline (PASS=39/FAIL=3) | `docs/testing.md` regression-battery note | Not a regression — compare failing check names against baseline; heavy back-to-back runs can transiently add ~3 more |
| Byte-equality assertion flakes on DOCX/EPUB harness | Timestamped outputs (`docProps/core.xml`, `dcterms:modified`) | `invariants-and-gotchas` Task 65 note | Assert structure (zip entry sets, `word/document.xml`), not bytes |
| `verify.sh` FAIL with phantom type errors in `scratch/`-like paths | Baseline worktree created INSIDE the repo tree (feeds scripts/ into tsc glob) | `e2e_task65_stream_office.sh:50-63` | Worktrees MUST live outside the tree (`/tmp/task65-baseline`) |
| Exported file grep for `/CropBox` finds nothing but crop works | Object streams — byte-searching exports is invalid | `invariants-and-gotchas` Task 9 gotcha | Verify via pdf.js round-trip (`debugVerifyExport`), never grep |
| Deploy fails: "ERROR: set CLOUDFLARE_API_TOKEN" | Token env missing | `deploy_cloudflare.sh:20-24` | Export token (Account → Cloudflare Pages → Edit scope); token never stored in repo |
| `wrangler pages deploy` 401/403 | Wrong account id or token scope | `deploy_cloudflare.sh:17-18` (account pre-wired `507f7708…`) | Fix token scope; do not commit tokens |
| Preview gateway shows blank app in dev | `allowedDevOrigins` mismatch (chunks 403) | `next.config.ts:32` (`**.space-z.ai`) | Keep the wildcard; this was the fixed "preview not working" bug (2026-10-27) |
| Automated crawl reports every welcome-screen control dead (hover/focus styles + route links still work) | Crawler runs with JS disabled, or bails mid-load during a dev-server cold-start compile (Turbopack compiles chunks on demand); additionally the document-bound Quick Tools + Open intentionally open a NATIVE file picker, which crawlers cannot see (`WelcomeScreen.tsx:99-116` hero, `:132-191` cards — only Merge PDFs/Image→PDF/Supported formats/Settings/Create Blank are crawler-visible) | Re-test on a WARM dev server with a JS-enabled browser; `agent-browser` click-through | All five in-page actions verified opening (Task 68, 2026-12-06); warm routes before handing the preview to QA |
| Settings gear click does nothing in dev (fine in production) | Next.js DevTools badge (default `'bottom-left'`) parks its `nextjs-portal` overlay exactly over the 44×44 gear at the rail's bottom edge — the click lands on the portal, not the button | `devIndicators` in `next.config.ts:33-42`; `document.elementFromPoint` at the gear center returns `NEXTJS-PORTAL` | Fixed 2026-12-06 (Task 68): badge moved `bottom-right` — do not revert while preview QA exercises the gear; production builds ship no badge at all |
| Protected PDF garbles names/titles in readers | Fork encrypts stream contents only — `encryptDocumentStrings` removed | `protect.ts` (Task 57 invariant, change-impact protect row) | Restore string encryption; verify with `scripts/audit-verify-encrypted-export.mjs` |
| Attachments missing from exported file | Export took burn path pre-v3.19.0 (X-02) — or attachmentsOpenOnLaunch not passed | `exportOps.ts:57-145` finisher; change-impact pdfExporter row | Update build; Protect modal must pass `attachments`/`attachmentsOpenOnLaunch` |
| Box annotations double-rotate on rotated pages | Pre-v3.19.0 build (X-03) | `pdfExporter.ts` five rectangle draws | Update build |
| Flattened export still shows interactive widgets / markup not baked | Flatten pass skipped (toggle off) — or pass reordered vs burn/GC — or link-interactive contract broken | `flatten.ts flattenSourceAnnotations` order in `pdfExporter.ts`; `flattenAnnotations` default (`appState.ts:244`); change-impact flatten row | `bash scripts/e2e_flatten_save.sh` (8 checks: baked annots + links stay interactive) |
| Thumbnails blank/stale after reorder or document swap | Render queue stalled OR backing pdfDoc swapped without cache clear | `ThumbnailSidebar` thumbQueue (serialized idle-gapped queue — ONE render at a time; change-impact ThumbnailSidebar row); `pdfRenderer.ts:130-137` cache key + `clearRenderCache()` | Do NOT fan renders per-card; every pdfDoc-swap path must call `clearRenderCache()`; verify with `e2e_task58_perf_workerization.sh` D-section + `e2e_flex_sidebar_convert.sh` |
| Protected PDF opens WITHOUT password prompt | `/Encrypt` dict missing or encryptDocumentStrings gap left stream-only inconsistency | `protect.ts:29-88` (`isPdfEncrypted:80`); `scripts/audit-verify-encrypted-export.mjs` byte-level check | Re-run protect flow; verify with `verify_task57_closeout.ts` (AES round-trip incl. plaintext-leak guard) |

## 2. How to read the diagnostics

1. **Audit ring** (`window.__pdfedit.audit()` in dev, or Settings → Bug & Crash Capture): entries are `{action, scope, message, at}` from `logAction` (`audit.ts:23`); crashes appear as `crash` actions via `logCrash` (`:35`). Export ops append `export-pipeline`, `export-worker-failed`, `persist-failed`, `sanitize-catalog`, `textedit-excise` rows — grep names, not prose.
2. **Console**: React errors surface via per-area `ErrorBoundary` (local area degrades with "Try again"; app-level boundary offers reload only, `ErrorBoundary.tsx:38-93`).
3. **E2E repro**: suites are the repro harness — pick the nearest `scripts/e2e_*.sh` from `docs/testing.md` and run it against the dev server.
4. **Worker ops**: `exportOpsClient` timeouts and latch state are module-local; the honest `export-worker-failed` audit row is the only durable trace.

## 3. Local reproduction recipes

| Failure class | Recipe |
|---|---|
| Any export bug | Open `public/test-doc.pdf` → apply the edit → Ctrl+S → `debugVerifyExport` round-trip; add `debugExportFull` base64 → pypdf (python3) for byte-level truth (pattern used by `e2e_task50/56/57/63/65`) |
| Redaction | `bash scripts/e2e_redaction.sh` (10 checks; pypdf helper at `e2e_redaction.sh:9,104`) |
| Streaming/perf | `bun scripts/make_stream_fixture.mjs 60` → `bun scripts/test_streaming_export.ts --fixture scratch/stream-fixture.pdf --label new` → `python3 scripts/verify_stream_export.py` |
| Session/restore | `bash scripts/e2e_session_restore.sh` (12 checks; persist + recovery banner) |
| OCR langs | `bash scripts/e2e_ocr_langs.sh` (bundled eng + download/cache lifecycle) |
| Worker under real CSP | `bash scripts/e2e_task62_export_worker.sh` / `e2e_task58_perf_workerization.sh` (spawn proof) |

## 4. Safe rollback

- **App code**: no deploy pipeline runs automatically — rollback = `git checkout` of the previous commit and re-run `npm run build:static` + the battery. Verify gates first (`npx tsc --noEmit`, `verify.sh --quick`).
- **Deployed site**: redeploy the previous build — `scripts/deploy_cloudflare.sh` deploys `out/` as-is; keep the known-good `out/` (or rebuild from the good commit) and re-run the script; Cloudflare Pages also keeps per-deployment snapshots in its dashboard (instant rollback UI).
- **Docs**: docs are committed alongside code; a bad doc edit rolls back with the same commit revert. Keep `Last Verified` headers accurate when re-applying.
- **Vendored assets**: never hand-fix — `bash scripts/restore-vendored-assets.sh` rebuilds all 219 files against `docs/asset-integrity.json`, then `check_vendored_assets.ts` re-verifies.
