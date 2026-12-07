---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---

# Ownership — PdfEditor

## 1. Module ownership

`[FACT]` No `CODEOWNERS` file exists at the repo root (glob 2026-12-05). `[UNKNOWN]` Whether GitHub CODEOWNERS exists on the remote repository (not visible from this workspace).

`[INFERRED]` De-facto ownership map (who-should-review-first, derived from docs discipline — every module has a named guard doc):

| Module | Guard docs / tests | Change authority (de-facto) |
|---|---|---|
| `src/engine/redact.ts` + export-safety chain | `invariants-and-gotchas` #17-18; `docs/audits/bughunt-2026-12-05-v3.16.0.md`; `e2e_redaction.sh` | read the audit ledger first (testing.md rule) |
| `src/engine/pdfExporter.ts` | change-impact pdfExporter row; `test_streaming_export.ts` + pypdf arbiter | streaming contract harness-locked |
| Workers (`exportWorker`/`imageOpsWorker` artifacts) | ADR-0010 + drift gates in `verify.sh` | regenerate, never hand-edit |
| `src/proxy.ts` / CSP | ADR-0004; `verify_csp_headers.mjs` | do-not-rename (ADR-0004) |
| `src/state/store*` | data-model.md §6 migration rules; session-restore suites | normalizer idempotence required |
| OCR stack | ADR-0003 consent boundary; `e2e_ocr_langs.sh`/`e2e_task58` | nothing-implicit policy |
| Vendored assets | `docs/asset-integrity.json`; `check_vendored_assets.ts` | restore script only |

## 2. Human ownership

`[UNKNOWN]` No individual or team owners, maintainers, or review assignments are recorded anywhere in the workspace (no CODEOWNERS, no MAINTAINERS, no `.github/CODEOWNERS`, commit authorship is sandbox-generated with UUID identities after environment re-snapshots, so `git blame` is NOT a reliable ownership signal in this clone). Logged in `docs/open-questions.md` — a human with repo context must fill this in.

## 3. External vendors & contacts

| Vendor | Role | Contact |
|---|---|---|
| Cloudflare | Pages hosting | account `507f7708…` pre-wired in deploy script; dashboard-managed `[UNKNOWN]` account owner identity |
| jsDelivr | OCR language CDN | community CDN; no custom contact |
| Google AdSense | ads (env-gated) | `[UNKNOWN]` publisher id — `public/ads.txt` ships empty by design (`ads.txt:3-4`) |
| Tesseract.js / pdf.js / pdf-lib upstreams | open-source dependencies | upstream issue trackers; version pins in `docs/dependencies.md` |

`[UNKNOWN]` Privacy-page contact (`privacy@example.com` placeholder, `privacy/page.tsx:109-110`) — must be replaced with a real channel before any compliance claim.
