# Reference Engines — PdfEditor v3.3.0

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
- **Rich content (Task 28)**:
  - `docxChart.ts` — parses `c:chart`/`chartSpace` XML (bar/column/line/pie families) and re-draws the plot as HONEST vector pdf-lib graphics inside the reserved extent box (`drawChartVector`); axes + labels + series colors preserved.
  - `docxOmml.ts` — `linearizeOmml()` converts OMML equation trees to readable inline text (fractions `a/b`, superscripts `x²`, radicals `√(...)`); imperfect math layout, but the content is no longer dropped.
  - `docxSmartArt.ts` — extracts SmartArt diagram node texts (`extractSmartArtNodeTexts`) and draws labeled node boxes (`drawSmartArtVector`, `smartArtMinHeight` grows the node stack when needed).
- **Limits**: further exotic OOXML (themes, text effects, anchored floating objects) is still skipped (documented in `IMPLEMENTATION_STATUS.md` §7).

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
| Helvetica | Liberation Sans | (metric-compatible with Arial/Helvetica; also the SYSTEM-TEXT face — watermark, Bates, header/footer, sticky notes, stamps — since Task 89) |
| Verdana | DejaVu Sans (+Liberation italics) | `public/fonts/DejaVuSans-*.ttf` |
| Times New Roman | Tinos | `public/fonts/Tinos-*.ttf` |
| Georgia | DejaVu Serif (+Liberation Serif italics) | `public/fonts/DejaVuSerif-*.ttf` |
| Inter (default) | Inter | `public/fonts/Inter-{Regular,Bold,Italic,BoldItalic}.ttf` (Task 89) |
| Serif | Tinos | (same faces as Times New Roman — Task 89) |
| Monospace | Cousine | `public/fonts/Cousine-*.ttf` (Courier-metric clone — Task 89) |
| Handwriting | Comic Neue | `public/fonts/ComicNeue-*.ttf` (Task 89) |

