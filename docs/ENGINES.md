# Reference Engines — PdfEditor v3.1.0

This document describes the **real processing engines** behind OCR and format conversion. These are not stubs: each engine parses input bytes, does actual recognition/transformation, and produces verifiable output files. All engines run **fully client-side** (WASM/JS in the tab) — no server round-trip.

---

## 1. Advanced OCR (Protect → Advanced OCR; also used by converters)

### Pipeline overview

```
page render (pdf.js → canvas, renderWidth 1600)
      │
      ▼
preprocess (src/engine/ocrEngine.ts)
  grayscaleFromRgba()            RGBA → 8-bit gray
  percentileLowHigh() + stretchContrastInto()   robust contrast stretch
  otsuThreshold() + binarizeInto()              global binarization
  denoiseBinaryInto()            salt/pepper cleanup
  estimateSkewAngle() + rotateCanvas()          de-skew (≤12°)
      │
      ▼
recognize (src/engine/ocrRecognize.ts → performPageOcr)
  Tesseract.js worker, LSTM_ONLY mode
  self-hosted: /ocr/worker + /ocr/eng.traineddata  (offline)
  blocks-traversal → word items { str, x, y, w, h, fontSize, isBold, isItalic, confidence }
  px → pt mapping via render scale; reading-order sort
      │
      ▼
burn text layer (src/engine/ocrLayer.ts → buildSearchableOcrPdf)
  pdf-lib content-stream operators, SetTextRenderingMode = 3 (invisible)
  rotation-aware displayPointToUser() mapping
  min-confidence filter (default 25) drops garbage words
      │
      ▼
searchable PDF (same visual, real text underneath) → auto-download / "Open in editor"
```

### Key API

```ts
// src/engine/ocrRecognize.ts
performPageOcr(canvas, pageIndex, scale = 2, onProgress?, lang = 'eng', enhance = true)
  → Promise<OcrPageResult>            // words + stats + timings

getOcrWorker(lang) / terminateOcrWorker(lang?)   // per-language singleton worker cache

// src/engine/ocrLayer.ts
buildSearchableOcrPdf(sourceBytes, pdfDoc, pageInfos, opts?)
  → Promise<SearchableOcrResult>      // bytes + per-page stats { words, avgConf }
```

### Options (`SearchableOcrOptions`)

| Option | Default | Meaning |
|---|---|---|
| `scope` | `'all'` | `'all'` pages or `'current'` |
| `lang` | `'eng'` | Tesseract language key; workers are cached per language |
| `renderWidth` | `1600` | Raster width used for recognition (accuracy/perf tradeoff) |
| `minConfidence` | `25` | Words below this confidence are not burned into the layer |
| `onProgress` | — | `(fraction, statusText)` for the modal progress bar |

### Measured performance (E2E, degraded 12-page scan)

- 756 words recognized, **95% average confidence**
- Output layer ~26 KB; round-trip reopen shows real selectable text where the input had **zero** characters

### Editing scanned documents (honest path)

Raster glyph pixels cannot be rewritten in place — no editor can synthesize the original font from pixels. The supported flow is: **Advanced OCR → searchable PDF → "Open in editor" → Edit Text works on the recognized layer.** The ScannedNotice and Edit-Text toasts state this explicitly instead of failing silently.

---

## 2. Office conversion engines (`src/engine/office/`)

### 2.1 PDF → DOCX (`pdfToDocx.ts`)

```ts
convertPdfToDocx(sourceBytes, opts) → Promise<Blob>   // valid .docx (OOXML zip)
```

- **Text model**: pdf.js text geometry → line clustering (y-proximity + column detection) → paragraph merge.
- **Tables**: grid reconstruction from intersecting text bands; emitted as real `<w:tbl>` elements.
- **Styling**: heading detection by font size bands; bold/italic from font name mapping; alignment inference.
- **Scanned pages**: routed through the OCR pipeline (section 1) so image-only pages still yield editable paragraphs.
- Output: standards-conformant OOXML package (`[Content_Types].xml`, `word/document.xml`, styles) — opens in Word/LibreOffice/Google Docs.

### 2.2 PDF → EPUB (`pdfToEpub.ts`)

