---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# Background Jobs & Integrations — PdfEditor

`[FACT]` There are no server-side queues, cron jobs, or webhooks (no backend — ADR-0001). This doc maps the app's asynchronous "jobs" (Web Workers + timers) and its only external integrations.

## 1. Asynchronous jobs (in-tab)

| Job / Type | Trigger / Schedule | Owner module | Serialization / Idempotency | Timeout / Retry | Failure mode |
|---|---|---|---|---|---|
| Export worker ops (`export\|merge\|extract\|images\|blank\|lines\|docxpdf\|docxpack\|epubpack`) | user save / merge / split / convert actions | `exportOpsClient.ts` (client) + `exportWorker.ts` (source) | serialized chain — "each runs only after the previous one settles" (`exportOpsClient.ts:176-193`); one shared worker | per-op timeouts 30–180 s (`exportOps.ts:166-329`); NO retry | fatal/timeout ⇒ worker permanently disabled for session + honest `export-worker-failed` audit row; IDENTICAL sync fallback runs (`exportOps.ts:170-181`) |
| Image ops worker (`preprocess\|gray\|bwpack`) | OCR preprocessing, compress grayscale/bw | `imageOpsClient.ts` + `imageOpsWorker.ts` | one worker, per-op timeouts 30/20/20 s (`:129-147`); error frames REJECT (C4 fix `:71-77`) | timeout ⇒ reject; latch disables for session (`:50-53,80-95`) | sync (main-thread) equivalent in `imageOpsCore.ts` |
| OCR recognize (singleton) | user-triggered OCR / searchable export | `ocrRecognize.ts` (`getOcrWorker` `:167`) | single Tesseract worker; terminate deferral while busy (C3 `:285-299`) | boot watchdog 120–300 s scaled by lang size (`:242`); per-caller 60 s deadline race (`:253-266`) | watchdog reaps + cleanup; cached promise never unhandled (`:213-218`) |
| OCR idle warm-up | document open (idle callback) | `ocrPrefetch.ts` (`scheduleOcrPrefetch` `:77`) | warmed-set tracking; `noteOcrWorkerTerminated` re-syncs (`:41-48`) | n/a | silent — audit row only (`:115-119`); NEVER fetches a not-downloaded language (`:11-24`) |
| Session autosave persist | every store `set()`, 350 ms trailing debounce + `pagehide`/`visibilitychange` flush | `storeCore.ts:85,126-156` | trailing-edge collapse; structured clone into IDB | n/a | one-time honest toast on failure (M-05 latch `:90-109`) |
| Autosave store call | 1.5 s debounce effect while doc loaded | `PdfEditorApp.tsx:287-292` | collapses pending persist write | n/a | none — "just collapses any pending write" (`documentActions.ts:232-236`) |
| Page raster renders | viewport scroll/zoom | `pdfRenderer.ts` render loop | doc-epoch + stale-token guard; cancel on flip (M-01 fix) | n/a | stale render can never paint over newer one |

`[FACT]` Explicitly NOT a background job: DSC signing (`src/engine/sign/` + `DscModal.tsx`) runs synchronously on the main thread inside its modal — no worker, no queue, no timeouts — because the private key material must never cross a `postMessage` boundary. Adding workerization there would be a security regression, not an optimization.

## 2. Integrations

| Integration | Direction | Trigger | Owner | Failure mode / Rate limits |
|---|---|---|---|---|
| jsDelivr CDN (`cdn.jsdelivr.net`) | inbound fetch | ONE-TIME user opt-in download of a non-bundled OCR language (~10-15 MB), then cached in IDB `pdfedit-ocr-langs` forever (offline after) | `ocrLangs.ts:44-47`, `ocrRecognize.ts:104-106` | failed load re-thrown via errorHandler workaround (`:201-208`); watchdog + 60 s deadline prevent hang; no rate limits known `[UNKNOWN]` |
| AdSense (`pagead2.googlesyndication.com`) | inbound script/frame/img | build-time env `NEXT_PUBLIC_ADSENSE_CLIENT` + `NEXT_PUBLIC_ADSENSE_SLOT` both set; Welcome surface only | `AdsBanner.tsx:29-30,80-106`; ADR-0009 | env unset ⇒ component renders null, zero network ("no network request, script or DOM node", `:106`); offline ⇒ collapse; `public/ads.txt` ships empty by design (`ads.txt:3-4`) |
| Cloudflare Pages | deploy-time only | manual `scripts/deploy_cloudflare.sh` with `CLOUDFLARE_API_TOKEN` | deploy script (`:17-45`) | missing token ⇒ hard error; CSP self-check gates deploy; CI runs on the remote but does NOT deploy (open-questions #13 resolved) |
| Same-origin static assets | inbound fetch | runtime (pdf.js worker/cmaps/fonts; OCR worker/cores/eng; metric-clone TTFs) | `pdfRenderer.ts:19,52-54`; `ocrRecognize.ts:96-98`; `pdfExporter.ts:72` | integrity: sha256 manifest of 219 files (`docs/asset-integrity.json`; `check_vendored_assets.ts:4-9`); CDN fallbacks FORBIDDEN (CSP has no external hosts — ADR-0003) |

## 3. Explicitly absent (do not invent)

`[FACT]` No cron, no queues, no outgoing webhooks, no email, no push notifications, no telemetry/analytics ("We run no analytics, telemetry or session recording", `src/app/privacy/page.tsx:80`), no service worker. If a future change adds any, update this table, `docs/architecture.md` §8, and the CSP allowlist in `gen_cloudflare_headers.mjs`.
