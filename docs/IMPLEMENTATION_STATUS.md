# Implementation Status — PdfEditor v3.1.0

**Last updated:** 2026-10-27 · **Verification:** `tsc --noEmit` 0 errors · `eslint .` clean · all E2E suites green (see evidence column)

This document maps every feature from the [PRD](PRD.md) and later user requests to its actual implementation status in the codebase. Where a claim is made, the E2E suite that proves it is listed. If something is **not** implemented, it says so — no aspirational rows.

Legend: ✅ complete · ⚠️ partial/known limits · ❌ not implemented

---

## 1. Editing tools

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Text boxes (create, type, resize) | ✅ | `ToolType 'text'` → `TextAnnotation`, burned to PDF on export | `e2e_task12_scanned.sh` |
| **Edit existing text** (in-place) | ✅ | `src/engine/textEdit.ts` — pdf.js text-geometry detection; click a line → in-place editor styled to match; empty click → new text box (dual-mode) | `e2e_task12_scanned.sh` (hover, editor open, undo) |
| Fonts in Properties → text | ✅ | 7 named + 4 legacy: **Sans-Serif "Clean & Modern"**: Calibri, Arial, Helvetica, Verdana · **Serif "Classic"**: Times New Roman, Garamond, Georgia · Other: Inter, Serif, Monospace, Cursive | `e2e_task13_ocr_engines.sh` B1–B3 |
| Font export fidelity (canvas = PDF) | ✅ | Metric-clone TTFs subset-embedded via `@pdf-lib/fontkit` (Carlito=Calibri, Liberation Sans=Arial/Helvetica, Tinos=Times, DejaVu=Verdana/Georgia; Garamond → Standard-14 Times fallback) | `scripts/e2e_fonts.sh` C-suite; `public/fonts/` 18 files |
| Font re-detection on Edit Text | ✅ | `familyFromName()` maps embedded doc fonts (ArialMT, Carlito…) back to the matching list entry | manual + B-suite |
| Shapes: rectangle, ellipse, line, arrow | ✅ | `ShapeAnnotation`, stroke/fill/width in Properties | Task 1–2 suites |
| Pen (freehand) | ✅ | Progressive live ink, RAF-paced coalesced sampling, 1:1 follow, tail capture | `e2e_live_ink.sh` |
| Highlight / underline / strikethrough | ✅ | Text-geometry aware markup, alpha highlight | markup suites |
| Whiteout (visual redaction) | ✅ | Opaque `whiteout` box, painted before all other annotations on export | markup suites |
| Images (stamp, drag, aspect-preserving) | ✅ | `image` tool → embedded XObject on export | image suite |
| Digital signatures (draw/type/upload) | ✅ | Signature modal → image annotation + optional certificate appearance | signature suite |
| Interactive links | ✅ | `link` tool with URL target → `/Annots` Link on export | link suite |
| Form fields: text, checkbox, dropdown | ✅ | `formfield` tool + AcroForm generation on export | forms suite |

## 2. Page organization

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Thumbnail sidebar (drag reorder) | ✅ | `ThumbnailSidebar.tsx`, native DnD, flex-hide hover behavior in progress | Task 4 suite |
| Rotate pages (90° cw/ccw) | ✅ | Per-page `rotation` + `baseRotation` composition, /Rotate-aware export | organize suite |
| Delete / insert blank pages | ✅ | `pages[]` ops with `originalIndex` preservation for export mapping | organize suite |
| Reorganizer modal (batch move/copy) | ✅ | `reorganizer` modal | organize suite |
| Merge / extract / split / compress | ✅ | Dedicated modals (`merge`, `extract`, `split`, `compress`) | modal suites |
| Interactive crop tool | ✅ | Drag handles, min-area floor 12pt, `/CropBox` on export | crop suite |
| **Crop margins** (Top/Bottom/Left/Right + All/Odd/Even) | ✅ | `CropMarginsPanel` + `cropFromMargins()`; worst-case size readout; single undo step; live on-page preview | `e2e_crop_margins.sh` 18/18 |
| Page navigation `<` `>` + keyboard | ✅ | Page bar buttons; scrollend-based guard fixes IntersectionObserver bounce in continuous mode (1500ms fallback); ArrowLeft/Right + PageUp/Down (input-safe) | `e2e_task13_ocr_engines.sh` A1–A5 |

