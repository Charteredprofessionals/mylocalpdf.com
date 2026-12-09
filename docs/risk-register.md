---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# Risk Register — PdfEditor

System risk table. Likelihood/impact are engineering judgments derived from code evidence and measured baselines `[INFERRED]`; owners are unstated in-repo `[UNKNOWN]` (see `ownership.md`).

| # | Risk | Likelihood | Impact | Code evidence | Current mitigation in code | Owner |
|---|---|---|---|---|---|---|
| R1 | Malicious PDF triggers parser vulnerability (pdf.js/pdf-lib) in user browser | Medium | High (client-side RCE-class, browser sandbox mitigates) | untrusted bytes parsed at `pdfRenderer.ts:41`, `pdfExporter.ts` load paths | pdf.js for render-only parse of untrusted input; upstream patch cadence `[UNKNOWN]`; decompression ceilings limit resource abuse (`limits.ts`) | [UNKNOWN] |
| R2 | Redaction insufficiently total → data leak in output | Low (post-v3.19.0) | Critical (privacy) | kill-box math `redact.ts:654-685,1143-1153`; raster-pixel limitation S-05 (`bughunt…md:96`) | awaited fail-closed surgery (`redact.ts:1475-1486`); export-gate closure X-01; e2e_redaction suite; documented raster limitation | [UNKNOWN] |
| R3 | Single main thread wedged by huge doc → tab unresponsive | Medium | Medium | 150-page + 105 MB fixtures measured; structured-clone wedging history (tech-debt #15) | workerization (ADR-0010), streaming export v3.17.0, page caps 2000, decompression ceilings, rasters cancelled + stale-token (M-01) | [UNKNOWN] |
| R4 | Export worker unavailable (CSP/spawn/timeout) → slower saves | Medium | Low | latch `exportOpsClient.ts:148-161` | IDENTICAL sync fallback — "a broken worker costs latency, never correctness" (`exportOps.ts:4-8`) | [UNKNOWN] |
| R5 | IndexedDB quota exhaustion → silent data-loss risk | Medium | Medium (user data) | persist failure path `storeCore.ts:90-109` | honest one-time toast + `persist-failed` audit row; legacy recovery layer | [UNKNOWN] |
| R6 | jsDelivr outage blocks non-bundled OCR language download | Medium | Low | `ocrLangs.ts:44-47`; watchdog + 60 s deadline prevent hangs (`ocrRecognize.ts:242,253-266`) | bundled `eng` offline; one-time download cached forever; explicit user action required | [UNKNOWN] |
| R7 | Vendored asset drift/corruption (59 MB not in git) | Medium | High (app fails to boot/render) | `restore-vendored-assets.sh:5-9`; `docs/asset-integrity.json` 219 files | sha256 fail-closed checker in verify.sh step 4; documented restore procedure | [UNKNOWN] |
| R8 | Cloudflare Pages outage/vendor issue | Low | High (site down) | single hosting provider, `deploy_cloudflare.sh` | Pages multi-region by vendor; rollback via deployment snapshots; no second host `[INFERRED]` SPOF | [UNKNOWN] |
| R9 | Dependency CVE in one of 13 runtime packages | Medium | Medium | no audit/scan tooling in repo (`docs/dependencies.md` §5 `[UNKNOWN]`) | ADR-0001 freeze (no new deps); must-not-bump list; manual upgrade battery | [UNKNOWN] |
| R10 | Dual pdf-lib forks diverge in behavior | Low | Medium | ADR-0002; two crypto/rewrite paths | fork isolation invariant (single import site); byte-level verify harness `audit-verify-encrypted-export.mjs` | [UNKNOWN] |
| R11 | Git history instability (workspace snapshot rewrites) | Medium (sandbox-specific) | Low | local history carries UUID snapshot commits; remote pushes via curated tree | curated push pattern with exact-delta sanity check; baseline refs for E2E comparisons | [UNKNOWN] |
| R12 | `package.json` version drift (3.1.0 vs v3.22.4) confuses tooling/humans | High | Low | `package.json:3` vs `docs/CHANGELOG.md:5` | CHANGELOG/README are declared authority; fix is trivial | [UNKNOWN] |
| R13 | No automated browser-E2E in CI (agent-browser needs a display) | Medium | Medium | `.github/workflows/ci.yml` covers tsc/lint/assets/CSP/build only (`docs/tech-debt.md:9`) | local battery discipline (19/19 before release); coverage gaps listed in `testing.md` | [UNKNOWN] |
| R14 | Vendor lock-in: Cloudflare `_headers` + wrangler deploy conventions | Low | Low | `gen_cloudflare_headers.mjs` output format; `deploy_cloudflare.sh` | headers generator is plain JS (portable); no IaC lock-in beyond `_headers` | [UNKNOWN] |
| R15 | Sandbox/environment recycles clear `out/` + running processes | High (environmental) | Low | build artifact regenerable | documented rebuild-before-deploy discipline | [UNKNOWN] |
| R16 | Delivery-clipboard artifacts (user documents) re-enter the tree or the delivery zips | Medium (pattern recurred 3×) | High (privacy) | three vitae-pattern leaks closed: `public/vitae.pdf` (v3.20.2), zip `upload/` carrier + `public/qa-mca1/qa-pmj` (v3.22.4) | never-track policy (AGENTS.md) + `rebuild-zips.sh` exclusion + build-FAILING privacy guards (`rebuild-zips.sh:28-33`) + curated-push allowlists + standing MD5-sweep rule for new `public/` fixtures | [UNKNOWN] |

## Single points of failure (SPOF)

1. `[FACT]` Cloudflare Pages hosting (R8) — the only production host.
2. `[FACT]` jsDelivr for non-bundled OCR languages (R6) — the only third-party runtime origin (CSP `connect-src` sole exception, `gen_cloudflare_headers.mjs:123`).
3. `[FACT]` The user's own browser storage (R5) — no server-side copy of any document exists, by design (ADR-0001). This is the privacy guarantee AND the recovery SPOF.

## Scaling bottlenecks

`[INFERRED]` from measured baselines: sequential per-page OCR remains the unbenchmarked scaling limit (tech-debt #15 remainder, `testing.md:49-50`); peak export RSS is source+output-dominated (pdf-lib holds views; true byte-streaming needs a writer replacement — documented limitation, `invariants-and-gotchas` #74).
