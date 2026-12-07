---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---

# SRS — PdfEditor (code-derived)

Requirement IDs defined here are the keys used by `traceability.md`. Status: `Implemented` (code + test evidence), `Partial`, `Unverified`.

## Functional requirements

| ID | Requirement | Implementing code paths | Status |
|---|---|---|---|
| FR-001 | Open PDF/image/text/office files locally; auto-convert non-PDF to PDF | `documentActions.ts:40-94`; `convert.ts:612`; `convertRoute.ts:20-35` | Implemented |
| FR-002 | Password-gate encrypted PDFs on open | `documentActions.ts:68-73`; `appState.ts:164` | Implemented |
| FR-003 | Render pages (single/continuous), zoom 0.25–4, 5 themes | `pdfRenderer.ts:41,170`; `store.ts:203`; `ViewToolbar.tsx:50-52` | Implemented |
| FR-004 | Add/edit annotations of 10 types in display space | `types.ts:43-140`; `annotationActions.ts:26-135` | Implemented |
| FR-005 | Edit existing text in place (locate, retype, erase) | `textEdit.ts:115,358,455`; `pdfExporter.ts:794-814` | Implemented |
| FR-006 | True redaction destroys glyphs; whiteout covers | `redact.ts:1353`; fail-closed `:1475-1486` | Implemented |
| FR-007 | Page ops: rotate/delete/insert/reorder/crop (page + margins) | `pageActions.ts:56-145,312`; `useCropTool.ts` | Implemented |
| FR-008 | Merge, split (ranges/every/each/extract), blank PDF | `pdfExporter.ts:1221,1271,1215`; `AdvancedModals.tsx:48-50` | Implemented |
| FR-009 | Compress presets incl. grayscale/bitonal rasterize | `AdvancedModals.tsx:212-221`; `rasterize.ts:103` | Implemented |
| FR-010 | Watermark, Bates, header/footer applied on export | `appState.ts:138-145`; `ProtectModals.tsx` modals | Implemented |
| FR-011 | Protect: AES-256 with user + optional owner password | `protect.ts:29-88`; `AdvancedModals.tsx:352-410` | Implemented |
| FR-012 | OCR searchable layer; eng bundled; opt-in extra languages | `ocrRecognize.ts:167,356`; `ocrLayer.ts:65`; `ocrLangs.ts:31,44-47` | Implemented |
| FR-013 | Export/convert: DOCX/EPUB/TXT/MD/RTF/PNG-JPG zip from EXPORTED state | gate `exportActions.ts:313-370`; `office/pdfToDocx.ts:256`, `pdfToEpub.ts:228` | Implemented |
| FR-014 | PDF/A preflight report | `office/preflight.ts:21`; `exportActions.ts:580-601` | Implemented |
| FR-015 | Session autosave/restore incl. encrypted-session honesty | `storeCore.ts:50-134`; `documentActions.ts:169-229` | Implemented |
| FR-016 | Attachments CRUD + digital-signature gate + re-embed | `attachments.ts:297,401`; `attachmentActions.ts` | Implemented |
| FR-017 | Undo/redo with page-index clamping | `historyManager.ts:316-338`; `pageActions.ts:220-256` | Implemented |
| FR-018 | Quick Tools grid, no-repeats policy | `WelcomeScreen.tsx:5-8,120-192` | Implemented |
| FR-019 | Keyboard shortcuts; Escape-from-document | `PdfEditorApp.tsx:165-279` | Implemented |

## Non-functional requirements

| ID | Requirement | Evidence | Status |
|---|---|---|---|
| NFR-001 | First-load stays small: pdf-lib engine chain lazy | `PdfEditorApp.tsx:60-66`; `Modals.tsx:4-6`; PropertiesPanel dynamic `:27-29` | Implemented |
| NFR-002 | Large docs: streaming export, batched copies, measured latencies | `pdfExporter.ts:880-893`; Task 62/65 measured numbers (`tech-debt.md`) | Implemented (OCR loop unbenchmarked — Partial) |
| NFR-003 | Resource ceilings (2000 pages, 512 MB inflate, 25 MB image, 100 MB attachment, 20 MB text route) | `pdfRenderer.ts:36`; `limits.ts:23`; `sanitize.ts:30`; `attachments.ts:75`; `convert.ts:226` | Implemented |
| NFR-004 | Strict CSP, no external script origins | `gen_cloudflare_headers.mjs:55-59,115-130`; `verify_csp_headers.mjs` | Implemented |
| NFR-005 | Privacy: zero upload paths, no analytics | grep 2026-12-05 (zero hits); `privacy/page.tsx:80` | Implemented |
| NFR-006 | Accessibility: 4.5:1 contrast tokens, keyboard selection, focus management, reduced motion | `audit_contrast.py:28` (35 pairs); `PdfEditorApp.tsx:248-270`; `Modal.tsx:42-101`; `app.css:1958-1963` | Partial (screen-reader walkthrough manual) |
| NFR-007 | Reliability: worker failure never breaks correctness (sync fallback) | `exportOps.ts:4-8`; latch `exportOpsClient.ts:148-161` | Implemented |
| NFR-008 | Maintainability: tsc strict 0, eslint clean, 19-suite battery, docs-in-sync workflow | `verify.sh:8-12`; `run_regression_battery.sh`; AGENTS.md workflow | Implemented |
| NFR-009 | i18n: English-only UI | glob: no locale files (2026-12-05) | Unverified intent `[UNKNOWN]` whether required |
| NFR-010 | Browser support: evergreen Chromium-first; Safari/Firefox untested | open-questions #4; Safari-specific comments (`convert.ts:78` mobile Safari) | Partial |
