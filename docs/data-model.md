---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# Data Model — PdfEditor

Source of truth: `src/state/types.ts`, `src/state/appState.ts:89-173`, `src/state/storeCore.ts`. `[FACT]` unless labeled. No server/DB — all persistence is browser-local (ADR-0001, ADR-0008).

## 1. State entity model

```mermaid
erDiagram
    WORKING_STATE ||--|| DOCUMENT : holds
    DOCUMENT ||--o{ PAGE : "pages[]"
    DOCUMENT ||--o{ ANNOTATION : "annotationsByPage Map"
    DOCUMENT ||--o{ ATTACHMENT : "attachments[]"
    WORKING_STATE ||--|| PREFS : defaults+prefs
    WORKING_STATE ||--o| PROTECT_CONFIGS : watermark-bates-headerFooter
    WORKING_STATE ||--|| WORKFLOW_UI : activeSection-tool-modal
    WORKING_STATE ||--o{ RECENT_FILE : "localStorage LRU cap 10"
```

`[FACT]` Store split (Task 30, tech-debt #4): `appState.ts` (shape) → `normalize.ts` (migration) → `storeCore.ts` (vanilla store + persist) → `actions/*` (behavior groups) → `store.ts` (facade) — composition via the injected ctx (`store.ts:325-337`) + the `Object.assign` facade.

`[FACT]` Nothing about the DSC signing feature is persisted: signature dictionaries, incremental revisions and ByteRange patches exist only inside the produced PDF bytes (`src/engine/sign/`); the .p12 identity, its password and the signing choices are modal-local state (`docs/data-privacy-and-compliance.md` §1).

### State slices (`appState.ts:89-173`)

| Slice | Key fields | Persisted? |
|---|---|---|
| document | `fileName, fileBytes, pdfDoc, pages, annotationsByPage, currentPageIndex, zoom, viewMode, docLoaded` (`:91-99`) | fileBytes/pages/annotations yes; `pdfDoc` NO (transient) |
| workflow/UI | `activeSection, activeTool, modal, pendingModal, saving, toast` (`:102-117`) | activeSection yes; modal/pendingModal NO ("deliberately NOT persisted", `:111-114`) |
| annotations | `annotationsByPage: Map<number, AnyAnnotation[]>` (`:123`) | via flattened array |
| tool defaults | `defaults` (draw styles, eraser, fonts) (`:126`) | yes |
| prefs | `prefs` + undo flags (`:129-131`) | yes |
| protect configs | `watermark/bates/headerFooter/flattenForms/flattenAnnotations/imageReplacements` (`:138-145`); `flattenAnnotations` default TRUE — "Acrobat-style: baked-in by default" (`:244`) | yes |
| attachments | `attachments[]` + signature gate (`:152-161`); 100 MB cap each (`attachmentMeta.ts:57`) | yes |
| password gate | `passwordGate` (`:164`) | no |
| recents/recovery | `recents`, `recovery` (`:171-172`) | recents in localStorage |

## 2. PageInfo (`types.ts:10-21`)

| Field | Type | Meaning |
|---|---|---|
| `index` | number | **Mutable** current position (changes on reorder/delete) |
| `originalIndex` | number | **Immutable** source page position; export/OCR key |
| `width` / `height` | number | Un-rotated logical size, PDF units (72 dpi) |
| `rotation` | `Rotation` (0\|90\|180\|270) | User-applied display rotation |
| `baseRotation` | `Rotation` | `/Rotate` baked into source |
| `isBlank` | boolean | Page created in-editor (skipped by OCR) |
| `crop?` | `CropRect` | Display-space crop → `/CropBox` on export |

**Invariant**: never conflate `pageIndex` (current) with `originalIndex` (source). Undo/redo clamps `currentPageIndex` into range (`pageActions.ts:220-256`, M-03).

## 3. Annotations (`types.ts:81-305`)

`[FACT]` `AnnotationBase`: `id`, `pageIndex` (current sequence), `x,y,width,height` — **display space: top-left origin, y-down, 72 dpi**. Optional `origin?: 'textedit'` — provenance tag written by the Edit Text commit on BOTH the whiteout cover and replacement text; pages carrying any tagged annotation are rasterized ("burned") on export (Task 37). Never set it from other tools — the tag silently rasterizes the page.

| type | Interface | Export shape |
|---|---|---|
| `text` | `TextAnnotation` — text, fontSize, fontFamily, color, bold, italic, align | Text ops w/ subset-embedded TTF or Standard-14 |
| `shape` | `ShapeAnnotation` — rectangle\|ellipse\|line\|arrow\|polyline\|polygon\|cloud | Vector path ops |
| `draw` | `DrawAnnotation` — freehand points | Polyline path |
| `markup` | `MarkupAnnotation` — highlight\|underline\|strikethrough\|squiggle | Path + blend/alpha |
| `whiteout` | `WhiteoutAnnotation` | Opaque rect painted FIRST (z-bottom) |
| `image` | `ImageAnnotation` — dataURL/bytes | XObject embed |
| `signature` | `SignatureAnnotation` | Image XObject |
| `link` | `LinkAnnotation` — target URL (allowlist-validated) | `/Annots` Link |
| `formfield` | `FormFieldAnnotation` — text\|checkbox\|dropdown | AcroForm field |
| `sticky` | `StickyAnnotation` | Note-style rendering |
| (transient) | `TextEditAnnotation` (`types.ts:288`) — editor payload; NOT persisted as annotation | n/a |

`[FACT]` Restore boundary: every annotation passes `normalizeAnnotations` (`normalize.ts:88-210`) — non-array → `[]` ("tampered payload", `:89`), non-finite numerics repaired (`num` `:27-29`), draw style enum re-validated (SEC-A5 `:138-144`), link URL re-validated "SEC-B5: re-validate at the trust boundary" (`:190-194`).

## 4. Font system

- `[FACT]` `FontFamilyKey` named fonts: `calibri, arial, helvetica, verdana, times, georgia` + legacy keys; Garamond REMOVED entirely (Task 28; restored sessions migrate `garamond→times`).
- `[FACT]` Tables: `FONT_FAMILY_LABELS`, `FONT_GROUPS`, `FONT_FAMILY_TTF` (embed map), `FONT_FAMILY_PDF` (fallback map) (`types.ts:387,401,413,445`).
- `[FACT]` Physical files: `public/fonts/*.ttf` — 30 metric-clone faces (Carlito→Calibri, Liberation Sans→Arial/Helvetica + system text, Tinos→Times/Serif, DejaVu Sans/Serif→Verdana/Georgia, Inter→Inter, Cousine→Monospace, Comic Neue→Handwriting; Task 89 completed the 10-family coverage); fetched at export (`pdfExporter.ts:72`) and OCR layer (`ocrLayer.ts:122`).

## 5. Persistence stores (the "database")

`[FACT]` There is no SQL/ER model. Four browser stores:

| Store | Key/Name | Contents | Writer | Evidence |
|---|---|---|---|---|
| IndexedDB `pdfedito-session` (zustand persist v1) | single persist entry | full working state incl. `fileBytes` ("structured-cloned into IDB — no base64, no JSON", `storeCore.ts:27`), pages, annotations, defaults, prefs, protect configs, attachments | persist middleware, 350 ms debounce + pagehide flush | `storeCore.ts:50-51,85,126-134` |
| IndexedDB `pdfedito` / store `workingState` / key `session` | legacy crash-recovery blob | `WorkingSession` (superseded layer, kept for recovery) | `saveSession`/`loadSession` | `storage.ts:2,9-11,38,65` |
| IndexedDB `pdfedit-ocr-langs` (idb-keyval) | per-language keys | downloaded `.traineddata` OCR packs | OCR download flow | `ocrLangs.ts:34,126` |
| localStorage | `pdfedito_recent_files` (LRU cap 10), `pdfedito_theme`, `pdfedito_prefs` (schema-validated), `pdfedit.scanNotice.dismissed` | names/sizes/timestamps; theme string; prefs (`burnDpi` 96..400, `burnJpegQuality` 0.5..1, `filenamePattern`); `'1'` | `storage.ts:12-14,226-235`; `ScannedNotice.tsx:15` |

## 6. Migration rules (how to change persisted shape safely)

1. `[FACT]` **Every restore is a trust boundary** — persist middleware runs `migrate` through `normalizeAnnotations` + page clamp ("migrate is a trust boundary, not a cast", `storeCore.ts:240-247`); the legacy recovery path runs the same boundary (`documentActions.ts:187-194`, M-06 fix).
2. `[FACT]` **Shallow-merge backfill** — `hydrateMerge` backfills nested `defaults`/`prefs` so older sessions never yield `undefined` numerics ("`undefined * zoom = NaN`", `storeCore.ts:207-226`); NaN zoom → 1 (`:224`).
3. `[FACT]` **Additive fields only need the normalizer** — new annotation fields get defaults in `normalizeAnnotations`; new state fields must be added to `partializeState` (`storeCore.ts:53-78`) AND backfilled in `hydrateMerge`.
4. `[FACT]` **Encrypted autosave is kept, never deleted** — password-protected sessions survive restore with an honest toast ("Previously this path DELETED the autosaved session (data loss)", `documentActions.ts:216-224`).
5. `[FACT]` **Hard persistence failure is surfaced once** — one-time latch prevents toast spam: "Session autosave failed (storage full or file too large)" (`storeCore.ts:90-109`, M-05).
6. `[FACT]` Rollback: no schema versions beyond persist v1 (`storeCore.ts:50-51`); shape changes rely on the normalizer being idempotent — verify with `scripts/e2e_session_restore.sh` + `e2e_stale_defaults.sh` after any change.
