---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---

# Glossary — PdfEditor

Ubiquitous language → exact code identifiers. `[FACT]` unless tagged.

| Term | Meaning | Code identifier |
|---|---|---|
| Hero | The Welcome-screen dropzone action group (Open / Create Blank / Image → PDF); owns those actions exclusively (no-repeats policy) | `.welcome-dropzone` buttons, `WelcomeScreen.tsx:94-118`; policy comment `:5-8` |
| Quick Tools | The 12-card welcome grid; every card is a real button mapping to a distinct modal | `.welcome-cards.quick-tools`, `WelcomeScreen.tsx:120-192` |
| Document-bound quick tool | A card that opens a picker, loads the file, then auto-opens its modal | `openFileThen` (`documentActions.ts:88-91`) + `pendingModal` (`appState.ts:111-114`) |
| Editor section | One of View / Edit / Annotate / Protect / Organize / Export toolbar contexts | `WorkflowSection` union (`types.ts:71-78`); `ActivityRail.tsx:11-19` |
| Burn (Edit Text burn) | Rasterizing pages that carry Edit-Text edits so original glyphs become pixels | `origin: 'textedit'` tag → `burnTextEditedPages`; `rasterize.finishExportWithBurn` (`rasterize.ts:208`) |
| Flatten | Baking source `/Annots` (or form fields) into page content on export | `flattenSourceAnnotations` (`flatten.ts:183`); toggles `ExportToolbar.tsx:31-36` |
| True redaction | Glyph-destroying redaction (content-stream surgery); vs Whiteout, which only paints opaque rects over content | `applyTrueRedaction` (`redact.ts:1353`; "REMOVES every glyph", `redact.ts:3-7`) vs `WhiteoutAnnotation` |
| Whiteout | Opaque white rect annotation; content beneath remains in file | `WhiteoutAnnotation` (`types.ts`); painted z-bottom |
| Searchable OCR | Invisible text layer at word positions over scanned pages | `buildSearchableOcrPdf`, text render mode 3 (`ocrLayer.ts:3-7,65`) |
| OCR consent boundary | Nothing implicit: no prefetch of un-downloaded languages, no auto-recognition, no auto-download of results | `ocrPrefetch.ts:11-24`; ADR-0003 |
| PDF/A preflight | Archival-compliance check (metadata, XMP, encryption prohibition) | `runPdfAPreflight` (`office/preflight.ts:21`) |
| Bates numbers | Sequential legal stamps applied losslessly on export | BatesModal → `bates` config (`ProtectModals.tsx:96`) |
| Session | The autosaved working state (incl. document bytes) in IndexedDB | zustand persist `pdfedito-session` (`storeCore.ts:50`); legacy `pdfedito`/`workingState` (`storage.ts:9-11`) |
| Recovery banner | Post-reload "Restore work" affordance | `RecoveryBanner` (`PdfEditorApp.tsx:428,520-526`) |
| Attachments | Document-level embedded files re-embedded on export; signature-gated when digitally signed | `AttachmentRecord[]`; `applyAttachmentsToDoc`; `hasDigitalSignatures` (`attachments.ts:401`) |
| Exported state vs live document | Derived exports MUST start from the exported (redacted/edited) bytes, never the live doc or raw source | `getExportedStateBytes` gate (`exportActions.ts:313-370`) |
| pendingModal | Modal id deferred until a file-open completes; deliberately not persisted | `appState.ts:111-114`; consumed `store.ts:318-319` |
| Audit trail | 250-entry in-memory diagnostics ring; local-only | `audit.ts:2,6`; Settings → Bug & Crash Capture |
| Commit | One user-visible action batch = one undo step | `commit()` (`storeCore.ts:300-315`) |
| Display space | Annotation coordinate space: top-left origin, y-down, 72 dpi | `types.ts:8-10`; conversions via `geometry.ts` |
| pageIndex vs originalIndex | Mutable current position vs immutable source position | `types.ts:14-15` |
| Scanned verdict | Per-file detection that a PDF is image-only | `isPageScanned` (`textEdit.ts:598`); `scannedForRef` keying |
| Metric-clone fonts | 18 bundled TTFs matching commercial font metrics | `public/fonts/`; ADR-0005 |
| Vendored assets | Self-hosted pdfjs/ocr/fonts runtime assets (sha256-manifested) | `public/{pdfjs,ocr,fonts}`; `docs/asset-integrity.json` |
| Worker latch | Permanent per-session disable of a worker after fatal/timeout | `exportOpsClient.ts:148-161` |
| No-repeats policy | Exactly one visible entry point per action across hero/grid/toolbars | `WelcomeScreen.tsx:5-8`; Task 66 dedup |
