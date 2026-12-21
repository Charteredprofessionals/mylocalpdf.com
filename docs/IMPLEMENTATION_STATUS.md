# Implementation Status — PdfEditor v3.6.0

**Last updated:** 2026-10-29 (Task 31 — Toolbars/PropertiesPanel splits close tech-debt #4; vendored-asset integrity + debug-hook guard close #19) · **Verification:** `tsc --noEmit` 0 errors · `eslint .` clean · all E2E suites green incl. flatten-on-save (8 checks), in-place image XObject replacement (13 checks), compress image-PDF color modes (14 checks), cloud bump-density slider (8 checks), ink outline parity (10 checks) and the 37-check decompression-limits harness — `scripts/verify.sh` full gate

This document maps every feature from the [PRD](PRD.md) and later user requests to its actual implementation status in the codebase. Where a claim is made, the E2E suite that proves it is listed. If something is **not** implemented, it says so — no aspirational rows.

Legend: ✅ complete · ⚠️ partial/known limits · ❌ not implemented

---

## 1. Editing tools

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Text boxes (create, type, resize) | ✅ | `ToolType 'text'` → `TextAnnotation`, burned to PDF on export | `e2e_task12_scanned.sh` |
| **Edit existing text** (in-place) | ✅ | `src/engine/textEdit.ts` — pdf.js text-geometry detection; click a line → in-place editor styled to match; empty click → new text box (dual-mode) | `e2e_task12_scanned.sh` (hover, editor open, undo) |
| Fonts in Properties → text | ✅ | 7 named + 3 legacy: **Sans-Serif "Clean & Modern"**: Calibri, Arial, Helvetica, Verdana · **Serif "Classic"**: Times New Roman, Georgia · Other: Inter, Serif, Monospace, Cursive. (Garamond removed in Task 28 — see §7) | `e2e_task13_ocr_engines.sh` B1–B3 |
| Font export fidelity (canvas = PDF) | ✅ | ALL 10 dropdown families subset-embed metric-clone TTFs via `@pdf-lib/fontkit` (Carlito=Calibri, Liberation Sans=Arial/Helvetica+system text, Tinos=Times/Serif, DejaVu=Verdana/Georgia, Inter=Inter, Cousine=Monospace, Comic Neue=Handwriting — Task 89); every save exits through `pdfSave.ts savePdfBytes` so no empty-AcroForm /Helv orphan ships | `scripts/verify_font_export.ts` A+ sections; `public/fonts/` 30 files |
| Font re-detection on Edit Text | ✅ | `familyFromName()` maps embedded doc fonts (ArialMT, Carlito…) back to the matching list entry | manual + B-suite |
| Shapes: rectangle, ellipse, line, arrow | ✅ | `ShapeAnnotation`, stroke/fill/width in Properties | Task 1–2 suites |
| Pen (freehand) | ✅ | Progressive live ink, RAF-paced coalesced sampling, 1:1 follow, tail capture | `e2e_live_ink.sh` |
| Highlight / underline / strikethrough | ✅ | Text-geometry aware markup, alpha highlight | markup suites |
| Whiteout (visual redaction) | ✅ | Opaque `whiteout` box, painted before all other annotations on export | markup suites |
| Images (stamp, drag, aspect-preserving) | ✅ | `image` tool → embedded XObject on export | image suite |
| Digital signatures (draw/type/upload) | ✅ | Signature modal → image annotation + optional certificate appearance | signature suite |
| Interactive links | ✅ | `link` tool with URL target → `/Annots` Link on export | link suite |
| Form fields: text, checkbox, dropdown | ✅ | `formfield` tool + AcroForm generation on export | forms suite |
| **Drawboard suite — text-snapped markup** | ✅ | Highlight/Underline/Strikeout/Squiggle snap bar-for-bar onto detected text lines (`textEdit.getPageTextLines` + `snappedBarRect`), fallback raw-drag bar | `e2e_annotate_suite.sh` 21/21 |
| **Drawboard suite — vector shapes** | ✅ | Polyline/polygon click-to-place (Enter/dblclick commit, dupe collapse), dash toggle → SVG `strokeDasharray`, export `dashArray [6 4]` lands in the content stream | `e2e_annotate_suite.sh` D/H/K |
| **Drawboard suite — dynamic stamps** | ✅ | 6 presets (APPROVED…RECEIVED), frozen date at insert, draggable DOM badge, export = bordered rect + Helvetica-Bold label (rotation-mapped) | `e2e_annotate_suite.sh` I |
| **Drawboard suite — callout** | ✅ | SVG leader (box→knee→tip, arrowhead) + DOM text box; tip/knee round handles move ONLY their point; contentEditable text. Lives on the **Annotate** tab next to Sticky note (regrouped from Edit — Task 27) | `e2e_annotate_suite.sh` J |
| **Pen / Marker smoothed ink** | ✅ | `perfect-freehand` `getStroke()` outlines at render time (`ink.inkOutlinePath()`); pen = velocity-thinned round caps, marker = butt-cap highlighter; annotation schema unchanged; dashed/wavy styles + 1-point taps keep `stylizeInk` | `e2e_ink_tools.sh` 20/20 |
| **Outline-true ink export (Task 30)** | ✅ | Solid pen/marker export the SAME `getStroke()` contour via `ink.inkOutlinePoints()` — per-vertex `displayPointToUser` mapping (rotation-true at any `/Rotate`) + y pre-flip through `drawSvgPath`'s `scale(1,-1)` anchor at (0,0); Q-midpoint path carries over 1:1 (affine-invariant Béziers, pdf-lib `v`/`y`/`c` cubics); dashed/wavy/1-point keep the centerline fallback | `e2e_ink_tools.sh` §G (outline ops + CTM-aware MediaBox walk + md5 determinism) + `scripts/check_ink_outline.ts` 10/10 (verify 5/15) |
| **Decompression ceilings (Task 30, tech-debt #18)** | ✅ | `src/engine/limits.ts` — 512 MB ceiling; zip central-directory sizes checked pre-allocation (convert + docxToPdf); streaming `inflateWithCeiling()` (native DecompressionStream, mid-inflate abort) for redaction's async content streams; post-decode guards at sync decode sites; user-facing `DecompressionLimitError` | `scripts/test_decompression_limits.ts` 37/37 (verify 5/16) |
| **Store split (Task 30, tech-debt #4)** | ✅ | store.ts 1390 → 305-line facade + `appState.ts` / `normalize.ts` / `storeCore.ts` / `actions/{document,annotation,page}Actions.ts` — injected-ctx action groups, no circular imports, public surface unchanged, zero behavior change | full suite set green post-split (session-restore 12/12, annotate 21/21, ink 20/20, …) |
| **God-component splits (Task 31, tech-debt #4 closed)** | ✅ | Toolbars.tsx 800 → 16-line facade + 7 per-tab modules (`toolbar/` shared Dropdown/ColorPicker + View/Edit/Annotate/Protect/Organize/Export; JSX byte-identical by diff); PropertiesPanel.tsx 621 → 168-line orchestrator + 13 store-free per-type sections (`properties/`, props-threaded; store subscriptions + gate + `??` fallbacks kept orchestrator-side) — #4 fully closed | tsc 0; eslint clean; annotate 21/21, cloud_bump 8/8, compress_toolbar 14/14, task13 17/17 on the split tree |
| **Vendored-asset integrity + debug-hook guard (Task 31, tech-debt #19)** | ✅ | committed sha256 manifest `docs/asset-integrity.json` (219 files: 200 npm-sourced w/ source pointers = lockfile authority, 19 vendor-only); `scripts/check_vendored_assets.ts` in verify step 4 fails on hash/source drift or unmanifested vendored files; eslint `no-restricted-imports` pins `debugHook` to the one NODE_ENV-guarded `PdfEditorApp.tsx` call site (verify step 3 asserts guard + zero leaks) | tamper probe (corrupt cmap → FAIL → restore → OK); eslint probe 2 errors → removed → full lint clean |
| **storeCore dead code (Task 30 leftover)** | ✅ | write-only `dirtySinceAutosave` flag + `markDirty`/`resetDirty` plumbing + never-subscribed `listeners` Set removed from `storeCore.ts`/`store.ts`/`documentActions.ts`/`pageActions.ts`; zustand is the single notification path; behavior-exact | grep zero refs; session_restore 12/12 + annotate/ink suites green |
| **Revision cloud** | ✅ | `ShapeType 'cloud'` — bbox drag → closed ring of cubic-arc bumps; geometry single-source `geometry.buildCloudArcs()/cloudPathData()` drives canvas SVG AND `drawSvgPath` export; vertex-edit rides the polygon pipeline; **bump-density slider (Task 29)**: `bumpDensity` 0.5–2.5 (1 = auto) scales bump size + clamp band consistently at every edge length, export-true | smoke E2E (Task 28) + `e2e_cloud_bump.sh` 8/8 (Task 29, verify 5/14) |
| **Content eraser (raster)** | ✅ | `eraser` annotation — brush-dragged opaque white round-cap strokes over page content, exported as `1 1 1 RG` white line ops (rotation-mapped); z-ordered like any annotation; distinct from the ink-stroke eraser | smoke E2E (Task 28): white paint ops + brush width in export |
| **Flatten on save (source annotations)** | ✅ | `src/engine/flatten.ts` — every source `/Annot` with an `/AP /N` form stream is painted into page content via `cm = RectM · BBoxNorm · APMatrix` (BBox/Matrix-composed, rotation-safe); widgets burn their value appearances (copyPages drops `/AcroForm`, so `form.flatten()` alone can't see them); links stay interactive; popups/hidden dropped; `/Filter`+`/DecodeParms` preserved for compressed APs | `e2e_flatten_save.sh` 8/8 + `test_flatten_harness.ts` (17 checks incl. FlateDecode regression) |
| **In-place image XObject replacement** | ✅ | `src/engine/imageReplace.ts` — parses `/Resources /XObject` `/Subtype /Image` + q/Q-bracketed `cm` scan of content streams → placement bbox in user + display space; replacement = `embedJpg/embedPng` + XObject dict entry REPOINT (content stream untouched → position/size exact); UI letterboxes replacements to the original aspect (no stretch); live preview overlay + Properties card + session restore | `e2e_image_replace.sh` 13/13 + harness D-suite |
| **Export active-content sanitizer** | ✅ | `src/engine/exportSanitize.ts` (Task 29 security audit, SEC-B1): every page copied via `copyPages` (lossless save / merge / extract) is scrubbed fail-closed — `/A` kept only for `/URI` actions passing `isSafeLinkUrl` (`/Next` chains cut), page+annot `/AA` deleted, `/FileAttachment` `/Movie` `/RichMedia` `/Screen` `/Sound` removed; strips counted in the `sanitize-actions` audit log. Full audit: `docs/SECURITY_AUDIT.md` | hostile-annot export strips actions; all suites green |

## 2. Page organization

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Thumbnail sidebar (drag reorder) | ✅ | `ThumbnailSidebar.tsx`, native DnD, flex-hide hover behavior in progress | Task 4 suite |
| Rotate pages (90° cw/ccw) | ✅ | Per-page `rotation` + `baseRotation` composition, /Rotate-aware export | organize suite |
| Delete / insert blank pages | ✅ | `pages[]` ops with `originalIndex` preservation for export mapping | organize suite |
| Reorganizer modal (batch move/copy) | ✅ | `reorganizer` modal | organize suite |
| Merge / extract / split / compress | ✅ | Dedicated modals (`merge`, `extract`, `split`, `compress`). **Compress (Task 28)**: rasterize presets × image-PDF color mode — Full color (JPEG), Grayscale (DeviceGray 8-bit Flate), Black & white (DeviceGray 1-bit Flate, Otsu); lossless optimize unchanged | `e2e_compress_toolbar.sh` 14/14 |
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
| **Multi-language OCR** | ✅ | `src/engine/ocrLangs.ts` 28-language registry; `eng` bundled 100% offline (default); every other language downloads its traineddata once from jsDelivr (the only third-party `connect-src`, user-initiated) and persists in IndexedDB — offline reuse verified with CDN severed; poisoned-IDB probe + hung-boot watchdog fixed | `e2e_ocr_langs.sh` 15/15 |
| Edit Text on scanned pages | ⚠️ | Honest-path: notice/toast explains OCR is required first ("No editable text here — scanned pages need OCR first"); after running Advanced OCR and reopening, text IS editable | `e2e_task12_scanned.sh` |

## 4. Protect

| Feature | Status | Implementation | Evidence |
|---|---|---|---|
| Password protect (AES) | ✅ | `protect.ts` → pdf-lib encryption | protect suite |
| Rebuild decrypted copy | ✅ | `rebuildDecryptedCopy()` export action | protect suite |
| Watermark | ✅ | `watermark` modal, text/image stamps across pages | protect suite |
| Bates numbering / header / footer | ✅ | `bates`, `headerfooter` modals | protect suite |
| **True redaction** (content removed) | ✅ | `src/engine/redact.ts` — content-stream glyph surgery (Tj/TJ rewrite with TJ-kern position compensation, Form XObject recursion, font metrics from /Widths + Std-14 AFM); glyphs under redact boxes are REMOVED from the export (copy/paste/search return nothing); Whiteout stays cover-only; black Adobe-style default; fail-closed | `e2e_redaction.sh` 10 checks + `test_redact_harness.ts` 7 suites |
| Flatten forms | ✅ | `Flatten forms` toggle (off by default) | protect suite |
| Flatten markups (annotations) on save | ✅ | `Flatten markups` toggle in Export toolbar — ON by default (Acrobat-style); see Section 1 row for the engine | `e2e_flatten_save.sh` |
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
| Session restore — schema normalization | ✅ | `src/state/normalize.ts` `normalizeAnnotations()` fills additive per-type fields missing from older persisted sessions with creation defaults (callout colors/borderWidth, stamp bg/dateText, markup thickness, draw style, …) before history/state set; PropertiesPanel controlled inputs additionally coalesce `??` fallbacks — no uncontrolled→controlled input flips, exporter never sees `undefined` | `e2e_session_restore` suite + Task 27 gate |

## 7. Known limits (honest list)

- **Garamond was removed** (Task 28, user decision): no metric-clean clone existed and the old row silently exported Times metrics. Restored sessions map `garamond→times`; imported documents whose embedded fonts match /garamond/ still coerce to Times on Edit Text re-detection (`textEdit.familyFromName`).
- **DOCX→PDF** is a high-fidelity re-composition, not a Word rendering clone: charts (`docxChart.ts`), OMML equations (`docxOmml.ts`) and SmartArt (`docxSmartArt.ts`) now render, but further exotic OOXML (themes, text-effects, anchored floating objects) is still skipped.
- **Revision cloud / polygon on rotated pages**: the SVG-arc export falls back to the straight border polygon when `rotation > 0` (drawSvgPath fills assume the y-down display frame); the canvas render is always correct.
- **Compress grayscale / B&W**: gray and 1-bit modes re-render pages as pictures (text becomes non-selectable, same as color rasterize); 1-bit uses Otsu threshold — photos convert to coarse halftone-like output by design.
- **Multi-language OCR**: `eng` ships in the bundle (fully offline); other languages download once from jsDelivr and cache in IndexedDB — offline after first use, but a language never downloaded cannot be used offline.
- **Flatten on save**: annotations without an `/AP /N` appearance stream are kept as objects (nothing to render faithfully); rotated pages flatten via default-user-space `cm` (correct) but the polygon border-only fallback from the drawboard suite still applies to rotated pages.
- **Image replacement**: source alpha (SMask) is not transferred — replacements composite over white; the same original page copied to multiple final pages shares XObject refs, so a replacement applies to every copy; the old image stream stays in the file as an orphaned object (no garbage collection).
- **Edit Text cannot rewrite raster glyphs in place** (no glyph synthesis) — the supported path is: run Advanced OCR → reopen → edit the recognized layer. The UI states this instead of pretending.
- Very large documents (500+ pages) render progressively; initial open shows the first spread while remaining thumbnails decode in the background.
- **Preview infra**: the platform boot reset can restore an older `.zscripts/dev.sh`; the fixed supervisor is backed up at `scripts/dev.sh.fixed` (copy back + chmod +x to restore self-healing boot).
