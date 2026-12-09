---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# Observability — PdfEditor

`[FACT]` There is NO server-side observability: no backend exists (ADR-0001), no analytics ("We run no analytics, telemetry or session recording", `src/app/privacy/page.tsx:80`), no metrics/tracing pipeline, no dashboards, no alerting. All diagnostics are in-tab and local-only.

## 1. Logging

| Surface | Storage | Contents | Access |
|---|---|---|---|
| Audit ring (`src/engine/audit.ts`) | in-memory ring, `MAX_ENTRIES = 250` (`audit.ts:6`), "Local-only, never transmitted" (`:1-2`) | `{action, scope, message, at}` rows from `logAction` (`:23`); crashes via `logCrash` → `logAction('crash', …)` (`:35-38`) | UI: Settings → Bug & Crash Capture; dev: `window.__pdfedit.audit()`; export: `exportLogsJson` (`:78-80`); programmatic: `drainLogsSince` (`:63-66`, trim-safe with evicted-row accounting) |
| Console | browser devtools | React errors, uncaught exceptions, worker `onerror` | manual |
| `dev.log` | repo root (dev only) | `next dev` stdout/stderr (tee'd, `package.json:7`) | manual |

`[FACT]` Load-bearing audit row names (grep targets, not prose): `export-pipeline` (streaming stats), `export-worker-failed` (honest sync-fallback marker), `persist-failed`, `sanitize-catalog`, `textedit-excise` / `textedit-excise-failed`, `encrypt`, `dsc-identity-loaded` / `dsc-sign` / `dsc-sign-failed` (DSC signing, `DscModal.tsx:188,350,355`), `ocr-prefetch … engine warmed`, `crash`. Worker ops drain their rows into success/error frames with a monotonic sequence window (E-02, `exportWorker.ts:105-127`).

## 2. Metrics / tracing / dashboards

`[FACT]` None shipped. Perf is measured by one-off E2E probes that PRINT numbers (not dashboards): Task 58 150-page latency probes (open→paint 219 ms, jump 122–173 ms, export 190–244 ms), Task 62 image-heavy probe (24-page 42 MB: open 171 ms, export 354 ms), Task 65 streaming RSS sampling (peak RSS 376.2→336.1 MB on the 105 MB fixture, `sourceParses` 1, `copyBatches` 1) — evidence recorded in `docs/tech-debt.md`, `docs/testing.md`, `docs/CHANGELOG.md`. `[UNKNOWN]` whether any real-user monitoring exists at the Cloudflare edge beyond Pages' own deployment metrics.

## 3. Alert definitions

`[FACT]` None exist in-repo. `[UNKNOWN]` any external monitoring (uptime, error tracking) — no SENTRY/other DSN found in config. Logged in `open-questions.md`.

## 4. Alert triage table (local diagnostics instead)

| Signature (audit row / console) | Meaning | First place to look |
|---|---|---|
| `export-worker-failed` | Worker op failed/timed out; sync fallback ran | `exportOpsClient.ts` latch state; `docs/troubleshooting.md` worker row |
| `persist-failed` | IndexedDB quota/storage write failed (one-time toast latched) | `storeCore.ts:90-109` |
| `crash` + `render-boundary:` | React component crashed; area degraded | `ErrorBoundary.tsx:27-31`; which `area=` label |
| `sanitize-catalog` | Merge scrubbed base-catalog active content | `reachabilityGc.ts:231-287` |
| `DECOMPRESSION_LIMIT_EXCEEDED` | Decompression bomb refused (fail-closed) | `limits.ts:31-40` — expected behavior, no fix |
| CSP violation (console) | New inline script / external origin not in policy | `docs/troubleshooting.md` CSP row; `verify_csp_headers.mjs` |
| `ocr-prefetch … engine warmed` | OCR stack warmed on scan detection (expected) | `ocrPrefetch.ts` |
| No `export-pipeline` row on save | Pre-v3.19.0 build or worker path skipped | CHANGELOG v3.17.0+; `exportOps.ts` stats replay |
