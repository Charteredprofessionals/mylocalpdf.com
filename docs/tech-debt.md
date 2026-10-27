# Tech Debt — PdfEditor

Statuses updated 2026-10-27 after the tech-debt cleanup run (worklog Task 17). Resolved items kept for history; remaining items ordered by risk-to-future-work.

## Resolved (2026-10-27)

| # | Debt | Resolution | Evidence |
|---|---|---|---|
| 1 | `noImplicitAny: false` | **Fixed** — flipped to `true`; exactly 1 error surfaced (bracket-index on a `Map` in `pdfExporter.ts:469`) and was corrected to `.set()`. tsc 0 errors under full strictness. | `tsconfig.json:12`; `src/engine/pdfExporter.ts:469` |
| 2 | ~30 `@radix-ui/*` deps installed with ZERO imports | **Fixed** — all 27 removed from `package.json` (38 → 11 dependencies), lockfile re-synced, dev restarted, tsc/eslint/E2E re-verified. | `package.json` dependencies |
| 3 | Vestigial backend scaffolding | **Fixed** — deleted `src/app/api/` (hello-world route), `prisma/`, `db/`, `mini-services/`, `examples/`; `tsconfig.json` excludes updated. Re-introducing a backend now requires ADR-0001 revision. | repo tree; `docs/config-and-env.md` |
| 5 | `tests/` dir is not app tests | **Fixed** — renamed to `platform-tests/`; `tsconfig.json` exclude updated. | `platform-tests/` |
| 6 | Stale comment: CSP attributed to `src/middleware.ts` | **Fixed** — `next.config.ts:12` now names `src/proxy.ts` with a do-not-rename warning. | `next.config.ts` |
| 9 | Repo weight: transient test artifacts committed | **Fixed** — deleted `scripts/e2e-*.png`, `scripts/b64*.txt`, `scripts/audit_*.{pdf,html}`; `.gitignore` now blocks them + `tool-results/`. | `.gitignore`, `scripts/` |
| 14 | Debug hook unversioned, silent-breakage risk | **Mitigated** — `scripts/verify.sh` step 3 statically asserts every `window.__pdfedit` member + store methods + localStorage key (ADR-0007 guard). Full versioning still open. | `scripts/verify.sh` |

## Remaining (intentionally deferred — do not "fix" casually)

| # | Debt | Where | Why deferred / Notes |
|---|---|---|---|
| 4 | **God components**: `PageCanvas.tsx` 1198 lines, `store.ts` 909, `Toolbars.tsx` 674 | `src/components/pdfedit/` | Requires E2E-green baseline before any extraction (it exists — 6 suites); refactor only in small verified steps, one tool at a time |
| 7 | **Two pdf-lib forks both shipped** (`pdf-lib` + `@cantoo/pdf-lib`) | `pdfExporter.ts` vs `protect.ts:7` | ADR-0002 forbids consolidation until a byte-level parity audit proves @cantoo equivalence for every export op |
| 8 | **No CI** | repo | Partially mitigated by `bash scripts/verify.sh` (tsc + eslint + contract checks + main E2E in one command). True CI needs a repo host with Actions (none exists) |
| 10 | **OCR limited to `eng`** | `public/ocr/lang/` | Architecture supports more languages (drop traineddata + pass `lang`); product decision (open-questions #5) |
| 11 | **DOCX→PDF skips SmartArt/charts/OMML** | `office/docxToPdf.ts` | Documented limitation (IMPLEMENTATION_STATUS §7); needs layout-budget plan |
| 12 | **eslint heavily relaxed** (`no-explicit-any`, `exhaustive-deps` off) | `eslint.config.mjs:11-27` | Re-enabling `exhaustive-deps` is the valuable one but will churn canvas/event code — schedule with dedicated review |
| 13 | **`reactStrictMode: false`** | `next.config.ts:10` | Re-enabling double-invokes effects; canvas/worker lifecycles untested against it (open-questions #2) |
| 14 | Debug-hook full versioning (typed const, deprecation window) | `debugHook.ts` | Static guard added; full versioning only worth it if the hook surface grows |
| 15 | **Large-doc performance untested** (>100 pages); sequential per-page OCR | `ocrLayer.ts`, Viewport | Scaling limit; measure before optimizing |
