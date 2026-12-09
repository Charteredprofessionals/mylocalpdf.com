# Full Tool Matrix — tool-by-tool coverage on the uploaded CHG-9 document (Task 83, v3.23.0)

Scope: the user directive was **(a)** an editable direct page-number jump input, **(b)** Ctrl+F
search with caching + a ReDoS guard, then **(c)** complete tool-by-tool test coverage across the
app — "audit all 7 toolbars & 22 modals → run engine matrix + live Chrome UI sweeps on the
UPLOADED PDF". The uploaded subject is `Covering_Letter_ATTCHMENT.pdf` — the real 106-page
Qucev Technologies e-Form CHG-9 covering letter + debenture trust deed (1,845,267 bytes, mixed
stamped/scanned pages, rotated covers, standard-14 + embedded fonts).

Everything below was executed on the production static build (v3.22.7 base + the task-83
feature commits) served by `scripts/serve_static.mjs` with the full CSP; the three
welcome-pick-gated modals were swept on a transient dev instance per ADR-0007 (debug-hook
policy), with :3000 restored to the prod build afterwards.

## 1. Feature delivery (the new tools under test)

| Feature | Implementation | Files |
| --- | --- | --- |
| Editable page-number jump | The pager number is a live input: digits-only, select-on-focus, Enter jumps (`store.setCurrentPage` clamps 0..n-1), Escape reverts, blur commits. Input target is excluded from every global keyboard handler. | `src/components/pdfedit/Viewport.tsx` (`PageJumpInput`), `src/styles/app.css` `.page-input` |
| Ctrl+F find bar | Fixed find bar (Chrome-style): query, Aa match-case, `n of m` count (`aria-live`), prev/next, Escape closes. Ctrl+F sits above the typing guard so the native browser find never fires and find works inside text fields. Active match jumps to the nearest match at-or-after the current page. | `src/components/pdfedit/SearchBar.tsx`, `PdfEditorApp.tsx` (Ctrl+F + Escape), `store.ts` (open/close/results actions), `appState.ts` (transient search slice) |
| Positioned highlight overlays | Matches carry display-space rects (pdf.js `Util.transform(viewport.transform, item.transform)` at scale 1 with the page's display rotation — the same mapping as the canvas raster). Per-page identity-stable slices keep PageCanvas memoization intact; overlay scales with zoom, `pointer-events:none`. | `src/engine/textSearch.ts`, `PageCanvas.tsx` (`.search-layer`), `app.css` |
| Cache | Two caches: positioned page text keyed by doc epoch + source page + rotation (≤800 pages, oldest evicted); results keyed by epoch + query + case + the FULL page signature (order + rotation), ≤32 queries. A re-query over cached pages pays zero `getPage` calls (measured: 0 ms cache hit). Cleared per document on swap/restore; results recompute on any rotate/reorder by construction (key miss). | `src/engine/textSearch.ts` |
| ReDoS guard | The user query is NEVER compiled to a RegExp — matching is `indexOf` on a whitespace-stripped haystack: linear, immune to catastrophic backtracking by construction. Belt-and-braces soft caps: query ≤256 chars, ≤5,000 matches, ≤8 s wall-clock budget, ≤2 M chars/page, UI yield every 4 pages. Every cap fails soft (partial results + honest status `capped`/`timeout`/`too-long`), never a hang or a throw. | `src/engine/textSearch.ts` (`SEARCH_LIMITS`) |

## 2. Toolbar audit — all 7 toolbars live-rendered on the uploaded document

Swept by section switching on the prod build; every button rendered and every modal trigger mounted.

| # | Toolbar | Buttons | Live inventory (titles) |
| --- | --- | --- | --- |
| 1 | View | 6 | page sidecar pin, Fit width, Actual size (Ctrl+0), Single page, Continuous, Theme |
| 2 | Edit | 12 | Select, Add text box, Edit existing text, Image, Sign, Link, Shapes, Stamps, Forms, Whiteout, Crop pages, Header & footer |
| 3 | Annotate | 12 | Select, Shapes, Freehand draw, Eraser, Content eraser, Highlight, Highlight text, Underline, Strikethrough, Squiggle, Callout, Sticky note |
| 4 | Protect | 9 | Sign, DSC (.p12), Redact, AES-256 protect, Advanced OCR, Rebuild decrypted copy, Watermark, Bates, Header/footer |
| 5 | Organize | 5 | Organize pages, Merge PDF, Split (zip), Compress, Crop margins |
| 6 | Export | 7 | Flatten annotations toggle, Burn form fields toggle, Convert menu, Extract images, Compress, Image → PDF, Supported formats |
| 7 | Ink | floating | ink brush/size/style controls for the draw tool (LiveStripe pipeline), verified by the ink e2e battery + sweep (no console errors when toggling draw) |

The floating page bar (prev/next/jump input, insert blank, delete, rotate ccw/cw, zoom) and the
status bar render alongside; the jump input is audited in §4.

## 3. Modal audit — all 22 modals mounted live

18 mounted on the prod build via real UI triggers (toolbar buttons, rail Settings, scanned-drop,
encrypted-drop, welcome quick-merge); 3 opened on a transient dev instance via the debug hook
(`openModal`) because their triggers are file-pick/canvas flows; 1 is state-gated by design.

| # | Modal id | Mount evidence | Trigger path |
| --- | --- | --- | --- |
| 1 | signature | "Insert signature" | Edit/Protect toolbar Sign |
| 2 | dsc | "Digitally Sign (DSC)" | Protect toolbar |
| 3 | protect | "Protect with password" | Protect toolbar |
| 4 | advancedocr | "Advanced OCR — make scanned pages searchable" | Protect toolbar |
| 5 | watermark | "Watermark (applied on export)" | Protect toolbar |
| 6 | bates | "Bates numbering (applied on export)" | Protect toolbar |
| 7 | headerfooter | "Header & footer" | Edit/Protect toolbar |
| 8 | reorganizer | "Organize pages" | Organize toolbar |
| 9 | merge | "Merge PDF" | Organize toolbar |
| 10 | split | "Split PDF" | Organize toolbar |
| 11 | compress | "Compress PDF" | Organize/Export toolbar |
| 12 | extractimages | "Extract images" | Export toolbar |
| 13 | imagetopdf | "Images → PDF" | Export toolbar |
| 14 | formats | "Supported formats & conversion capabilities" | Export toolbar |
| 15 | settings | "Settings" | Activity rail |
| 16 | scanned | "Scanned documents are not supported" | auto-notice on dropping `degraded-scan.pdf` |
| 17 | password | "Password required" (password field present) | auto-gate on dropping `test-encrypted.pdf` |
| 18 | quickmerge | "Merge PDFs" (file picker present) | Welcome quick tool |
| 19 | textextract | "Extract text" | Welcome quick tool pick flow (dev hook mount) |
| 20 | preflight | "PDF/A-1b archival preflight" | Welcome quick tool pick flow (dev hook mount) |
| 21 | link | "Link target" | Link-tool canvas flow (dev hook mount; drag flow covered by the annotate e2e battery) |
| 22 | sigwarning | state-gated — mounts only when a source document with `/ByteRange` signatures is mutated | code path verified (`attachmentActions` signature gate); regression-locked by `verify_attachments` 49/49 |

Every opened modal closed cleanly via its close button (verified `!document.querySelector('.modal-card')`).

## 4. Live Chrome UI sweeps on the uploaded PDF (production build, full CSP)

Browser: Chrome 158 headless via agent-browser; document opened through the app's own
window-drop pipeline (constructed `File` + `DataTransfer` → `store.openFile`).

### 4a. New feature: editable page-number jump — 5/5 PASS

| Check | Result |
| --- | --- |
| Input present with `aria-label="Jump to page number"`, value synced to current page | PASS (value "1") |
| Type 42 + Enter → page 42 rendered (`data-page="41"`, thumbnail state follows) | PASS |
| 999 + Enter → clamped to 106 (last page) | PASS |
| 0 + Enter → clamped to 1 | PASS |
| Escape reverts the draft (no jump, page unchanged) | PASS |

### 4b. New feature: Ctrl+F search — 7/7 PASS

| Check | Result |
| --- | --- |
| Ctrl+F opens the find bar and focuses the query input | PASS |
| "Debenture" → count `1 of 1144`, **19 highlight boxes on page 1**, exactly one active — the 1144 total is IDENTICAL to the engine harness count on the same document (engine↔UI agreement) | PASS |
| Enter → `2 of 1144`, active box follows | PASS |
| Aa (match case) → `1 of 1011` (sensitive count differs from insensitive — case path proven in the UI) | PASS |
| Escape closes the bar AND clears every highlight (`search-highlight` count → 0) | PASS |
| Highlight alignment: active box sits pixel-accurate on "TRUSTEE" in "AXIS TRUSTEE SERVICES LIMITED", passive box on "Trustee" one line below (screenshot-verified, `download/sweep_highlight.png`) | PASS |
| Second search "Trustee" → `6 of 465`, 3 boxes on page 3, geometry offset (242, 505) within the 595×841 canvas at zoom 1 | PASS |

### 4c. Console discipline

**0 console errors, 0 page errors** across the entire sweep (tool switching, 20+ modal
open/close cycles, feature interactions). The only console entry was a benign pdf.js
"Dependent image isn't ready yet" render-warning during scroll.

## 5. Engine matrix — 18/18 PASS on the uploaded PDF

`scripts/tool_matrix_engine.ts` — every pdf-lib engine family round-tripped against the real
106-page deed; effects PROVEN by re-parsing the outputs (page counts, /CropBox, text
extraction through the new search engine), not by "no throw".

| id | Tool family (toolbar → engine) | Result | Evidence on the uploaded document |
| --- | --- | --- | --- |
| E0 | document load | PASS | 106 pages parsed |
| E1 | Save PDF — `exportModifiedPdfCore` (Export) | PASS | 106 pages; pipeline counters `sourceParses=1 copyBatches=1 copiedPages=106` (Task 65 double-parse elimination) |
| E2 | Organize: rotate 90° + delete + reorder | PASS | 105 pages out (106 − 1 deleted) |
| E3 | Organize: crop margins | PASS | `/CropBox` shrunk on page 1 of the export |
| E4 | Protect: watermark | PASS | 106 searchable hits for the watermark text after export |
| E5 | Protect: Bates numbering | PASS | `QM-000001` searchable in the export |
| E6 | Protect: header/footer | PASS | 106 searchable hits |
| E7 | Protect: AES-256 encrypt | PASS | 1,858,560 B encrypted; `isPdfEncrypted(encrypted) === true` |
| E8 | Protect: `isPdfEncrypted(plain)` (v3.22.7 fail-closed path) | PASS | `false` on the plain deed; parse errors propagate (no `catch→false`) |
| E9 | Organize: merge two PDFs | PASS | 106 + 1 = 107 pages |
| E10 | Organize: extract page range | PASS | 3 pages |
| E11 | Organize: insert blank pages | PASS | 106 + 2 = 108 pages |
| E12 | Edit: image → PDF | PASS | 1 page from the uploaded PNG |
| E13 | Annotate: source `/Annot` flatten | PASS | flattened=0, kept=4, dropped=0 (the deed's 4 link-type annots preserved, none burned) |
| E14 | Attachments: source parse + signature scan | PASS | 0 embedded files, `digitalSignatures=false` (honest parse of this document) |
| E15 | Redact: TRUE redaction (Protect → Redact) | PASS | Search-derived rect over "Registrar" on page 1: `glyphsKilled=11`, extractable occurrences **9 → 8** — glyphs verifiably removed from the content stream, not covered |
| E16 | Text: Ctrl+F search engine | PASS | 21/21 in `scripts/test_text_search.ts` (same document) |
| E17 | Export pipeline counters (Task 65 evidence) | PASS | `sourceParses=1`, `copiedPages=106` |

Browser-only engines (pdf.js raster, OCR burn, imageReplace canvas analysis, DSC WebCrypto,
office conversions) are exercised by the live UI sweep (§4) and the standing regression
batteries (`test_redact_harness`, `verify_attachments` 49/49, `verify_task57_closeout` 30/30,
`test_imageops_worker` 15/15, `test_ocr_preprocess`, `e2e_redaction` 10/10,
`e2e_task62_export_worker` 14/14, annotate/ink/textedit/crop/flatten batteries).

### Search engine harness — 21/21 PASS (`scripts/test_text_search.ts`, this document)

T1 literal phrase search (1,144 matches in 904 ms, status done) · T2 rect geometry inside the
page box · T3 case-sensitivity path (mixed 349 / upper 83 / insensitive 441 — v1's
lowercased-haystack bug found and fixed by this harness) · T4 whitespace-insensitive matching
("Debenture Trust Deed" ≡ "DebentureTrustDeed", 12/12) · T5 result + page-text caches (0 ms
hit) · T6 ReDoS guard — `(a+)+$` treated LITERALLY, 0 matches, 28 ms · T7 match cap — "e"
stops at exactly 5,000 with status `capped` in 8 ms · T8 >256-char query → `too-long` ·
T9 rotated-page rects inside the 90° viewport box · T10 cache reset scoped to the document.

## 6. Gates (all green after the feature work)

- `verify.sh --quick` — tsc 0, eslint 0/0, debug-hook contract OK, 219/219 vendored assets, no worker drift
- `build:static` green; `verify_csp_headers.mjs` — 49/49 inline-script hashes exactly match every exported document
- `verify_doc_citations_20261209.py` — **225/225** (16 stale line-range citations re-anchored after the v3.22.7 + task-83 line shifts)
- `verify_doc_program.py` — ALL CHECKS PASS
- `npx tsc --noEmit` clean; `npx eslint` clean on all touched files
