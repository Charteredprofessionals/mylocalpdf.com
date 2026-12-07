---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---

# PRD — PdfEditor (code-derived)

Supersedes the historical `docs/PRD.md` (desktop-era intent, stale). Feature matrix from the shipped surface. `[FACT]` code locations; `[INFERRED]` user stories.

## 1. Personas & permission matrix

`[INFERRED]` Personas: (P1) privacy-conscious individual editing personal documents; (P2) legal/professional user needing redaction, Bates numbers, encryption, PDF/A; (P3) casual converter (formats, compress, merge/split).

`[FACT]` **Permission matrix is N/A by design** — there is no auth, no roles, no multi-user model (ADR-0001). Every visitor has identical capability; the only gating is file-level PDF passwords (`passwordGate` state, `appState.ts:164`; `documentActions.ts:68-73`). Document-owner permissions (printing/copying) are set as part of Protect (`AdvancedModals.tsx:352-370`).

## 2. Implemented feature matrix

| Feature | Inferred user story | Code location | Feature flag | Status |
|---|---|---|---|---|
| Open local files (PDF + 15+ types auto-convert) | "I open any document without uploading it" | `fileAccept.ts:10-15`; `documentActions.ts:40-94`; `convert.ts:612` | none | Implemented |
| Create blank PDF | "I start a new document" | `createBlank` (`documentActions.ts:117`) | none | Implemented |
| 12 Quick Tools | "One click to the right tool" | `WelcomeScreen.tsx:120-192` (cards → modal ids) | none | Implemented |
| View: zoom/fit/themes/single/continuous | "I read comfortably" | `ViewToolbar.tsx`; zoom clamp `store.ts:203` | none | Implemented |
| Add text / Edit existing text | "I fix a typo in place" | `useTextTools.ts`; `textEdit.ts:115,358`; burn `pdfExporter.ts:794-814` | none | Implemented |
| Shapes, ink pen/highlighter/eraser | "I draw and mark up" | `useShapeTools.ts`, `useInkTools.ts`, `ink.ts:20` | none | Implemented |
| Annotations: sticky/callout/markup/stamp/image/link/form fields | "I annotate like Acrobat" | `AnnotateToolbar.tsx:36-146`; `properties/*` | none | Implemented |
| Whiteout vs true redaction | "I permanently remove text" | `redact.ts:1353`; `redact.ts:3-7` | none | Implemented |
| Image replace | "I swap a scanned photo in place" | `imageReplace.ts:259,414` | none | Implemented |
| Crop (interactive + margins, this-page/all-pages) | "I trim pages" | `useCropTool.ts`; `pageActions.ts:312` | none | Implemented |
| Organize: reorder/rotate/delete/insert | "I fix page order" | `ThumbnailSidebar.tsx`; `pageActions.ts:56-145` | none | Implemented |
| Merge / split / extract ranges | "I combine or break documents" | `mergePdfBytes` (`pdfExporter.ts:1221`); `extractPagesBytes` (`:1271`); split modes `AdvancedModals.tsx:48-50` | none | Implemented |
| Compress presets (extreme/balanced/quality + lossless, color/gray/bw) | "I shrink files" | `AdvancedModals.tsx:212-221`; `rasterize.ts:103` | none | Implemented |
| Watermark / Bates / header & footer | "I stamp documents" | configs `appState.ts:138-145`; modals `ProtectModals.tsx` | none | Implemented |
| Forms + links (create/edit AcroForm) | "I fill and build forms" | `FormFieldAnnotation`; `FormAndLink.tsx` | none | Implemented |
| Signature (draw/type/upload) | "I sign" | `SignatureModal.tsx:3,143-146` | none | Implemented |
| Protect: AES-256 password + permissions | "I lock my file" | `protect.ts:29-88`; `AdvancedModals.tsx:406-410` | none | Implemented |
| Rebuild decrypted (raster fallback for encrypted sources) | "I edit a password file I can open" | `exportActions.ts:278-306` | none | Implemented |
| OCR: searchable layer, 27 langs (eng bundled) | "I make scans searchable" | `ocrRecognize.ts:356`; `ocrLayer.ts:65`; `ocrLangs.ts:31,53` | none | Implemented |
| Conversions: PDF→DOCX/EPUB/TXT/MD/RTF/images; DOCX→PDF | "I change formats" | `office/pdfToDocx.ts:256`, `pdfToEpub.ts:228`; `exportActions.ts:152-247,485,536` | none | Implemented |
| PDF/A preflight | "I check archival compliance" | `office/preflight.ts:21`; `exportActions.ts:580-601` | none | Implemented |
| Attachments (embedded files, signature gate) | "I manage embedded files safely" | `attachments.ts`; `AttachmentsDrawer.tsx` | none | Implemented |
| Session autosave + restore | "I never lose work on reload" | `storeCore.ts:50,82-134`; `documentActions.ts:169-229` | none | Implemented |
| Exports honor edits + redaction everywhere | "Derived outputs can never leak redacted content" | `getExportedStateBytes` (`exportActions.ts:313-370`) | none | Implemented (v3.19.0) |
| Undo/redo | "I make mistakes safely" | `historyManager.ts:316-338` (100/64 MB) | none | Implemented |
| Keyboard shortcuts + a11y | "I work without a mouse" | `PdfEditorApp.tsx:165-279`; WCAG program (Task 64) | none | Partial (screen-reader walkthrough manual-only, `testing.md:48`) |
| Ads (public surface only) | (monetization) | `AdsBanner.tsx:29-106` | `NEXT_PUBLIC_ADSENSE_CLIENT`/`_SLOT` build-time | Implemented (dormant until env set) |

## 3. Out of scope (evidenced)

`[FACT]` Legacy binary office formats and tif/heic opens ("never faked", `convert.ts:12-13,4-7`); cloud storage/accounts; real-time collaboration; mobile-native apps; server-side anything (ADR-0001). `[FACT]` Perfect math layout in DOCX→PDF is out of scope ("Perfect math layout is OUT of scope", `docxOmml.ts:2`).