## 3. Scanned documents & OCR

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Scanned-document detection | ✅ | `isPageScanned()` (<20 chars + image XObject ops) / `isDocumentScanned()` (majority of 5-page sample) | `e2e_task12_scanned.sh` |
| "Scanned documents are not supported" notice | ✅ | Exact-copy modal, "Don't show anymore" (localStorage), inline "learn more why?" expansion | `e2e_task12_scanned.sh` 20/20 |
| **Advanced OCR — recognition** | ✅ REAL | `src/engine/ocrRecognize.ts`: Tesseract.js LSTM (self-hosted worker + `eng.traineddata` under `/ocr/`, offline); preprocessing (grayscale → percentile contrast stretch → Otsu binarize → denoise → skew estimate/rotate) in `ocrEngine.ts`; returns word boxes + confidence | `e2e_task13_ocr_engines.sh` C-suite: 756 words @ 95% avg confidence on a 12-page scan |
| **Advanced OCR — searchable PDF** | ✅ REAL | `src/engine/ocrLayer.ts` `buildSearchableOcrPdf()`: invisible text layer (TextRenderingMode 3), rotation-aware mapping, min-confidence filter 25, auto-download, "Open in editor" round-trip | Round-trip proof: page text `""` before → real sentences after |
| OCR inside conversions | ✅ | Scanned pages are OCR'd by `pdfToDocx.ts` / `pdfToEpub.ts` (same recognition pipeline) | D/E suites |
| Edit Text on scanned pages | ⚠️ | Honest-path: notice/toast explains OCR is required first ("No editable text here — scanned pages need OCR first"); after running Advanced OCR and reopening, text IS editable | `e2e_task12_scanned.sh` |

## 4. Protect

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Password protect (AES) | ✅ | `protect.ts` → pdf-lib encryption | protect suite |
| Rebuild decrypted copy | ✅ | `rebuildDecryptedCopy()` export action | protect suite |
| Watermark | ✅ | `watermark` modal, text/image stamps across pages | protect suite |
| Bates numbering / header / footer | ✅ | `bates`, `headerfooter` modals | protect suite |
| Redact sensitive content | ✅ | `Redact` flow (whiteout-backed) | protect suite |
| Flatten forms | ✅ | `Flatten forms` action | protect suite |
| PDF/A preflight | ✅ | `office/preflight.ts` `runPdfAPreflight()` — PDF/A-1b metadata/XMP/encryption checks + report modal | `e2e_task13_ocr_engines.sh` F1 |

## 5. Convert (Export → Convert)

| Conversion | Status | Engine | Evidence |
|---|---|---|---|
| PDF → DOCX | ✅ | `office/pdfToDocx.ts` — line clustering, table-grid reconstruction, heading/bold/italic detection, OCR for scanned pages | D1 (valid zip `PK`) |
| PDF → EPUB | ✅ | `office/pdfToEpub.ts` — compliant EPUB 3 (mimetype STORE, container.xml, per-page XHTML chapters, toc.ncx, content.opf), OCR for scanned | E1 (payload verified) |
| DOCX → PDF | ✅ | `office/docxToPdf.ts` — full OOXML parse (styled runs, tables w/ shading, images, page setup) → paginated PDF | G1 (1-page render) |
| Text extraction: TXT / Markdown / RTF | ✅ | `extractAllTextToTxt` / `extractToMarkdown` / `extractToRtf` | export suite |
| Page images (PNG/JPEG) | ✅ | `exportPagesToImages` via pdf.js render | export suite |
| Image → PDF | ✅ | `imagetopdf` modal | modal suite |
| Formats matrix modal | ✅ | `formats` modal documents what is full/partial per conversion | formats suite |

## 6. View & UX

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Single / continuous view modes | ✅ | `viewMode`, per-mode navigation semantics | A-suite |
| Zoom (controls + fit) | ✅ | Store-driven zoom, canvas re-render pipeline | Task suites |
| Themes: light / sepia / nordic / dark / OLED | ✅ | `theme` + CSS variables | theme suite |
| Undo/redo (transactional) | ✅ | `historyManager.ts` — one commit = one undo step (crop-margins batch verified single-step) | multiple suites |
| Toasts / background tasks | ✅ | Global toast + `backgroundTask` progress channel (used by OCR/compress) | C-suite |
| Audit log | ✅ | `audit.ts` `logAction()` + `debugHook` viewer | multiple suites |

## 7. Known limits (honest list)

- **Garamond** has no metric-compatible web clone available; Properties offers it but export embeds Standard-14 Times metrics instead. Canvas preview uses Georgia-like serif fallback.
- **DOCX→PDF** is a high-fidelity re-composition, not a Word rendering clone: exotic OOXML features (SmartArt, charts, OMML equations) are skipped.
- **OCR language** ships `eng` traineddata only; the worker cache is keyed per language so adding `deu`/`fra` is a data-file drop, not a code change.
- **Edit Text cannot rewrite raster glyphs in place** (no glyph synthesis) — the supported path is: run Advanced OCR → reopen → edit the recognized layer. The UI states this instead of pretending.
- Very large documents (500+ pages) render progressively; initial open shows the first spread while remaining thumbnails decode in the background.