```ts
convertPdfToEpub(sourceBytes, opts) → Promise<Blob>   // EPUB 3
```

- **Compliant container**: `mimetype` stored **uncompressed first entry** (STORE), `META-INF/container.xml`, `OEBPS/content.opf`, `OEBPS/toc.ncx` + nav.
- **Chapters**: one XHTML file per source page (page number preserved in headings).
- **Images**: extracted XObjects embedded as chapter media when feasible.
- **Scanned pages**: OCR text extraction before XHTML assembly.
- Verified in E2E by payload inspection (container entries + mimetype compression method).

### 2.3 DOCX → PDF (`docxToPdf.ts`)

```ts
parseDocxDocument(bytes) → Promise<DocxModel>       // full OOXML parse
renderDocxModelToPdf(model) → Promise<Uint8Array>   // paginated PDF
```

- **Parses** (not regex-scrapes): document body XML → styled runs (rFonts, sz, b/i/u, color, highlight), numbering, tables (with cell shading + borders + spans), embedded images (rels + media), page setup (size/margins/orientation), headers/footers basics.
- **Paginates** with a real line-breaking layout engine: width-aware wrapping, paragraph spacing, keep rules, then renders via pdf-lib with font mapping to the embedded metric-clone set.
- **Limits**: SmartArt, charts and OMML equations are skipped (documented in `IMPLEMENTATION_STATUS.md` §7).

### 2.4 PDF/A preflight (`preflight.ts`)

```ts
runPdfAPreflight(pdfBytes) → Promise<PreflightReport>
```

- Checks PDF/A-1b conformance signals: OutputIntent presence, XMP metadata consistency, encryption absence, font embedding, transparency use.
- Report rendered in `PreflightModal` (Export → Preflight); surfaced for scripting via `window.__pdfeditPreflight`.

### 2.5 Shared helpers

- `winAnsi.ts` — `sanitizeForWinAnsi()` (strips glyphs Standard-14 can't encode), `hexToRgb01()`, `escapeXml()`.
- `render.ts` — `renderPageToCanvasEl()` shared rasterization used by OCR and converters.

---

## 3. Font engine (Properties → text ↔ PDF export)

| List entry | Embedded TTF (subset) | Source file |
|---|---|---|
| Calibri | Carlito | `public/fonts/Carlito-{Regular,Bold,Italic,BoldItalic}.ttf` |
| Arial | Liberation Sans | `public/fonts/LiberationSans-*.ttf` |
| Helvetica | Liberation Sans | (metric-compatible with Arial/Helvetica) |
| Verdana | DejaVu Sans | `public/fonts/DejaVuSans-*.ttf` |
| Times New Roman | Tinos | `public/fonts/Tinos-*.ttf` |
| Garamond | — Standard-14 Times fallback | (no metric clone shipped) |
| Georgia | DejaVu Serif | `public/fonts/DejaVuSerif-*.ttf` |

- `pdfExporter.ts` registers `@pdf-lib/fontkit`, caches `fetchTtf()` bytes, embeds with `{ subset: true }` — exported files carry only the used glyphs.
- `textEdit.ts familyFromName()` reverse-maps document-embedded font names (e.g. `ArialMT`, `Carlito`) onto the same list entries so Edit Text preserves fonts.
- `app.css` ships matching `@font-face` rules so the canvas preview is identical across operating systems.

---

## 4. Debug/E2E entry points

All engines are exercisable from the console (used by `scripts/e2e_task13_ocr_engines.sh`):

```js
const S = window.__pdfedit.store;          // app state
await window.__pdfedit.debugAdvancedOcr(); // run searchable-PDF OCR end-to-end
await window.__pdfedit.debugConvertDocx(); // PDF → DOCX, returns blob
await window.__pdfedit.debugConvertEpub(); // PDF → EPUB
await window.__pdfedit.debugDocxToPdf();   // DOCX → PDF
await window.__pdfedit.debugPreflight();   // PDF/A report → window.__pdfeditPreflight
await window.__pdfedit.debugPageText(n);   // extracted text of page n
await window.__pdfedit.debugExportFull();  // base64 of the exported PDF
```
