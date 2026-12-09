---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# PdfEditor Documentation

Documentation for **PdfEditor v3.22.4** (doc set refreshed 2026-12-09) — an offline-first, 100% client-side PDF editor (Next.js 16.5). Start at `AGENTS.md` (repo root) for the AI-maintenance entry point.

> Everything runs in the browser. No server-side PDF processing, no uploads. Documents never leave the tab (ADR-0001).
>
> Verification SHA for all docs below: `e0abbb1bef4e485ba194a56ab9380cf9b69c1f57` (2026-12-09). Each doc carries its own metadata header; when a doc is re-verified, update its header only.

## Core — AI maintenance & debugging

| Document | Read this when… | Source of Truth | Last verified |
|---|---|---|---|
| [`change-impact.md`](change-impact.md) | **Before touching any module** — blast radius, coupled files, tests to re-run | Code | 2026-12-09 · e0abbb1b |
| [`invariants-and-gotchas.md`](invariants-and-gotchas.md) | Before changing rendering/export/state/OCR/CSP — load-bearing behavior + past bugs | Code | 2026-12-09 · e0abbb1b |
| [`troubleshooting.md`](troubleshooting.md) | Something broke — symptom → cause → where to look → fix | Code | 2026-12-09 · e0abbb1b |
| [`testing.md`](testing.md) | Before/after any change — gates, suite↔area mapping, battery, known baselines | Code | 2026-12-09 · e0abbb1b |
| [`tech-debt.md`](tech-debt.md) | Planning cleanup; avoid "fixing" known-wonky-but-load-bearing code blindly | Code | 2026-12-09 · e0abbb1b |
| [`open-questions.md`](open-questions.md) | You are a human with repo context — answer the UNKNOWNs | Human | 2026-12-09 · e0abbb1b |
| [`decisions/ADR-0001…0011`](decisions/) | Before reversing an architectural decision — each ends with "Do not change unless" | Code | 2026-12-09 · e0abbb1b |

## Architecture & technical specs

| Document | Read this when… | Source of Truth | Last verified |
|---|---|---|---|
| [`architecture.md`](architecture.md) | You need stack versions, build modes, topology, data flow, cross-cutting concerns | Code, Config | 2026-12-09 · e0abbb1b |
| [`system-map.md`](system-map.md) | Finding where a capability lives; module dependency table + Mermaid graph | Code | 2026-12-09 · e0abbb1b |
| [`data-model.md`](data-model.md) | Changing annotations, pages, store state, persistence keys, migrations | Code | 2026-12-09 · e0abbb1b |
| [`api-contracts.md`](api-contracts.md) | Touching the worker protocol, `window.__pdfedit`, storage schema, module seams | Code | 2026-12-09 · e0abbb1b |
| [`background-jobs-and-integrations.md`](background-jobs-and-integrations.md) | Touching workers, timers, OCR warm-up, ads/CDN integrations | Code | 2026-12-09 · e0abbb1b |
| [`config-and-env.md`](config-and-env.md) | Anything env/config/build-flag related (8 env vars, build knobs, asset contracts) | Code, Config | 2026-12-09 · e0abbb1b |
| [`dependencies.md`](dependencies.md) | Adding/upgrading a package (approved list + upgrade risk + must-test list) | Code, Config | 2026-12-09 · e0abbb1b |
| [`AI_MAINTENANCE_COMPANION.md`](AI_MAINTENANCE_COMPANION.md) | One-page architecture blueprint (rewritten 2026-10-29; minor version drift vs package.json) | Code | 2026-10-29 |

## Ops & delivery

| Document | Read this when… | Source of Truth | Last verified |
|---|---|---|---|
| [`dev-setup.md`](dev-setup.md) | Fresh clone → running app (no services needed; restore vendored assets first) | Code, Config | 2026-12-09 · e0abbb1b |
| [`deployment.md`](deployment.md) | Building `out/`, CSP generation, Cloudflare Pages deploy/rollback | Code, Config | 2026-12-09 · e0abbb1b |
| [`release-process.md`](release-process.md) | Versioning, changelog discipline, release checklist, hotfix procedure | Code, Config, Human | 2026-12-09 · e0abbb1b |
| [`observability.md`](observability.md) | Reading the audit ring, crash rows, perf probes; what alerting does NOT exist | Code | 2026-12-09 · e0abbb1b |
| [`runbook.md`](runbook.md) | Operating procedures: deploy, rollback, token rotation, worker regen, asset restore, battery | Code, Config | 2026-12-09 · e0abbb1b |

## Security, risk & compliance

