# PdfEditor Documentation

This is the documentation root for **PdfEditor v3.1.0** — an offline-first, 100% client-side PDF editor (Sejda/Acrobat parity target) built with Next.js 16.

> Everything runs in the browser. No server-side PDF processing, no uploads, no telemetry. Your documents never leave the tab.

## Documentation Map

### Current implementation docs (up to date — read these first)

| Document | Purpose |
|---|---|
| [`/README.md`](../README.md) (project root) | Entry point: overview, quick start, feature summary |
| [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md) | **Feature-by-feature status vs. the PRD**, with E2E verification evidence for every claim |
| [`CHANGELOG.md`](CHANGELOG.md) | Implementation log — what landed in each task, up to v3.1.0 |
| [`ENGINES.md`](ENGINES.md) | Reference engines: Advanced OCR pipeline (Tesseract.js) and office conversion engines (PDF→DOCX, PDF→EPUB, DOCX→PDF, PDF/A preflight) |
| [`testing.md`](testing.md) + [`../scripts/`](../scripts/) | E2E testing approach and runnable suites |

### Original specification package (historical — preserved as uploaded)

These documents were the **pre-implementation spec**. They remain valuable for design rationale, but some details (e.g. the font list, OCR scope) have evolved — where they disagree, `IMPLEMENTATION_STATUS.md` wins.

| Document | Content |
|---|---|
| [`PRD.md`](PRD.md) | Product requirements, personas, core feature requirements |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Dual-layer architecture, CTM/coordinate math, layer stack |
| [`data-model.md`](data-model.md) | Page/annotation data model (referenced by `src/state/types.ts`) |
| [`api-contracts.md`](api-contracts.md) | Internal API contracts |
| [`system-map.md`](system-map.md) | Module map |
| [`invariants-and-gotchas.md`](invariants-and-gotchas.md) | Known invariants and pitfalls |
| [`specs/schema.md`](specs/schema.md) | Annotation schema (referenced by `src/state/types.ts`) |
| [`specs/sprint.md`](specs/sprint.md) | Sprint plan |
| [`adr/ADR-001…008`](adr/) | Architecture decision records: state store, encryption, redaction, signatures, forms, OCR worker, progressive loading, opt-in cloud |
| [`WORKFLOW.md`](WORKFLOW.md), [`USER_FLOW_COMPLETE.md`](USER_FLOW_COMPLETE.md), [`WORKFLOW_IMPLEMENTATION.md`](WORKFLOW_IMPLEMENTATION.md) | UX flows |
| [`APP_TSX_STRUCTURE.md`](APP_TSX_STRUCTURE.md), [`MAIN_TSX_STRUCTURE.md`](MAIN_TSX_STRUCTURE.md) | Component structure guides |
| [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md), [`QUICK_START_TESTING.md`](QUICK_START_TESTING.md) | Roadmap & testing quick start |
| [`config-and-env.md`](config-and-env.md), [`troubleshooting.md`](troubleshooting.md), [`tech-debt.md`](tech-debt.md), [`open-questions.md`](open-questions.md), [`change-impact.md`](change-impact.md), [`governance/`](governance/), [`reports/`](reports/) | Ops/maintenance docs |
| [`AGENTS.md`](AGENTS.md), [`AI_MAINTENANCE_COMPANION.md`](AI_MAINTENANCE_COMPANION.md) | AI-assistant maintenance guides |

## Quick facts

- **Stack**: Next.js 16 + React 19, TypeScript strict, pdf-lib (`@cantoo/pdf-lib`) + pdf.js, Tesseract.js for OCR
- **Run**: `bun run dev` → http://localhost:3000 (or `npm run dev`)
- **Tests**: `scripts/e2e_*.sh` (agent-browser based, see `testing.md`)
- **State**: single Zustand-style store exposed at `window.__pdfedit.store` for debugging/E2E
- **Export**: pdf-lib byte-level rewrite — annotations burned into page content streams; fonts subset-embedded via `@pdf-lib/fontkit`
