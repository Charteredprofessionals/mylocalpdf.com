---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---
# ADR-0006: Hand-rolled office conversion engines (no external office runtimes)

**Status**: Accepted
**Context**: Conversions (PDF→DOCX, PDF→EPUB, DOCX→PDF, PDF/A preflight) must run client-side (ADR-0001), ruling out LibreOffice/JVM runtimes and paid APIs. npm has no trustworthy all-in-one client-side converter.
**Decision**: Implement engines in pure TS under `src/engine/office/` using jszip/docx/pdf-lib + the shared OCR pipeline: `pdfToDocx.ts` (line clustering, table-grid reconstruction, heading/bold/italic, OCR path for scanned pages), `pdfToEpub.ts` (EPUB 3 container with STORE-mimetype-first contract), `docxToPdf.ts` (full OOXML parse → hand-rolled pagination → pdf-lib), `preflight.ts` (PDF/A-1b checks), plus `render.ts`/`winAnsi.ts` helpers.
**Alternatives** (evidenced): server conversion API — violates ADR-0001; `docx` npm generation is used where it helps (DOCX assembly) but parsing/layout had to be custom.
**Consequences**: Long, intricate files (`docxToPdf.ts` 710 lines) are the highest-complexity code in the repo; documented output gaps (SmartArt/charts/OMML skipped — IMPLEMENTATION_STATUS §7); output contracts verified by E2E D1/E1/F1/G1.
**Do not change unless**: a maintained, license-clean client-side engine appears with equal fidelity — then port behind the same `exportActions.ts` seams and re-run all conversion E2E.
**Evidence**: `src/engine/office/` sources; `worklog.md` Task 14 (engines from reference `engine.rar`); formats matrix in `FormatsModal.tsx`.