EVERY dropdown family embeds a TrueType subset — no exported font is ever a viewer-substituted unembedded Standard-14 reference (Task 89; gate: `scripts/verify_font_export.ts` section B).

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
await window.__pdfedit.debugRasterize('bw'); // Compress image-PDF pipeline ('color'|'gray'|'bw'), base64 out
```

---

## 5. Annotation ink, geometry & rasterize (Task 28)

### 5.1 Ink (`ink.ts` + `perfect-freehand`)
- Solid Pen/Marker strokes render as filled variable-width outlines: `inkOutlinePath(points, options)` runs `perfect-freehand`'s `getStroke()` and returns bbox-relative SVG path data (`M` + quadratic midpoint pairs + `Z`). Pen: `thinning 0.45`, velocity-based `simulatePressure`, round caps. Marker: `thinning 0`, butt caps, no pressure.
- The annotation schema still stores raw sampled points — stylization happens at render time, so undo/restore/export never see pre-baked geometry.
- **Outline-true PDF export (Task 30)**: solid pen/marker strokes export through `inkOutlinePoints()` — the same `getStroke()` contour the canvas draws — instead of the old stylizeInk centerline. Every outline vertex is mapped to PDF user space with `displayPointToUser` and pre-flipped (y → −y), then anchored at (0,0) through `drawSvgPath`, whose internal `translate·scale(1,-1)` lands each vertex exactly; the mapping is affine and Béziers are affine-invariant, so the canvas's Q-midpoint path carries over 1:1 **at any page rotation** (pdf-lib emits the quadratics as reflected cubics `v`/`y`/`c`). Dashed/wavy styles, single-point taps and degenerate outlines keep the stylizeInk centerline export (canvas falls back the same way — `InkShapes`). Parity harness: `scripts/check_ink_outline.ts` (verify 5/15).

### 5.2 Revision cloud geometry (`geometry.ts`)
- `buildCloudArcs(vertices, bumpDensity = 1)` derives the closed bump ring from the polygon vertices (per-edge bump radius `clamp((len/6)/density, band)` with the 6–20 pt band SCALED by `1/density`, arcs bulging toward the centroid); each bump is two cubic Beziers split at the apex (≤0.009 pt error vs the true arc). `bumpDensity` (0.5–2.5, default 1) is the Task 29 denser/looser knob: dividing the target size AND scaling the clamp band keeps the effect consistent at every edge length; 1 reproduces the original sizing bit-exactly.
- `cloudPathData(vertices, origin, bumpDensity)` emits the SVG `d` string; the SAME display-space deltas feed pdf-lib `drawSvgPath` at export (y-down frame shared by SVG and the exporter's `scale(1,-1)` convention). `rotation > 0` falls back to the straight border polygon (see IMPLEMENTATION_STATUS §7). Legacy annotations without the field restore as 1.0 via `normalizeAnnotations`.

### 5.3 Rasterize color modes (`pdfExporter.rasterizeToPdfBytes`)
- `mode: 'color'` (default) embeds per-page JPEGs as before.
- `mode: 'gray'` / `'bw'` render raw pixels (`pdfRenderer.renderPageToImageData`), luma-convert (BT.601), and embed as **DeviceGray** XObjects: 8-bit samples or 1-bit MSB-packed rows (Otsu threshold), Flate-compressed via the browser's native `CompressionStream('deflate')` (raw-sample fallback where unsupported).
- Registered with `page.node.setXObject(PDFName.of(name), ref)` — NEVER `newXObject()`, which uniquifies the tag and leaves the `/Do` op dangling (caught by `e2e_compress_toolbar.sh`).

## 6. Export active-content sanitizer (`exportSanitize.ts`, Task 29)

- `sanitizePageActiveContent(doc, pageNode)` runs on EVERY page that enters an output document via `copyPages` — in `exportModifiedPdf` (before flatten + editor drawing), `mergePdfBytes` and `extractPagesBytes`. Rationale: `copyPages` deep-copies all page-reachable objects, so a hostile input PDF's annotation `/A` actions (`/JavaScript`, `/Launch`, any-scheme `/URI`), `/AA` triggers and media annots would otherwise ride into the saved file; the editor's own annotations were always allowlist-gated, source annotations were not (audit SEC-B1).
- Policy (fail-closed): page+annot `/AA` deleted; `/A` kept ONLY for `/URI` actions whose URI passes `isSafeLinkUrl` (http(s)/mailto) with `/Next` chains stripped; all other `/A` deleted; `/FileAttachment` `/Movie` `/RichMedia` `/Screen` `/Sound` annots removed; malformed entries dropped. Internal `/Dest` links untouched.
- Strip counts land in the audit log (`sanitize-actions … defused:N`). `PDFName.asString()` keeps the leading `/` — subtype comparisons must normalize (same gotcha as `flatten.ts`).
- Related hardening in the same pass: redaction executor O(1) array-depth tracking + 60k fail-closed cap (SEC-B2), OCR-lang CDN allowlist (SEC-A1), session-restore enum/URL coercion (SEC-A5/B5). Open items: tech-debt #19.

## 7. Decompression ceilings (`limits.ts`, Task 30 — closes tech-debt #18 / audit SEC-B4)

- Every zip-based parser (JSZip in `convert.ts unzipEntries` + `office/docxToPdf.ts`) now runs `assertZipTotal` once after `loadAsync` (sum of central-directory declared uncompressed sizes, read defensively via JSZip's internal `_data.uncompressedSize`) plus per-entry `assertDeclaredSize` before each decode — the central directory IS the lying-authority for zip bombs, and it is checked before any allocation.
- PDF stream decodes: `redact.ts`'s main content streams (async path) go through `inflateWithCeiling()` — native `DecompressionStream('deflate')` streaming read that aborts (reader cancelled) the moment accumulated output crosses `UNCOMPRESSED_CEIL_BYTES` (512 MB); `'deflate-raw'` retried once on header mismatch (never after a ceiling trip). Sync decode sites (`redact.ts` parseCMap + form XObjects, `imageReplace.ts`) keep pdf-lib's sync inflate followed by `assertActualSize` — the post-decode cap stops unbounded downstream processing (the SEC-B4 self-DoS); only the streaming path bounds the allocation spike itself (documented at each site).
- `DecompressionLimitError` carries a user-facing message and propagates through the existing catch machinery (verified end-to-end by the harness: a flate-bomb content stream fails redaction with the limit message; a decodable-but-refused form rethrows rather than silently skipping — an unredacted glyph leak would be worse).
- Exactly-at-ceiling passes (strict `>`); undefined declared sizes pass through (never guessed); corrupt flate keeps the byte-identical pre-existing failure path. Harness: `scripts/test_decompression_limits.ts` (verify 5/16).

## 8. Edit-Text paragraph blocks & anti-ghost excision (`textEdit.ts` + `pdfExporter.ts`, Task 42)

- **Paragraph clustering** (`clusterParagraphs`): extracted `TextLine`s sort y-then-x and merge into semantic `TextBlock`s (`kind: paragraph | list | heading`) under three rule families: (1) `isListItemStart` — `(1)`, `(a)`, `1.`, `A.`, romanettes, bullets always break; (2) `isHeadingOrShortKeyword` — ≤32 chars, all-caps or colon-terminated, AND visually isolated (centered / indented / <45% column width) — frames `AND`, `WHEREAS:`, titles as their own blocks; (3) adaptive leading — a rect-to-rect vertical gap > `max(5, fontSize × 0.7)` breaks (body leading 1-2pt never does), plus 45pt hanging-indent tolerance and >30% font-size jumps. Block rect = line-union + 2.5pt padding.
- **Block interaction**: `hitTestBlock(blocks, x, y)` returns the block whose padded rect contains the point AND the nearest line within it (horizontal-inside lines preferred) — clicks in the leading BETWEEN lines open the editor on the right line. `useTextTools` keeps `ensureBlocks` (blocks cached beside lines per `docEpoch:page:rotation`), renders `.edittext-block-box` locate frames + `.edittext-block-hover` (emerald `#10b981`/`#059669`, OpenAcro parity) and falls back to `hitTestLine` when no block matches.
- **Phase A anti-ghost excision**: every Edit-Text cover (whiteout, `origin: 'textedit'`, `isTextCover: true` — written by `commitTextEdit`) becomes a redact rect via `collectTextCoverRects` (same `displayRectToUser` mapping as the drawn cover). `exportModifiedPdf` runs `applyTrueRedaction` on those rects BEFORE the draw loop — the original line's `BT..ET` show-text operators are physically removed, so even the vector fail-open path (burn failed) leaves no extractable ghost text. Fail-open by design (audit row `textedit-excise-failed`), unlike Redact boxes which abort the export. Byte-level proof: `bun scripts/verify_textedit_excision.ts` (clustering rules + excision round-trip); UI-level: `scripts/e2e_textedit_blocks.sh` (B11 asserts the `textedit-excise | … glyphs:N` audit row).
