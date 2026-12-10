---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# Traceability — PdfEditor

`Requirement ID (from srs.md)` → implementing code → verification test → doc. Statuses mirror `srs.md`.

| Req ID | Implementing code path | Verification test path | Doc reference | Untested? |
|---|---|---|---|---|
| FR-001 | `documentActions.ts:40-94`; `convert.ts:612`; `convertRoute.ts:20-35` | `e2e_task13_ocr_engines.sh` (G1); `e2e_flex_sidebar_convert.sh` (convert pipelines) | `prd.md` §2; `architecture.md` §5 | — |
| FR-002 | `documentActions.ts:68-73` | manual (coverage gap — `testing.md:47`) | `user-flows.md` F1 | **YES — manual only** |
| FR-003 | `pdfRenderer.ts:41,170`; `store.ts:203` | `e2e_task13_ocr_engines.sh` A-suite (nav) | `data-model.md` §2 | — |
| FR-004 | `annotationActions.ts:26-135` | `e2e_annotate_suite.sh` 21; `e2e_live_ink.sh` | `data-model.md` §3 | — |
| FR-005 | `textEdit.ts:115,358`; `pdfExporter.ts:794-814` | `e2e_textedit_blocks.sh` 15; `e2e_textedit_flush.sh` 13; `verify_textedit_excision.ts` 26; `e2e_burn_textedit.sh` 13 | `invariants-and-gotchas` Task 37 | — |
| FR-006 | `redact.ts:1353` (fail-closed `:1475-1486`) | `e2e_redaction.sh` 10; `test_redact_harness.ts` | `invariants-and-gotchas` #17 | — |
| FR-007 | `pageActions.ts:56-145,312` | `e2e_task50_crop_scope.sh` 19; `e2e_crop_margins.sh` 18 | `prd.md` §2 | organize ops: no dedicated suite (`testing.md` gaps) |
| FR-008 | `pdfExporter.ts:1221,1271` | worker parity `test_export_worker.ts`; merge via `e2e_task65_stream_office.sh` step paths | `api-contracts.md` §2 | **modal flows manual** |
| FR-009 | `AdvancedModals.tsx:224-243`; `rasterize.ts:103`; `pageSpec.ts` | `e2e_compress_toolbar.sh` 14; `test_imageops_worker.ts` 15; `test_pagespec.ts` 42 | `background-jobs` §1 | — |
| FR-010 | `appState.ts:138-145`; `ProtectModals.tsx` | partial via `e2e_task57_workflow_closeout.sh` (filename/protect), else manual | `glossary.md` | **YES — watermark/bates/headerfooter modals manual** |
| FR-011 | `protect.ts:29-88` | `verify_task57_closeout.ts` 30 (AES string round-trip); `e2e_task57…` W7/W8 (real modal → pypdf); `audit-verify-encrypted-export.mjs` | `security.md` §6 | — |
| FR-012 | `ocrRecognize.ts:167,356`; `ocrLayer.ts:65` | `e2e_task13_ocr_engines.sh` C-suite 17; `e2e_ocr_langs.sh`; `e2e_task63_deskew.sh`; `e2e_task58…` B/C | `user-flows.md` F5 | — |
| FR-013 | gate `exportActions.ts:313-370`; office `pdfToDocx.ts:256`, `pdfToEpub.ts:228` | `e2e_task65_stream_office.sh` 22 (workerized office, spawn proof); `test_office_worker.ts` 22; `verify_stream_export.py` 9 | `api-contracts.md` §2; `security.md` §3 | — |
| FR-014 | `office/preflight.ts:21`; `exportActions.ts:580-601` | `e2e_task13_ocr_engines.sh` F1 | `prd.md` §2 | — |
| FR-015 | `storeCore.ts:50-134`; `documentActions.ts:169-229` | `e2e_session_restore.sh` 12; `e2e_stale_defaults.sh` | `data-model.md` §6 | — |
| FR-016 | `attachments.ts:501,402`; `attachmentActions.ts` | `e2e_task56_attachments.sh` 37; `verify_attachments.ts` 49 | `glossary.md` Attachments | — |
| FR-017 | `historyManager.ts:316-338` | undo assertions across suites (crop single-step, etc.) | `data-model.md` §2 | — |
| FR-018 | `WelcomeScreen.tsx:5-9,132-199` | `e2e_task66_quicktools.sh` 14 (grid count + dedup + document-bound flows) | `prd.md` §2 | suite predates the DSC card (13th) — re-run before counting on it |
| FR-019 | `PdfEditorApp.tsx:165-279` | incidental via suites; no dedicated suite | `prd.md` §2 | **YES — incidental only** |
| FR-020 | `src/engine/sign/*` (ADR-0011); `DscModal.tsx`; `ProtectToolbar.tsx:38` | `scripts/test_sign_pdf.mjs` 21 (pdfsig/NSS); `test_sign_ciphers.mjs` + `test_sign_pkcs12.mjs` (openssl matrices); `e2e_task75_dsc.sh` 11 | `prd.md` §2; `security.md` §6; invariants #20 | — |
| FR-021 | `pageSpec.ts:75,162`; `extractPagesBytes`; Compress Custom `AdvancedModals.tsx:224-243` | `bun scripts/test_pagespec.ts` 42; `e2e_compress_toolbar.sh` | `prd.md` §2; invariants #21 | — |
| NFR-001 | `PdfEditorApp.tsx:60-66`; `Modals.tsx:4-6` | `e2e_task51_latency.sh` probes | `architecture.md` §4 | — |
| NFR-002 | `pdfExporter.ts:880-893` | `test_streaming_export.ts` 6; `verify_stream_export.py` 9; `e2e_task65…` step 0 (RSS 376.2→336.1 MB) | `tech-debt.md` #15 | — |
| NFR-003 | `limits.ts`; `pdfRenderer.ts:36`; `sanitize.ts:30` | `test_decompression_limits.ts` 37 | `security.md` §3 | — |
| NFR-004 | `gen_cloudflare_headers.mjs`; `proxy.ts` | `verify_csp_headers.mjs`; `e2e_task58/62` real-CSP sections | `security.md` §2 | — |
| NFR-005 | zero upload paths (grep) | grep audit 2026-12-05 (`data-privacy` §6) | `data-privacy-and-compliance.md` | **YES — grep-based, no runtime test** |
| NFR-006 | `design-tokens.css`; `Modal.tsx:42-101` | `audit_contrast.py` 35 | `testing.md:48` | **YES — screen-reader walkthrough manual** |
| NFR-007 | `exportOps.ts:4-8` | `test_export_worker.ts` (fallback parity) | `troubleshooting.md` §1 | — |
| NFR-008 | `verify.sh`; battery | self (19/19 @ v3.19.0) | `testing.md` | — |
| NFR-009 | i18n: no locale files exist | glob audit 2026-12-05 | `open-questions.md` #12 | **YES** |
| NFR-010 | Browser support: Chromium-first; Safari/Firefox untested | open-questions #4; Safari-specific comments (`convert.ts:78`) | `open-questions.md` #4 | **YES** |

## Orphan analysis

- **Requirements with no/weak test coverage** (flagged above): FR-002 password gate, FR-010 watermark/Bates/header-footer modals, FR-008 modal flows, FR-019 shortcuts, NFR-005 privacy grep, NFR-006 screen reader, NFR-009/010. Full gap list: `testing.md` §Coverage gaps.
- **Major code modules with no mapped requirement** (code without a product requirement — infrastructure): `audit.ts` (diagnostics), `debugHook.ts` (E2E contract — serves verification, FR-mapping N/A), `errors.ts`/`limits.ts` taxonomy (serves NFR-003), `historyManager` internals (serves FR-017), `ocrPrefetch.ts` (perf half of FR-012), `reachabilityGc.ts` (serves FR-006/FR-013 integrity), `pageSpec.ts` (serves FR-021 — mapped), `serve_static.mjs` (ops, not app). All are justified infrastructure; none are user-facing features lacking a requirement.