| Document | Read this when… | Source of Truth | Last verified |
|---|---|---|---|
| [`security.md`](security.md) | Trust boundaries, CSP details, input-validation patterns, encryption, attack surfaces | Code, Config | 2026-12-09 · e0abbb1b |
| [`data-privacy-and-compliance.md`](data-privacy-and-compliance.md) | Where user data lives, deletion semantics, regulatory posture, third parties | Code | 2026-12-09 · e0abbb1b |
| [`risk-register.md`](risk-register.md) | Assessing a change's risk, SPOFs, scaling bottlenecks | Code | 2026-12-09 · e0abbb1b |
| [`ownership.md`](ownership.md) | Who reviews what (de-facto map), vendors, contacts | Code, Human | 2026-12-09 · e0abbb1b |
| [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md) | Historical Task-29 security-audit detail (superseded for current state by security.md) | Code | 2026-10-29 |

## Product & business context (`product/`)

| Document | Read this when… | Source of Truth | Last verified |
|---|---|---|---|
| [`product/glossary.md`](product/glossary.md) | A product term and you need its exact code identifier | Code | 2026-12-09 · e0abbb1b |
| [`product/project-charter.md`](product/project-charter.md) | Problem/objectives/audience/constraints (business gaps are open questions) | Code, Human | 2026-12-09 · e0abbb1b |
| [`product/prd.md`](product/prd.md) | The implemented feature matrix + inferred stories + explicit non-goals | Code | 2026-12-09 · e0abbb1b |
| [`product/srs.md`](product/srs.md) | FR-xxx/NFR-xxx requirement list with statuses | Code | 2026-12-09 · e0abbb1b |
| [`product/user-flows.md`](product/user-flows.md) | A user journey step-by-step mapped to code (compliance/revenue flags) | Code | 2026-12-09 · e0abbb1b |
| [`product/traceability.md`](product/traceability.md) | Requirement → code → test mapping; untested areas flagged | Code | 2026-12-09 · e0abbb1b |
| [`product/roadmap.md`](product/roadmap.md) | What is evidenced as planned (no TODOs exist — evidence-based only) | Code, Human | 2026-12-09 · e0abbb1b |
| [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md) | Feature-by-feature status vs the ORIGINAL PRD — **stale at v3.6.0**, historical | Code | 2026-10-29 |

## Reference & history (not maintained as current state)

- [`CHANGELOG.md`](CHANGELOG.md) — every release, newest first (v3.22.4 current); authoritative version record.
- [`ENGINES.md`](ENGINES.md) — OCR + office conversion engine internals (2026-10-31; engine code has evolved — cross-check `system-map.md`).
- [`DEPLOY_CLOUDFLARE_ADSENSE.md`](DEPLOY_CLOUDFLARE_ADSENSE.md) — ads/deploy playbook (2026-11-04).
- [`asset-integrity.json`](asset-integrity.json) — sha256 manifest over 219 vendored files.
- Historical spec package (pre-implementation, superseded where they disagree): [`PRD.md`](PRD.md), [`ARCHITECTURE.md`](ARCHITECTURE.md), [`specs/`](specs/), [`WORKFLOW.md`](WORKFLOW.md), [`USER_FLOW_COMPLETE.md`](USER_FLOW_COMPLETE.md), [`APP_TSX_STRUCTURE.md`](APP_TSX_STRUCTURE.md), [`MAIN_TSX_STRUCTURE.md`](MAIN_TSX_STRUCTURE.md), [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md), [`QUICK_START_TESTING.md`](QUICK_START_TESTING.md), [`docs/AGENTS.md`](AGENTS.md) *(spec-era version; root AGENTS.md is current)*, [`governance/`](governance/), [`reports/`](reports/), [`adr/`](adr/) (imagined pre-implementation ADRs — code-derived decisions live in [`decisions/`](decisions/)), [`spec-package/`](spec-package/) (first-draft stubs, archived).
- [`reports/`](reports/) — program execution records, incl. [`DOC_PROGRAM_VERIFICATION_2026-12-05.md`](reports/DOC_PROGRAM_VERIFICATION_2026-12-05.md) (Phase 1–3 of the doc program) and the 2026-12-09 refresh record [`DOC_PROGRAM_REFRESH_2026-12-09.md`](reports/DOC_PROGRAM_REFRESH_2026-12-09.md).
- [`audits/`](audits/) — bug-hunt ledgers (e.g. `bughunt-2026-12-05-v3.16.0.md`, the Task 67 findings).

Rule of precedence: **current docs above win over the historical package**; the root `AGENTS.md` workflow explains how to keep them in sync. Drift-check: after major changes, run `git diff <last-verified-sha>..HEAD` and update affected docs + their headers.
