---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# User Flows — PdfEditor

Step-by-step journeys mapped to code. **Compliance-critical flags**: flows touching redaction/encryption (F4, F6) are compliance-critical — their export gate is the redaction-bypass guarantee (`exportActions.ts:313-370`). **Revenue-critical flag**: the product is free-to-use with dormant ads; the only revenue surface is F0 (Welcome) via env-gated AdSense — F0 is revenue-critical by definition `[INFERRED]`.

## F0 — Land & choose (Welcome screen)

1. User lands on `/` → `PdfEditorApp` renders `WelcomeScreen` (no doc loaded, `PdfEditorApp.tsx:436`).
2. Hero: Open (`onPickFile` → hidden input, `WelcomeScreen.tsx:101`), Create Blank (`:104-111`), Image→PDF modal (`:112-114`), Supported formats (`:115-116`).
3. Quick Tools: 13 cards (`:132-199`) — headless tools (Merge) open their modal directly; document-bound cards call `pickFor` → shared picker (`:57,215`).
4. Recents LRU (names only — "Browsers cannot reopen files by path", `:243`).
5. Ads banner — the single ad surface (`:258`).
6. A file dropped ANYWHERE in the window (rail, header, margins) routes through `store.openFile` — the window-level drop handler is installed for every stage (v3.21.0 fix; drops were previously swallowed outside `.welcome-screen` and the tab navigated away).

## F1 — Open a document

1. Drop or pick → `store.openFile(file)` (`:74-75`); non-PDF → `convertFileToPdfBytes` → `openBytes` (`documentActions.ts:51-56`).
2. `openBytes`: load via pdf.js `loadDocument` (`store.ts:267-320`; `pdfRenderer.ts:41`); encrypted → `passwordGate` + password modal (`documentActions.ts:68-73`).
3. Scanned doc → `scanned` modal + OCR handoff (`ScannedNotice.tsx:76-79`); engine warms on idle (`ocrPrefetch.ts:77`).
4. Failure paths clear `pendingModal` honestly (`documentActions.ts:47,58,77`).

## F2 — Quick Tool (document-bound)

1. Card → `pickFor(modal)` (`WelcomeScreen.tsx:57`) → picker input fires → onChange `store.openFileThen(file, modal)` (`:215`).
2. `set({ pendingModal: modal })` then open proceeds (`documentActions.ts:88-91`).
3. After load: `modal = pendingModal` consumed (`store.ts:318-319`) — tool dialog is already open when the editor appears.
4. Proven end-to-end by `e2e_task66_quicktools.sh` (DataTransfer synthetic pick → editor + modal).

## F3 — Edit (annotations, text, pages)

1. Section switching via `ActivityRail` (`types.ts:71-78`); tools via toolbar buttons.
2. Annotation edits commit through `commit()` (one undo step, `storeCore.ts:300-315`); live drafts excluded (`cropMarginsPreview` pattern).
3. Edit Text: locate → editor → commit tags covers+text `origin:'textedit'`; consecutive-line flush before hit-testing (`e2e_textedit_flush.sh` contract).
4. Autosave persists continuously (350 ms debounce + pagehide, `storeCore.ts:85,126-134`); reload offers RecoveryBanner (`PdfEditorApp.tsx:520-526`).

## F4 — Redact / Protect (COMPLIANCE-CRITICAL)

1. Redact tool → black boxes → export runs `applyTrueRedaction` (fail-closed: page failure aborts export, `redact.ts:1348-1351`); stats ride `redactStats` frame.
2. Protect modal: user pw ≥8 + optional distinct owner pw (S-04, `AdvancedModals.tsx:462-477`) → `encryptPdfBytes` AES-256 (`protect.ts:29-88`) → auto-download; encrypted session kept on restore with honest toast (`documentActions.ts:216-224`).
3. Every derived-format export (OCR/text/office/images/compress) passes the exported-state gate — "NEVER fall back to raw bytes" (`exportActions.ts:317-323`).
4. Encrypted SOURCE carve-outs (documented): Unlock rebuild (`exportActions.ts:278-306`), encrypted-source compress rasterize (`AdvancedModals.tsx:300-315`).

## F4b — DSC digital signing (compliance-relevant)

1. Protect tab "DSC" button or welcome DSC card → `dsc` modal (`ProtectToolbar.tsx:38`; card `WelcomeScreen.tsx:184-187`).
2. Pick `.p12/.pfx` + export password → in-memory PKCS#12 parse + MAC verify → identity panel (friendly name / issuer / validity; audit `dsc-identity-loaded`, `DscModal.tsx:188`).
3. Placement: pre-placed unsigned AcroForm signature fields render as dashed outlines and can be clicked (single-unsigned-field forms preselect automatically — MCA/ROC pattern); "Draw a signature area" allows drag/move/resize on the rendered page (viewport↔PDF-point mapping, rotation-safe); "Automatic" keeps the corner preset.
4. Reason (Adobe-standard list), designation, location, contact → Sign → `sign/` engine emits rewrite or incremental (Acrobat-parity) revision with ByteRange embedding + visible stamp; audit `dsc-sign` (`DscModal.tsx:350`); download `<name>-signed.pdf`.
5. Sequential multi-signer: re-open the signed file and sign again — the engine appends a true incremental revision (`sign/incremental.ts`), every earlier signature stays cryptographically valid (verified by pdfsig/NSS, `scripts/test_sign_pdf.mjs`). The password/identity never persist (invariants #20; `data-privacy-and-compliance.md` §1).

## F4c — Page-spec composition (v3.20.0)

1. Extract/Split/Compress "Pages" field → `parsePageSpec` (`pageSpec.ts:75`) — output order = typed order: `3,1` extracts in that order, `5-1` reverses, `#` = last, `1,3...` = arithmetic step, `0` = blank page materialized from the nearest real neighbor.
2. Invalid specs toast loudly (no download); Compress Custom level exposes the dpi ladder (72–600) + 1–10 image quality with the same honesty rules.

## F5 — OCR

1. Scanned notice → "Run Advanced OCR now" (`ScannedNotice.tsx:76-79`) or Advanced OCR modal.
2. Optional language download (jsDelivr, one-time, IDB-cached; nothing implicit, `ocrLangs.ts:44-47`).
3. `performPageOcr` (watchdog 120–300 s + 60 s caller deadline, `ocrRecognize.ts:242,253-266`) → word boxes mapped through deskew/downscale inverse (`invariants-and-gotchas` #16).
4. `buildSearchableOcrPdf` invisible layer → auto-download `{base}-searchable.pdf` (`ProtectModals.tsx:558-565`).

## F6 — Export / save

1. Ctrl+S / app-bar Save → `savePdfNow` flushes editors → `exportModifiedPdf` (worker-first) → auto-download with filename pattern (`storage.ts:245`; pattern validated `isValidFilenamePattern` `:261`).
2. Edit-Text pages: worker returns `pendingBurn` → main-thread `finishExportWithBurn` (fail-open, `rasterize.ts:208`); attachments ride the payload (X-02 fix).
3. Derived formats via Export toolbar dropdown (TXT/MD/RTF/DOCX/EPUB/images/PDF-A) — all through the exported-state gate.

## F7 — Session restore

1. Reload → persist middleware rehydrates IDB `pdfedito-session` (`storeCore.ts:50`).
2. `restoreSession` normalizes + clamps through trust boundaries (`documentActions.ts:169-229`); pdf.js prevDoc destroyed (M-04 `:212-213`).
3. Hard failure → crash row + clear + honest toast (`:225-228`).
