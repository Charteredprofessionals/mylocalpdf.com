# Changelog — PdfEditor

All notable changes are logged here (newest first). Each entry corresponds to a work-log task in `/home/z/my-project/worklog.md` with full E2E detail.

## [3.1.0] — 2026-10-27

### Fonts (Properties → text)
- Added 7 named fonts in two groups — **Sans-Serif / Clean & Modern**: Calibri, Arial, Helvetica, Verdana; **Serif / Classic**: Times New Roman, Garamond, Georgia — plus the legacy Other group (Inter, Serif, Monospace, Cursive).
- True PDF export fidelity: metric-clone TTFs (18 files, 8.2 MB) subset-embedded through `@pdf-lib/fontkit`; canvas preview and exported text now match 1:1.
- Edit Text re-detects document fonts (e.g. `ArialMT`, `Carlito`) and keeps the same family when editing.
- Grouped `optgroup` dropdown; cross-OS `@font-face` preview rules.

### Advanced OCR — real implementation
- New recognition pipeline: `ocrRecognize.ts` (Tesseract.js LSTM, self-hosted offline worker + `eng` traineddata, per-language worker cache) + `ocrEngine.ts` (grayscale → contrast stretch → Otsu → denoise → de-skew preprocessing).
- New searchable-PDF builder: `ocrLayer.ts` `buildSearchableOcrPdf()` — invisible text layer, rotation-aware, confidence-filtered; Advanced OCR modal (scope current/all, progress, auto-download, "Open in editor").
- Scanned-document notice now offers "Run Advanced OCR now" directly.
- OCR integrated into converters: scanned pages inside PDF→DOCX and PDF→EPUB are recognized, not skipped.
- E2E: 756 words @ 95% avg confidence on a 12-page degraded scan; round-trip proves `""` → real selectable text.

### Reference engines (from `engine.rar`) integrated
- `office/pdfToDocx.ts` — PDF→DOCX with line clustering, table-grid reconstruction, heading/bold/italic, OCR for scanned pages.
- `office/pdfToEpub.ts` — compliant EPUB 3 (STORE mimetype, container.xml, per-page XHTML chapters, toc.ncx, content.opf), OCR for scanned pages.
- `office/docxToPdf.ts` — full OOXML parse (styled runs, tables with shading/images, page setup) → paginated PDF; replaces the old plain-text DOCX route.
- `office/preflight.ts` — PDF/A-1b preflight checks + report modal.
- Export → Convert menu: Word, EPUB, Preflight entries; Formats matrix updated.

### Page navigation fixes
- Fixed continuous-view race where IntersectionObserver could bounce `currentPageIndex` mid-scroll (scrollend-based guard, 1500 ms fallback).
- Added keyboard navigation: ArrowLeft/Right, PageUp/Down — guarded against text-input focus.

### E2E & tooling
- `scripts/e2e_task13_ocr_engines.sh` — 17/17: navigation (A1–A5), fonts (B1–B3), OCR engine + searchable layer (C1–C3), DOCX/EPUB/preflight/DOCX→PDF (D1/E1/F1/G1), zero page errors (H1).
- `debugHook.ts` additions: `audit`, `debugAdvancedOcr`, `debugConvertDocx`, `debugConvertEpub`, `debugPreflight`, `debugDocxToPdf`, `debugPageText`.

## [3.0.x] — earlier tasks (summary)

- **Scanned-documents notice (Task 12)**: Sejda-parity modal with exact copy, "Don't show anymore" persistence, inline "learn more why?" expansion; per-file detection (majority of 5-page sample, immune to image covers); dual-mode Text tool (click line → in-place edit, empty click → new box); zoom-guard toast; OCR-aware no-hit toast; locate-mode dashed outlines. 20/20 E2E.
- **Crop margins (Task 9)**: margins-based crop with All/Odd/Even scope, live on-page + schematic preview, worst-case result readout, degenerate-crop guard, single-step undo, `/CropBox` export verified. 18/18 E2E.
- **Live ink (Task 8)**: RAF-paced progressive pen/highlighter with coalesced-event sampling and tail capture.
- **Core editor (Tasks 1–8)**: text/shape/markup/whiteout/image/signature/link/form tools, page organize (rotate/insert/delete/reorder/merge/extract/split/compress), password protect + decrypt, watermark, Bates, header/footer, redact, flatten, themes, single/continuous view, transactional undo/redo, audit log, export suite (PDF, page images, TXT/MD/RTF).
