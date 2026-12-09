---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---
# ADR-0007: `window.__pdfedit` debug hook as the E2E contract

**Status**: Accepted (established early, load-bearing since)
**Context**: The UI is canvas-heavy; DOM-only selectors are brittle for tools, selection, and export verification. E2E needs programmatic access to app state and byte-level outputs.
**Decision**: Install a debug namespace on `window.__pdfedit` in production code (`src/components/pdfedit/debugHook.ts`, wired by `PdfEditorApp.tsx`): the store (getState/setTool/select), audit log, and engine-level probes (`debugExport`, `debugExportFull`, `debugVerifyExport`, `debugPageText`, `debugAdvancedOcr`, `debugConvertDocx`, `debugConvertEpub`, `debugPreflight`, `debugDocxToPdf`). All E2E suites (`scripts/e2e_*.sh`) drive the app through it.
**Alternatives** (evidenced): pure DOM/text selectors — proven flaky (worklog gotchas: click strips, settle delays); a test-only build variant — rejected: prod-like runs are the point.
**Consequences**: The hook is a de-facto public API (api-contracts.md contract 1); renames break 6 suites (invariant §9); `debugExportFull` base64 encoding is a past-bug class to watch; hook code ships to users (kept read-only/probe-only).
**Do not change unless**: migrating to a versioned hook (`window.__pdfeditV2`) with a deprecation window — never rename members in place.
**Evidence**: `debugHook.ts` member list; suite scripts in `scripts/`; worklog Task 9/12/13 E2E sections.
