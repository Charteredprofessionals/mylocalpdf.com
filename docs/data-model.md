# Data Model — PdfEditor

Source of truth: `src/state/types.ts` (393 lines), `src/state/store.ts`. FACT unless tagged. No server/DB — all persistence is browser-local.

## Entities

### PageInfo (`types.ts:10-21`)
| Field | Type | Meaning |
|---|---|---|
| `index` | number | **Mutable** current position (changes on reorder/delete) |
| `originalIndex` | number | **Immutable** source page position; export/OCR key |
| `width` / `height` | number | Un-rotated logical size, PDF units (72 dpi) |
| `rotation` | `Rotation` (0\|90\|180\|270) | User-applied display rotation |
| `baseRotation` | `Rotation` | `/Rotate` baked into source |
| `isBlank` | boolean | Page created in-editor (skipped by OCR) |
| `crop?` | `CropRect` | Display-space crop → `/CropBox` on export |

### AnnotationBase (`types.ts:43-50`) — shared by all annotations
`id: string`, `pageIndex: number` (current sequence), `x, y, width, height` — **display space: top-left origin, y-down, 72 dpi**. Optional `origin?: 'textedit'` — provenance tag written by the Edit Text commit (`useTextTools.commitTextEdit`) on BOTH the whiteout cover and the replacement text; pages carrying any tagged annotation are rasterized ("burned") into full-page images on export (Task 37, `pdfExporter burnTextEditedPages`). Never set it from other tools — the tag silently rasterizes the page.

### Annotation types (`types.ts:70-140`)
| type | Interface | Export shape |
|---|---|---|
| `text` | `TextAnnotation` — text, fontSize, fontFamily (`FontFamilyKey`), color, bold, italic, align | Text ops w/ subset-embedded TTF or Standard-14 |
| `shape` | `ShapeAnnotation` — shapeType rectangle\|ellipse\|line\|arrow, stroke/fill/width | Vector path ops |
| `draw` | `DrawAnnotation` — freehand points, color, width | Polyline path |
| `markup` | `MarkupAnnotation` — highlight\|underline\|strikethrough, color | Path + blend/alpha for highlight |
| `whiteout` | `WhiteoutAnnotation` | Opaque rect painted FIRST (z-bottom) |
| `image` | `ImageAnnotation` — dataURL/bytes, aspect-locked | XObject embed |
| `signature` | `SignatureAnnotation` | Image XObject (+ optional appearance) |
| `link` | `LinkAnnotation` — target URL | `/Annots` Link |
| `formfield` | `FormFieldAnnotation` — fieldType text\|checkbox\|dropdown | AcroForm field |
| `sticky` | `StickyAnnotation` | Note-style rendering |
| (transient) | `TextEditAnnotation` (`types.ts:162`) — in-place editor payload; NOT persisted as annotation | n/a |

### Font system (`types.ts:24-40` + tables)
- `FontFamilyKey`: named = `calibri, arial, helvetica, verdana, times, garamond, georgia`; legacy = `inter, serif, mono, cursive`.
- Tables: `FONT_FAMILY_LABELS`, `FONT_GROUPS` (Sans-Serif "Clean & Modern" ×4 / Serif "Classic" ×3 / Other ×4), `FONT_FAMILY_TTF` (embed map; Garamond → Standard-14 Times fallback), `FONT_FAMILY_PDF` (fallback map).
- Physical files: `public/fonts/*.ttf` — 18 metric clones (Carlito→Calibri, Liberation Sans→Arial/Helvetica, Tinos→Times, DejaVu Sans→Verdana, DejaVu Serif→Georgia).

### Store state (`store.ts:87-230`, selected)
- Document: `fileName`, `fileBytes`, `pdfDoc`, `pages[]`, `annotations[]`, `currentPageIndex`, `zoom`, `viewMode 'single'|'continuous'`, `docLoaded`.
- UI/workflow: `activeSection` (`WorkflowSection`: home\|view\|edit\|annotate\|protect\|organize\|export), `activeTool` (`ToolType`), `selectedAnnotationId`, `sidebarOpen`, `propertiesOpen`, `theme` (`light|sepia|nordic|dark|oled`), `toast`, `backgroundTask`, `modal: ModalId|null`.
- `ModalId` union (`store.ts:45-66`): signature, settings, reorganizer, merge, extract, split, compress, protect, headerfooter, extractimages, password, watermark, bates, link, textextract, imagetopdf, formats, scanned, advancedocr, preflight.
- History: `HistoryManager` (`src/engine/historyManager.ts`) — entries pushed only via `commit()` (`store.ts:226`).

## Persistence (browser-local)

| Store | Key/Name | Contents | Code |
|---|---|---|---|
| IndexedDB `pdfedito` | store `workingState` | Session autosave/recovery blob | `src/engine/storage.ts` (lazy: `store.ts:274,493`) |
| localStorage | `pdfedito_recent_files` | Recents LRU, validated, cap 10, never throws | `storage.ts:85-105` |
| localStorage | `pdfedit.scanNotice.dismissed` | `'1'` = notice silenced | `ScannedNotice.tsx:15` |
| localStorage | prefs / theme keys | User prefs, selected theme | `ScannedNotice.tsx` neighborhood, `storage.ts` |

## Relationships (ER, client-side)

```
fileBytes ──pdf.js──> pdfDoc ──> pages: PageInfo[] (1..n)
pages 1 ──< annotations: AnnotationBase (0..n, keyed by pageIndex)
pages 1 ──< crops (CropRect, 0..1 per page)
annotations ──> FontFamilyKey (text only) ──> public/fonts TTF (export) 
HistoryEntry 1 ──< commit() snapshots of {annotations, pages}
workingState ── {fileBytes, pages, annotations} autosave
```

## Schema-change rules (annotations/types)

1. New field on an annotation type → add to interface, default in store creation path, render in PageCanvas, burn in pdfExporter, expose in PropertiesPanel if user-editable (checklist in change-impact.md §Global 2).
2. Never repurpose `pageIndex`↔`originalIndex`; exporters must keep mapping by `originalIndex`.
3. New `ToolType`/`ModalId` values are additive unions — update `Toolbars.tsx` / `Modals.tsx` exhaustive switch in the same change.
4. Versioned browser storage: bump `DB_VERSION` (`storage.ts`) only with a migration path; localStorage keys are unversioned — treat renames as destructive.
5. No server schema exists — the former `prisma/` template (User model) was deleted 2026-10-27 after grep-verifying zero `@prisma/client` imports.
