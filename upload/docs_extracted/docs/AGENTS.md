# AGENTS.md — AI Maintainer Guide

PdfEditor is a 100% client-side, zero-cloud, offline-first PDF editor Single Page Application (SPA) built with React 19, TypeScript, Vite, Vitest, pdf-lib, and pdfjs-dist. All operations (editing, merging, splitting, OCR, redaction, and exporting) execute locally in the user's browser memory.

## Documentation Index

- [System Map](docs/system-map.md) — Read this when understanding component topology, data flow, and module responsibilities.
- [Change Impact](docs/change-impact.md) — **Read this before modifying any code** to evaluate blast radius and required test verification.
- [Invariants & Gotchas](docs/invariants-and-gotchas.md) — Read this to understand critical non-negotiable rules, ordering requirements, and fragile areas.
- [Troubleshooting](docs/troubleshooting.md) — Read this when debugging build errors, test failures, or export anomalies.
- [Data Model](docs/data-model.md) — Read this when inspecting document state, history snapshots, and in-memory types.
- [API Contracts](docs/api-contracts.md) — Read this when reviewing local worker communication and local storage structures.
- [Config & Env](docs/config-and-env.md) — Read this when checking environment variables, Vite settings, and feature flags.
- [Testing Guide](docs/testing.md) — Read this before running or adding unit, integration, and E2E tests.
- [Tech Debt](docs/tech-debt.md) — Read this when identifying known shortcuts, TODOs, and scaling boundaries.
- [Open Questions](docs/open-questions.md) — Read this for unresolved items requiring human confirmation.

## Hard Rules (Fact-Backed)

1. **Never bypass `HistoryManager`**: Every mutating action (annotations, text edits, form values) must flow through `HistoryManager` (`src/engine/historyManager.ts`) using deep-clone snapshots.
2. **Never swallow errors silently**: All engine functions wrapping PDF operations or workers must catch errors and rethrow them as `PdfEditError` (`src/engine/errors.ts`).
3. **Never transmit document data externally**: Core features must remain fully functional offline without network access. CDN fallback for OCR assets (`src/engine/ocrEngine.ts`) must be strictly opt-in.
4. **Always update docs**: After modifying code, update `docs/change-impact.md`, `docs/invariants-and-gotchas.md`, and any related documentation.

## Commands

- **Run Dev Server:** `npm run dev` (`src/main.tsx`, Vite) [FACT: `package.json`]
- **Run Unit/Integration Tests:** `npm test` (`vitest run`) [FACT: `package.json`]
- **Run E2E Tests:** `npm run test:e2e` (`playwright test`) [FACT: `package.json`]
- **Build Production Assets:** `npm run build` (`tsc && vite build`) [FACT: `package.json`]
