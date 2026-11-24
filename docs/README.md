# PdfEditor Documentation

Documentation for **PdfEditor v3.11.0** — an offline-first, 100% client-side PDF editor (Next.js 16). Start at `AGENTS.md` (repo root) for the AI-maintenance entry point.

> Everything runs in the browser. No server-side PDF processing, no uploads. Documents never leave the tab (ADR-0001).

## Current implementation docs — code-derived, up to date (2026-11-23)

| Document | Read this when… |
|---|---|
| [`/AGENTS.md`](../AGENTS.md) | **Always first** — app summary, hard rules, commands, workflow |
| [`change-impact.md`](change-impact.md) | Before touching any module — blast radius + tests to re-run |
| [`invariants-and-gotchas.md`](invariants-and-gotchas.md) | Before changing rendering/export/state/OCR/CSP — load-bearing behavior + past bugs |
| [`troubleshooting.md`](troubleshooting.md) | Something broke — symptom → cause → fix |
| [`system-map.md`](system-map.md) | Finding where a capability lives; module dependency graph (Mermaid) |
| [`data-model.md`](data-model.md) | Changing annotations, pages, store state, persistence |
| [`api-contracts.md`](api-contracts.md) | Touching `window.__pdfedit`, storage keys, export byte contracts |
| [`config-and-env.md`](config-and-env.md) | Env vars / build config (tiny — one runtime env var) |
| [`testing.md`](testing.md) | Verifying a change; which suite guards which area |
| [`tech-debt.md`](tech-debt.md) | Planning cleanup; avoiding known-wonky areas |
| [`open-questions.md`](open-questions.md) | Humans: answer the UNKNOWNs |
| [`decisions/ADR-0001…0010`](decisions/) | Before reversing an architectural decision — each has a "Do not change unless" |
| [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md) | Feature-by-feature status vs PRD with E2E evidence |
| [`ENGINES.md`](ENGINES.md) | OCR + office conversion engine internals |
| [`CHANGELOG.md`](CHANGELOG.md) | What landed, newest first |

## Historical spec package (pre-implementation — superseded where they disagree)

- [`PRD.md`](PRD.md), [`ARCHITECTURE.md`](ARCHITECTURE.md), [`specs/`](specs/), [`WORKFLOW.md`](WORKFLOW.md), [`USER_FLOW_COMPLETE.md`](USER_FLOW_COMPLETE.md), [`APP_TSX_STRUCTURE.md`](APP_TSX_STRUCTURE.md), [`MAIN_TSX_STRUCTURE.md`](MAIN_TSX_STRUCTURE.md), [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md), [`QUICK_START_TESTING.md`](QUICK_START_TESTING.md), [`AGENTS.md`](AGENTS.md) *(spec-era version; root AGENTS.md is current)*, [`AI_MAINTENANCE_COMPANION.md`](AI_MAINTENANCE_COMPANION.md), [`governance/`](governance/), [`reports/`](reports/)
- [`adr/`](adr/) — ADR-001…008 as *imagined pre-implementation*; the code-derived decisions live in [`decisions/`](decisions/)
- [`spec-package/`](spec-package/) — first-draft stubs of the maintenance docs (145 lines total), archived when the code-derived versions replaced them

Rule of precedence: **current docs above win over the historical package**; the root `AGENTS.md` workflow explains how to keep them in sync.
