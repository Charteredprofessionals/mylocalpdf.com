---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---

# User Flows — PdfEditor

Step-by-step journeys mapped to code. **Compliance-critical flags**: flows touching redaction/encryption (F4, F6) are compliance-critical — their export gate is the redaction-bypass guarantee (`exportActions.ts:313-370`). **Revenue-critical flag**: the product is free-to-use with dormant ads; the only revenue surface is F0 (Welcome) via env-gated AdSense — F0 is revenue-critical by definition `[INFERRED]`.

## F0 — Land & choose (Welcome screen)

1. User lands on `/` → `PdfEditorApp` renders `WelcomeScreen` (no doc loaded, `PdfEditorApp.tsx:429-430`).
2. Hero: Open (`onPickFile` → hidden input, `WelcomeScreen.tsx:99-100`), Create Blank (`:106-109`), Image→PDF modal (`:111-112`), Supported formats (`:114-115`).
3. Quick Tools: 12 cards (`:120-192`) — headless tools (Merge) open their modal directly; document-bound cards call `pickFor` → shared picker (`:56-59,208`).
4. Recents LRU (names only — "Browsers cannot reopen files by path", `:236`).
5. Ads banner — the single ad surface (`:249-251`).

## F1 — Open a document

1. Drop or pick → `store.openFile(file)` (`:74-75`); non-PDF → `convertFileToPdfBytes` → `openBytes` (`documentActions.ts:51-56`).
2. `openBytes`: load via pdf.js `loadDocument` (`store.ts:267-320`; `pdfRenderer.ts:41`); encrypted → `passwordGate` + password modal (`documentActions.ts:68-73`).
3. Scanned doc → `scanned` modal + OCR handoff (`ScannedNotice.tsx:76-79`); engine warms on idle (`ocrPrefetch.ts:77`).
4. Failure paths clear `pendingModal` honestly (`documentActions.ts:47,58,77`).

## F2 — Quick Tool (document-bound)

1. Card → `pickFor(modal)` (`WelcomeScreen.tsx:56-59`) → picker input fires → onChange `store.openFileThen(file, modal)` (`:202-211`).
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
2. Protect modal: user pw ≥8 + optional distinct owner pw (S-04, `AdvancedModals.tsx:352-370`) → `encryptPdfBytes` AES-256 (`protect.ts:29-88`) → auto-download; encrypted session kept on restore with honest toast (`documentActions.ts:216-224`).
3. Every derived-format export (OCR/text/office/images/compress) passes the exported-state gate — "NEVER fall back to raw bytes" (`exportActions.ts:317-323`).
4. Encrypted SOURCE carve-outs (documented): Unlock rebuild (`exportActions.ts:278-306`), encrypted-source compress rasterize (`AdvancedModals.tsx:253-269`).

## F5 — OCR

1. Scanned notice → "Run Advanced OCR now" (`ScannedNotice.tsx:76-79`) or Advanced OCR modal.
2. Optional language download (jsDelivr, one-time, IDB-cached; nothing implicit, `ocrLangs.ts:44-47`).
3. `performPageOcr` (watchdog 120–300 s + 60 s caller deadline, `ocrRecognize.ts:242,253-266`) → word boxes mapped through deskew/downscale inverse (`invariants-and-gotchas` #16).
4. `buildSearchableOcrPdf` invisible layer → auto-download `{base}-searchable.pdf` (`ProtectModals.tsx:558-565`).

## F6 — Export / save

1. Ctrl+S / app-bar Save → `savePdfNow` flushes editors → `exportModifiedPdf` (worker-first) → auto-download with filename pattern (`storage.ts:191`; pattern validated `isValidFilenamePattern`).
2. Edit-Text pages: worker returns `pendingBurn` → main-thread `finishExportWithBurn` (fail-open, `rasterize.ts:208`); attachments ride the payload (X-02 fix).
3. Derived formats via Export toolbar dropdown (TXT/MD/RTF/DOCX/EPUB/images/PDF-A) — all through the exported-state gate.

## F7 — Session restore

1. Reload → persist middleware rehydrates IDB `pdfedito-session` (`storeCore.ts:50`).
2. `restoreSession` normalizes + clamps through trust boundaries (`documentActions.ts:169-229`); pdf.js prevDoc destroyed (M-04 `:212-213`).
3. Hard failure → crash row + clear + honest toast (`:225-228`).
