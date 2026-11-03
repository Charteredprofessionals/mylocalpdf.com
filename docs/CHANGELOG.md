# Changelog — PdfEditor

All notable changes are logged here (newest first). Each entry corresponds to a work-log task in `/home/z/my-project/worklog.md` with full E2E detail.

## [3.8.4] — 2026-11-03

### Verified — Crop scope in the Edit workflow: per-page vs all-pages regression-locked (user report: "Crop tool lacks option to execute crop on individual PDF page")

- **Request**: the user reported the Crop tool had no option to crop a single page.
- **Investigation**: the feature EXISTS in this tree — the Edit-toolbar Crop tool's drag confirm bar (`cropOverlays.cropConfirmBar`) has offered **This page / All pages / Cancel** since task-30, backed by `store.setPageCrop(sequenceIndex, rect)` (single, undoable via one `commit`) vs `store.setAllPagesCrop(rect)` (per-page clamped to rotated bounds), and `exportModifiedPdf.applyCropBox` writes each page's crop as a `/CropBox` in user space (`displayRectToUser`). What was missing was any regression coverage: `e2e_crop_margins.sh` guards only the Organize margins panel, so nothing pinned the single-page path the report was about.
- **New suite** `scripts/e2e_task50_crop_scope.sh` (19/19): drives the REAL UI — Edit toolbar → Crop tool → native mouse drag on page 2 of `test-doc.pdf` → confirm bar appears with the three buttons → **This page** crops ONLY page 2 (exact dragged-rect match within 1.5pt via the captured overlay geometry + `crop | page 2` audit row, tool snaps to select, bar closes) → exported bytes parsed with pypdf: page 2 carries the exact `/CropBox` ([153.0, 237.1, 459.0, 554.1] user-space), pages 1+3 stay full mediabox → single undo reverts → **All pages** regression: all 3 pages get the same clamped rect + `crop-all | 3 pages` audit + all three exported CropBoxes equal → **Escape** cancels the pending crop (bar gone, nothing applied) → zero page/console errors, dev.log clean.
- **No app code changed** — this entry ships the proof and the regression lock. Harness notes recorded in the worklog: the viewport renders ONE page at a time (`pages[currentPageIndex]`, navigate with `store.setCurrentPage`), and agent-browser eval output must pass through argv/stdin — embedding it in python `'''…'''` literals eats the `\"` escapes and corrupts JSON.
- DOCS: this entry; worklog Task 50; testing.md suite row.

## [3.7.8] — 2026-10-31

### Fixed — Edit Text: consecutive line auto-save & word deletion persistence (user report: "Fix Consecutive Line Auto-Save & Word Deletion Persistence | Approach: Synchronous Flush Architecture & Pointer Event Isolation")

- **Request**: the user's root-cause report — clicking from Line 1 straight into Line 2 (or onto the canvas) silently discarded Line 1's typed/deleted text; tool switches and Save PDF read the store without committing the open editor.
- **Root cause confirmed in this tree**: (1) `PageCanvas.onOverlayPointerDown` called `e.preventDefault()` unconditionally — per DOM semantics canceling pointerdown cancels the native focus change, so the active contentEditable line editor never fires `onBlur`; (2) `useTextTools.onPointerDown` immediately hit-tested Line 2 and replaced the `editDraft` state — React unmounted Line 1's editor without any blur, and the typed/deleted text (which lived only in that DOM node) was dropped; (3) `savePdfNow` (Ctrl+S / Save button) read `store.getSnapshot().annotations` with the draft still uncommitted.
- **Flush architecture** (`useTextTools.ts`): `editDraftRef` is now the single source of truth for commits (a blur handler can fire with a stale state closure; the ref never lies) and `currentTextRef` mirrors the exact DOM string on every keystroke (wired in `TextAndSticky.editDraftEditor` via ref-init + `onInput`). New `commitDraftText(draft, raw, keepTool)` holds all store work; `commitTextEdit` (Enter/blur) keeps its existing snap-back-to-Select behavior, new `flushActiveEdit()` commits the live keystroke text **synchronously without switching tools** (auto-save semantics), and `discardActiveEdit` centralizes Escape. Step 0 of `onPointerDown` flushes the open draft BEFORE any hit-testing, so Line 1 commits cleanly before Line 2's editor opens — zero race, zero loss.
- **Pointer isolation** (`PageCanvas.tsx`): `e.preventDefault()` is skipped for `edittext`/`text` tools so native blur transitions work again (clicking away commits; clicking onto another page's line now also commits the first page's editor). Editors open via a **deferred macrotask** (`openLineEditorFromHit`/`createTextAt` queue through an `openTokenRef`-guarded `setTimeout`): with warm caches the promise chain resolves as a MICROTASK, and an editor mounted+focused there was blurred straight back off (and blur-commit closed, empty-blur deleted for created boxes) by the click's own focus-change default action — the old `preventDefault` had silently masked this. Tool-exit auto-save: an effect flushes the draft whenever `activeTool` leaves the text tools (ordering with the reset-during-render block: state clears first, refs commit after — no stray blur can double-commit). Clicks inside the editor `stopPropagation()` so caret placement never triggers the Step-0 flush.
- **Save flush** (`exportActions.ts`): new `flushActiveTextEditor()` blurs any focused editable element before `savePdfNow` takes its store snapshot (Ctrl+S while typing now exports the edited page, not the original). To make Ctrl+S REACH that path, the three inline editors (`editDraftEditor`, `textView`, sticky textarea) no longer `stopPropagation()` for Ctrl/Cmd+S — every other key stays stopped (undo/redo/delete shortcuts still can't fire while typing).
- **Verification**: new `scripts/e2e_textedit_flush.sh` 13/13 (F1 open+focus, F2a-c Line-1 auto-save on the Line-2 click with the tool kept, F3 five deleted characters survive the click-away flush byte-exact, F4 Escape still discards, F5 tool switch flushes and swaps the pair without stacking, F6 Ctrl+S commits before the export snapshot, F7a-b click inside the editor keeps it open AND focused, F8 Enter commits exactly the typed text and snaps to Select, F9 net +6 with no duplicates/orphans, F10 zero page errors). Regression sweep ALL GREEN: textedit blocks 15/15, task12 scanned 20/20 (after fixing a stale `skipCommitRef` check that blocked text-box creation), burn-textedit 13/13, input-focus 11/11, annotate 21/21, redaction 10/10, flatten-save 8/8; tsc 0; eslint clean; build:static green; CSP PASS.
- **E2E harness gotchas learned** (recorded in the worklog): block boxes unmount while a draft is open — click targets must be captured BEFORE the first editor opens; the e2e viewport must fit the whole page (a 900px viewport put the "click away" point off-canvas onto the status bar).
- DOCS: this entry; worklog Task 43; change-impact row (inline-editor flush architecture).

## [3.7.7] — 2026-10-31

### Added — OpenAcro paragraph block mapping & UI framing for Edit Text (user request: "edit pdf mapping in OpenAcro PDF Editor")

- **Request**: replicate OpenAcro's Edit-Existing-Text behavior on the user's Share Subscription Agreement screenshot — whole paragraphs/numbered clauses framed by ONE emerald dashed box (not one box per line), clicking anywhere inside a block edits the nearest line, and replaced text leaves no hidden original behind.
- **Paragraph clustering** (`textEdit.ts`): new `clusterParagraphs` groups extracted lines into semantic `TextBlock`s (`paragraph | list | heading`) with three boundary rule families — `isListItemStart` (numbered clauses `(1)`/`(2)`, `A.`/`B.`, `1.`, romanettes, bullets always break), `isHeadingOrShortKeyword` (≤32 chars, all-caps or colon-terminated, visually isolated → centered `AND` and `WHEREAS:`-style openers get their own block) and adaptive leading (rect gap > `max(5, fontSize × 0.7)` breaks; 45pt hanging-indent tolerance keeps clause bodies whole; >30% font-size jumps break). Block rect = line-union + 2.5pt padding. Verified against the SSA-shaped fixture: 19 lines → 6 blocks with clause (1) (5 lines) and clause (2) (8 lines) each framing as ONE list block and AND isolated — exactly the screenshot's structure.
- **Block hit-testing**: `hitTestBlock(blocks, x, y)` — topmost block whose padded rect contains the point wins; within it the NEAREST line is returned (horizontal-inside lines preferred), so clicks in the leading between lines open the editor on the right line. Click handler order: block hit → line fallback (`hitTestLine`) → empty-space behavior (dual-mode Text tool unchanged).
- **UI framing** (OpenAcro visual parity): `useTextTools` gains `ensureBlocks` (blocks cached per `docEpoch:page:rotation` beside the line cache), `locateBlocks` + `hoverBlock` state; `TextAndSticky` renders `locateBlockBoxes`/`hoverBlockBox`; `PageCanvas` mounts them for both `edittext` and `text` tools. New styles `.edittext-block-box` (1px dashed `#10b981`, 2% emerald fill) and `.edittext-block-hover` (1.5px dashed `#059669`, 6% fill) replace the old per-line `.edittext-locate`/`.edittext-hover` (z-ladder preserved: box 69 < hover 70). Hovering highlights the WHOLE block; leaving the tools clears the frames.
- **Phase A anti-ghost excision** (`pdfExporter.ts`): Edit-Text whiteout covers are now tagged `isTextCover: true` (types.ts; `commitTextEdit` writes it; session restore keeps it — normalize spreads unknown fields). `exportModifiedPdf` collects those rects (`collectTextCoverRects`, same `displayRectToUser` mapping the cover is drawn with) and runs `applyTrueRedaction` on them BEFORE the annotation draw loop — the original line's `BT..ET` show-text operators are physically excised, so even the vector fail-open path (burn failed) leaves no extractable ghost text. Fail-open with `textedit-excise` / `textedit-excise-failed` audit rows (unlike Redact boxes, which stay fail-closed).
- **Diagnostics**: new `debugTextBlocks(pageIndex)` debug hook (block count/kinds/line counts/first text per block) — hook contract now 19 members, pinned by `scripts/verify.sh`.
- **Verification**: new `scripts/e2e_textedit_blocks.sh` 15/15 (clustering on the real fixture, emerald framing + tall-paragraph box, stale-class absence, block hover coverage, click-between-lines opens the editor, typed commit → `isTextCover` pair, undo/redo, Phase A audit row `textedit-excise | … glyphs:102 ops:12`, dual-mode + tool-exit clearing); new bun harness `scripts/verify_textedit_excision.ts` 26/26 (clustering boundary rules incl. false-positive guards for `U.S.C.`/`2008` line starts, gap-click ranking, block padding; byte-level excision: covered line absent, neighbors intact at exact positions). Regression sweep: task12 scanned 20/20 (selectors migrated to block boxes; A5 now targets the smallest block — the first block on test-doc is the fs≈28 title, which legitimately opens the editor at 0.25 zoom), burn-textedit 13/13, redaction 10/10, annotate 21/21, input-focus 11/11; tsc 0; eslint clean; build:static green; CSP PASS.
- DOCS: this entry; worklog Task 42; change-impact (PageCanvas interaction + pdfExporter rows); invariants (Phase A order, PDFRawStream round-trip, single-column scope); ENGINES §8; api-contracts (`debugTextBlocks`); AGENTS rule 2 (19-member contract).

## [3.7.6] — 2026-10-31

### Fixed — Edit Text: four edge-case failures found by live audit (user-reported "edit text tools again messed up")

- **Request**: "edit text tools again messed up" + screenshot of the in-place line editor open on a Share Subscription Agreement with the replacement text rendered in the wrong font family.
- **Bug 1 — stale text lines across documents (the serious one)**: `useTextTools`' `linesCache` was keyed `${originalIndex}:${rotation}` only, while `PageCanvas` instances survive a document switch (their key is sequenceIndex-based). Opening a second PDF in the same tab made Edit Text serve the PREVIOUS document's lines: locate outlines on wrong paragraphs, the editor opening with wrong text, covers placed over unrelated content. Fix: cache + in-flight maps are scoped to a new `currentDocEpoch()` from `pdfRenderer` (the same pattern the raster cache has had since day one), reset-during-render closes any hover/editor the old doc left open, and epoch lives in the cache key so a late-resolving old-doc extraction can never poison the new one. Verified: SSA locate boxes visible → open scanned doc → boxes drop to 0 (stayed at 19 before).
- **Bug 2 — hover/click extraction race ("must click again")**: `ensureLines` returned `[]` while another caller's extraction was in flight (flag-based guard). The 80ms-throttled hover primes the load on pointer-over; a click inside that window read "no editable text here" — the exact "we need to click again" pattern the Split-tool audit (3.7.5) exposed elsewhere. Fix: the guard now shares the in-flight PROMISE (`linesPending` map) instead of returning empty, so hover and click wait on one extraction; first-click success verified in a race test (click <150ms after tool activation).
- **Bug 3 — re-editing a line STACKED a second replacement**: the line cache holds ORIGINAL lines (the originals live under the cover), so re-clicking an edited line reopened the editor with the original glyphs and committing added a second whiteout+text pair — double-printed text on screen and in the burned export. Fix, both halves: (a) prefill — the editor now opens with the CURRENT replacement text + color when a `textedit` annotation already sits on the line; (b) swap — commit uses new `store.replaceAnnotations(staleIds, pair)` (atomic remove+insert, ONE history step) with a ≥40%-of-line-height overlap rule so the tail of a tall replacement (1.6×fontSize reaches ~2.5pt into the next line) can never delete a neighbouring line's edit. Verified live: edit → re-edit leaves 2 annotations (not 4) with only the final text; undo chain 2→1→0 steps and redo restores exactly.
- **Bug 4 — font detection degraded to Inter on real documents**: family came from parsing the font name, but embedded subsets expose only opaque ids (`g_d0_f1`) and the commonObjs export has NO `name` field — replacements rendered sans-serif on serif documents (the user's screenshot). Fix: three-signal resolution — (1) original name via commonObjs when recoverable, (2) pdf.js's own generic classification from `getTextContent().styles[fontName].fontFamily` (`serif`/`sans-serif`/`monospace` — available for every font, subsets included) mapped to the nearest shipped family, (3) `bold`/`italic` taken from the commonObjs font flags (far more reliable than name parsing), with the line style decided by the DOMINANT run (largest advance) instead of "last resolvable name". Also added Palatino/Book Antiqua/Bookman to the serif bucket.
- **Bonus fix — cover color sampling on Retina**: `sampleLineColors` indexed the canvas with `zoom` but the backing store is `zoom×dpr×clampScale` — on DPR-2 laptops the sample read the top-left QUARTER of the line (wrong text/background for the whiteout cover). It now takes the canvas's true device scale (`canvas.width / (pageW × zoom)`) computed by the caller.
- **Diagnostics**: `debugTextLines` now reports `fontFamily`/`fontSize`/`bold`/`italic` per line (font-detection E2E surface).
- **Verification**: browser E2E — burn-textedit 13/13 (Task 37 gates intact), input-focus 11/11 (Task 40 gates intact), annotate-suite 21/21; tsc 0; eslint clean; build:static green; CSP PASS.
- DOCS: this entry; worklog Task 41.

## [3.7.5] — 2026-10-30

### Fixed — modal inputs no longer steal focus mid-typing; number fields no longer fight the typist (user-reported)

- **Request**: "audit for edge cases failure bugs like when we use split tools — after entering a number, we need to click again to type again".
- **Root cause (systemic)**: `Modal.tsx`'s initial-focus effect depended on `[onClose]`, and every modal passes an inline `onClose={() => store.closeModal()}` — a fresh function identity on every parent render. One keystroke in any controlled input → setState → re-render → effect re-ran → `focusables()[0].focus()` yanked focus out of the field (first focusable = the header X button). EVERY modal with an input was affected (Split, Extract, Header/Footer, Watermark, Bates, Password, Settings, …). Browser E2E never caught it: selector-targeted `type` re-focuses per action — only real keyboard flows hit the steal.
  - Fix: initial focus is applied only when nothing inside the card is focused yet (`card.contains(document.activeElement)` guard) and prefers a text-entry control (INPUT/SELECT/TEXTAREA) over the first button, so dialogs open ready-to-type; re-renders can no longer steal focus, while focus dropped by DOM removal (mode switches) is still recovered into the dialog.
- **Second class, same symptom**: numeric inputs used `value={n}` + `onChange={e => set(Number(e.target.value) || k)}` — clearing the field snapped back to the fallback mid-edit and clamps rewrote the value under the caret. New shared `<NumberInput>` (`src/components/pdfedit/controls.tsx`): raw text lives in local state while focused (display mirrors keystrokes exactly), only finite numbers are forwarded, buffer drops on blur. All 16 sites migrated: Split "pages per file", Header/Footer ×4, Watermark font size, Bates ×3, properties panels ×8 (text size, markup thickness, stamp size, eraser brush, shape stroke, callout border + font, draw stroke). Prior clamp/fallback semantics are preserved as stored-value shaping; an empty/partial field commits nothing.
- **Verification**: new `scripts/e2e_input_focus.sh` 11/11 (multi-digit focus persistence, no snap-back on clear, blur commits, entry-control initial focus, live range parse, patch-based field variant); full sweep ALL GREEN — annotate 21, compress 14, session-restore 12, flatten 8, redaction 10, crop-margins 18, burn 13, scanned 20, OCR engines 17; bun harnesses verify_font_export + verify_burn_failopen PASS; tsc 0; eslint clean; build:static green; CSP PASS.
- **Invariant recorded** (`docs/change-impact.md` new row): any future numeric input MUST use `<NumberInput>` — a raw `Number(...) || k` handler reintroduces the fight; new modals inherit entry-control initial focus.
- DOCS: this entry; worklog Task 40; change-impact row.

## [3.7.4] — 2026-10-30

### Added — tunable text-edit burn quality (Settings → Save & Export)

- **Request**: "tune the DPI/JPEG quality" — the v3.7.3 burn pass hardcoded 200 DPI / JPEG q0.92; both are now user-configurable and persist across sessions.
- **Mechanism**:
  - `EditorPrefs` gains `burnDpi` (96–400, default 200) and `burnJpegQuality` (0.5–1, default 0.92), schema-validated and clamped in `loadPrefs` like every other pref.
  - New **Settings → Save & Export** tab (5th tab): DPI select with 150/200/300/400 presets (a custom value from tampered storage renders as an extra option instead of silently disappearing) + JPEG-quality range slider with file-size/artifact guidance.
  - `ExportInput` gains optional `burnDpi`/`burnJpegQuality`; `burnTextEditedPages` resolves them through `resolveBurnDpi`/`resolveBurnQuality` (exported clamps, invalid/absent → 200/0.92) and the `burn-textedit` audit row now records the actual `@<dpi>dpi q<quality>`.
  - Wired into EVERY path that can burn: Save (Ctrl+S) `savePdfNow`, the diagnostics `debugExportFull`/`debugVerifyExport` (E2E parity with real saves), Compress → Lossless optimize, and Protect's pre-encryption bake-in.
- **Verification**:
  - Browser E2E `e2e_burn_textedit.sh` grows to 13 checks: new **F** section seeds 300 DPI / q0.6 through `store.setPrefs` (the exact Settings path — NOT raw localStorage, which the persist middleware's `hydrateMerge` silently stomps with the IndexedDB session's stale prefs at boot) and asserts the burned image is ≈2550px wide (300 DPI letter); new **G** section resets to defaults and asserts ≈1700px (200 DPI), proving the pref actually drives the render both ways. `parse_export_check.ts burned-textedit` mode gains optional min/max width args.
  - Bun harness `verify_burn_failopen.ts` grows to 9 checks: B4 clamp guardrails (absent/NaN/∞ → defaults; 30→96, 9999→400, rounding) and B5 (out-of-range custom options ride the same fail-open vector fallback — option handling cannot create a new failure mode).
  - Gate: tsc 0; eslint clean; E2E sweep — burn 13/13, flatten 8/8, redaction 10/10, compress 14/14, session-restore 12/12, scanned 20/20, OCR 17/17, annotate 21/21; verify_font_export 6/6; build:static green; CSP PASS.
- **Gotchas learned on the way** (invariants doc updated): (1) `agent-browser open` to the SAME URL is a no-op — a real reload needs an `about:blank` hop; (2) seeding raw localStorage for tests is a trap — the zustand persist middleware restores `prefs` from the IndexedDB session and `hydrateMerge` lets IDB values override localStorage at boot; always seed prefs through `store.setPrefs`.
- DOCS: this entry; worklog Task 38; ARCHITECTURE §6 (5 tabs); troubleshooting row now mentions the settings; invariants Task-38 entries.

## [3.7.3] — 2026-10-29

### Added — text-edit burn: edited pages are flattened to image pages on export (user-requested)

- **Request**: "after text edit in reflow, export/save should burn the changes in pdf as image pdf" — after Edit Text (edit existing text in place), the saved file must carry the edits as pixels, immune to the viewer-font fragility the vector overlay path had (the v3.7.2 Acrobat font-extract bug was exactly that class), with the ORIGINAL text gone rather than merely covered.
- **Mechanism** (`pdfExporter.ts`):
  - `commitTextEdit` now tags both halves of an edit (whiteout cover + replacement text) with `origin: 'textedit'` (`AnnotationBase.origin?`, also survives session persistence/undo/duplicate via the existing spread-based actions).
  - New burn pass inside `exportModifiedPdf`, running AFTER true redaction and BEFORE the final save: if any annotation on a page is flagged, the fully-vector intermediate is re-rendered through **pdf.js — the same engine as the on-screen preview** — and each flagged page is replaced by a fresh page holding one 200 DPI / q0.92 DCTDecode image of itself. Unedited pages are `copyPages`'d verbatim (fonts/links/structure intact), so burning is **page-level, not whole-document**: the rest of the file keeps its text layer.
  - Rebuilding the output (instead of mutating `/Contents` in place) is what drops the original glyphs of edited pages — orphaned content streams and their font programs never reach the saved file; copy/search find nothing on burned pages.
  - The new page box is the pdf.js scale-1 viewport (CropBox + effective rotation applied), so cropped and rotated pages burn 1:1 with the preview. `ensureFontFileLength1` runs on the final doc (burned pages carry no fonts; untouched pages stay healed).
  - **Fail-open**: if pdf.js/canvas render fails (e.g. exotic browsers, memory), the export logs `burn-textedit-failed` and keeps the full-vector form — saving never breaks because of the burn.
- **Known tradeoffs** (documented, accepted): burned pages lose select/search text (inherent to an image page); link annotations on a burned page become pixels; compress presets that rasterize the whole document already behaved this way.
- **Verification**: browser E2E `scripts/e2e_burn_textedit.sh` (8 checks, new fixture `public/test-textedit.pdf`): no-flag control export keeps both pages' vector text; flagged export → burned page has ZERO extractable text, paints one DCTDecode image ≥150 dpi, no `BT` ops, while the control page keeps vector text; undo recomputes burn from live state; zero page errors. Bun harness `scripts/verify_burn_failopen.ts` (5 checks): detection + canvas-less fail-open contract (export succeeds, vector fallback complete).
- **Gate**: tsc 0; eslint clean; regressions — verify_font_export 6/6, flatten-save 8/8, redaction 10/10, scanned/Edit-Text 20/20, main suite 17/17; `parse_export_check.ts` gains `burned-textedit` + `text-kept` modes; build:static green; CSP PASS.
- DOCS: this entry; worklog Task 37; change-impact pdfExporter row; invariants Task-37 gotcha; troubleshooting row.

## [3.7.2] — 2026-10-29

### Fixed — Acrobat "Cannot extract the embedded font 'Carlito-Bold-<n>'" after text edit + save (user-reported)

- **Symptom**: after editing text and saving on a laptop, Adobe Acrobat warned "Cannot extract the embedded font 'Carlito-Bold-9742'. Some characters may not display or print correctly." pdf.js-based viewers (and the in-app canvas) rendered the same file fine.
- **Root cause** (two pdf-lib defects, both reproduced in a minimal harness):
  1. **Missing `/Length1`**: pdf-lib embeds custom TTFs as `/FontFile2` streams carrying only `/Filter /FlateDecode` — the spec-required `/Length1` (uncompressed byte length of the font program, PDF 32000-1 §7.4) is never written. pdf.js is lenient; **Acrobat strictly requires it to extract the font program**, fails, warns, and substitutes a fallback font.
  2. **Random subset name**: the embedder names `BaseFont`/`FontDescriptor.FontName` via `context.addRandomSuffix(postscriptName)` → `Carlito-Bold-9742` (the exact name in the user's dialog, proving the failing font was our export's embed, not the source document's).
- **Fix** (`pdfExporter.ts`):
  - New `ensureFontFileLength1(doc)` — runs before every font-carrying save (`exportModifiedPdf`, `mergePdfBytes`, `extractPagesBytes`): `await doc.flush()` first (pdf-lib defers font embedding to save-time; flush is idempotent — `PDFFont.embed()` is `modified`-guarded), then for each FontDescriptor's `/FontFile2` inflate the stream with the native `DecompressionStream('deflate')` and stamp `Length1` = true uncompressed size. Also heals third-party source files re-saved through merge/split. FontFile3 (CFF) takes no /Length1 per spec — untouched.
  - `getFont()` passes `customName` (TTF file stem, e.g. `Carlito-Bold`) so BaseFont is a clean PostScript name; the cache keys per face, so each name appears exactly once per document.
- **Regression harness** `scripts/verify_font_export.ts` (bun, qpdf-backed, 6 checks): control reproduces BOTH defects on unpatched pdf-lib output (A1/A1b); patched output asserts /Length1 present (A2), equals the inflated size (A3), BaseFont is exactly `/Carlito-Bold` (A4), and `qpdf --check` exits 0 with no errors/warnings (A5). ALL PASS.
- **Gate**: tsc 0; eslint clean; fast harnesses green (flatten ALL GREEN, redact ALL PASS, decompression limits 37/37); browser E2E — task13 17/17 (fonts B-suite + conversions + console health), annotate 21/21 (export round-trip through the new embed path); `build:static` green; `verify_csp_headers` PASS.
- **Heal path for already-exported files**: re-save the affected PDF once through the updated app — the helper stamps the missing /Length1 on any FontFile2 it finds, so old exports open warning-free in Acrobat afterwards.
- DOCS: troubleshooting symptom row, invariants Task-36 gotcha (flush-before-patch is load-bearing), change-impact Fonts row (stale `e2e_fonts.sh` reference replaced with the real harness); this entry + worklog Task 36.

## [3.7.1] — 2026-10-29

### Changed — first-load JS diet, workspace organization, AI-maintenance doc overhaul

**Performance — `@cantoo/pdf-lib` out of first load (−556 KB, −22%)**
- `src/engine/protect.ts` now loads the AES-capable fork lazily: `import('@cantoo/pdf-lib')` inside the two (already async) entry points instead of a top-level static import. Encryption is a rare, user-initiated action, but the fork (+ its bundled fontkit) used to ride the static import chain `Modals → AdvancedModals → protect.ts` into the first-load bundle as its own blocking chunk. No API/signature changes — `encryptPdfBytes`/`isPdfEncrypted` stay async and all callers are untouched. Runtime-verified with `scripts/verify_lazy_protect.ts` (bun, no browser): the lazily-imported fork still applies AES-256 (plain pdf-lib reloads the output as `isEncrypted`), and detection round-trips. Verified in the static build: first-load blocking JS dropped from ~2,548 KB to ~1,992 KB (**−556 KB, −22%**); the fork's chunk left the blocking `<script>` set of `out/index.html`. Deeper chunk surgery (the remaining `pdf-lib`+fontkit core and pdf.js are required for first render; office/OCR converters were already lazy) was deliberately left alone per ADR-0002.

**Workspace organization**
- Removed `tests/` — byte-identical duplicate of `platform-tests/` (platform runtime scripts); `platform-tests/` is the canonical home (AGENTS.md already pointed there).
- Removed stale `scripts/dev.sh.fixed` backup file (historical Task-23 notes live in worklog/CHANGELOG, not in stray files).
- Consolidated `download/*.png` root-level duplicates into `download/screenshots/` (12 files); `download/README.md` updated to the consolidated layout and now lists `DEPLOYMENT.md`.
- `.wrangler/` (miniflare sqlite runtime state from the smoke test) untracked and gitignored — it was never meant to be in git; cleaned `.next/cache` (90 MB regenerable).
- Serving note: delivery files are additionally mirrored at `public/downloads/` (gitignored) so the dev/preview server can serve them over HTTP for chat-based download flows.

**Docs — AI maintenance surfaces made trustworthy**
- `docs/AI_MAINTENANCE_COMPANION.md` completely rewritten: the previous revision described a Vite/Vitest/Playwright architecture with directories that do not exist (`toolRegistry.ts`, `src/engine/export/`, `tests/`, `D:\sdlc_studio…`) — a landmine for any future agent. The new version documents the real Next.js 16 structure, the dual-build CSP model, commit()/history discipline, coordinate-system and fork rules, the real test runbook, and points to AGENTS.md as the entry point.
- `AGENTS.md`: doc index gains the companion row; rule 6 updated for the lazy `@cantoo` load; commands gain `build:static` + `rebuild-zips.sh`; app description now mentions the SEO content routes.
- `download/README.md` refreshed (see above).

### Verification
- tsc 0; eslint clean; `npm run build:static` green (8 routes prerendered); `verify_csp_headers` PASS — hash sets match every exported document, CSP directive set unchanged; `scripts/verify_lazy_protect.ts` PASS (encryption works through the lazy path); dev-server smoke: `/`, `/about`, `/help`, `/privacy` 200; `rebuild-zips.sh` re-run and both zips integrity-tested.

## [3.7.0] — 2026-10-29

### Added — Cloudflare deployment, opt-in ads, SEO content routes

**Cloudflare Pages static deployment** (runbook: `download/DEPLOYMENT.md`)
- `BUILD_TARGET=static` branch in `next.config.ts` (`output: "export"`, `headers()` dropped) + `layout.tsx` gating of `headers()`/nonce so all routes prerender.
- `npm run build:static` (`scripts/build-cloudflare.sh`): stashes the nonce proxy (incompatible with export), builds, regenerates `out/_headers`, restores the proxy via EXIT trap.
- `scripts/gen_cloudflare_headers.mjs`: hash-based CSP per exported document (/, /help, /privacy — pretty-URL, .html and trailing-slash request paths; 404 literal path), same directive set as the nonce proxy, plus immutable caching for `/_next/static/*`. CSP stays scoped to document routes so worker/asset responses carry no CSP (matches proxy matcher).
- `scripts/verify_csp_headers.mjs`: independent cross-check that every inline script of every exported document is covered (and no stale hashes) — PASS required.

**Opt-in ad monetization** (ADR-0009; guide §4–5)
- `AdsBanner.tsx`: single env-gated AdSense display unit on the Welcome screen only; renders null with zero network/DOM impact until `NEXT_PUBLIC_ADSENSE_CLIENT` + `NEXT_PUBLIC_ADSENSE_SLOT` are set at build time; collapses offline/blocked; no inline scripts (CSP-friendly in both build modes).
- CSP plumbing gated on the same env in `src/proxy.ts` (nonce + strict-dynamic — script-src stays closed, Google's recommended strict-CSP pattern) and in the static `_headers` generator (explicit `pagead2.googlesyndication.com` script host + frame/img/connect hosts + `fundingchoicesmessages.google.com` for Google's certified CMP).
- `public/ads.txt` (commented until a publisher id exists).

**SEO content routes** (AdSense approval readiness)
- `/help`: original, indexable how-to guide (quick start, tool groups, 6-question FAQ, CTAs) — server component, zero client JS.
- `/privacy`: local-first privacy policy — local-only processing, IndexedDB inventory, full network-request disclosure (app delivery, optional jsDelivr OCR packs, ads/CMP), no-sale statement; contact address is a placeholder to replace before publishing.
- `app/sitemap.ts` + `app/robots.ts` (replaces `public/robots.txt`; Sitemap URL follows `NEXT_PUBLIC_SITE_URL`), OpenGraph metadata + title template + `metadataBase` in the root layout, canonicals per page.
- Welcome screen: subtle Help/Privacy footer links; `SeoShell` static chrome + `.seo-*` styles on existing design tokens.

### Changed
- Delivery zips regenerated (Task 17 layout); `download/*.zip` untracked via `.gitignore` and `.git` gc'd (661 MB → 85 MB) after workspace download failures caused by dead object accumulation.

## [3.6.2] — 2026-10-29

### Fixed — stray selection box around fresh pen/marker strokes (user-reported)
- **Symptom**: every finished pen/marker (and shape/cover) stroke appeared wrapped in a visible box while the creating tool was still active.
- **Root cause**: `annotationActions.addAnnotation` auto-selects the annotation it just committed (so a pinned Properties panel follows the newest stroke), and the CSS `.ann.selected` rule painted the accent outline for that selection regardless of the active tool — the ring is only meaningful where it is actionable.
- **Fix**: scoped the ring in `app.css` to `.ann.selectable.selected` — `.selectable` is applied exactly when the active tool can interact with annotations (Select tool, or a whiteout/redact cover being adjusted under its own tool, which keeps its designed directly-editable ring + handles). Store behavior unchanged: creating tools still record the selection for the Properties panel; nothing else consumed the unscoped class (verified — sole rule in the stylesheet, zero E2E dependencies).
- **Regression coverage**: `e2e_ink_tools.sh` section I (3 checks) — fresh pen stroke: store still auto-selects (I1), computed `outline-style` is `none` so no box paints (I2), and the same stroke under the Select tool paints the ring `solid` (I3).
- Gate: tsc 0, eslint clean, static contracts + 219/219 asset integrity PASS; full E2E set green — task13 17/17, ocr_langs 15/15, ink 23/23 (incl. new section I), session_restore 12/12, stale_defaults 12/12, autoocr 10/10, annotate 21/21, flatten harness + flatten_save 8/8, image_replace 13/13, compress_toolbar 14/14, cloud_bump 8/8, check_ink_outline 10/10, decompression limits 37/37.

## [3.6.1] — 2026-10-29

### Fixed — NaN eraser-ring crash from stale persisted defaults (user-reported)
- **Symptom**: React console error "`NaN` is an invalid value for the `left` css style property" at `eraserRingGizmo` (AnnotationLayer.tsx) while hovering with an eraser tool.
- **Root cause**: zustand persist's default merge is SHALLOW — a `defaults` object written to IndexedDB by an older build replaced `initialState.defaults` wholesale, so numeric fields added in newer versions (`eraserSize`, `eraserBrush`) came back `undefined`; `undefined * zoom = NaN` fed the ring's `left/top/width/height`. The stale object also never healed (every re-save persisted it again). Same class of bug could poison `zoom` itself: `setZoom` had no finite guard (`Math.max(0.25, NaN) = NaN`) and IDB structured clone round-trips NaN verbatim.
- **Fix (defense in depth)**: (1) `storeCore.ts` `hydrateMerge` — new persist `merge` hook deep-backfills `defaults` and `prefs` over the fresh initial objects on EVERY hydration (fields the old build knew still win; newer fields always exist) and sanitizes a non-finite persisted `zoom` to 1. (2) `store.ts` `setZoom` rejects non-finite input instead of clamping NaN into the session. (3) `eraserRingGizmo` suppresses the ring unless all four inputs are finite (a visual gizmo must never crash-render). (4) legacy JSON session restore falls back to `zoom: 1` for a non-finite `session.zoom`.
- **Regression suite** `scripts/e2e_stale_defaults.sh` (verify.sh 5/17, 12 checks): injects a true stale blob into IndexedDB (defaults minus the newer numeric fields + `zoom: NaN` via structured clone), reloads, asserts defaults are backfilled (eraserSize 16 / eraserBrush 24), the persisted marker value still wins, NaN zoom sanitizes to 1, and the LIVE eraser ring paints finite styles at exactly the backfilled widths in both eraser modes; also proves the healed blob re-persists complete.
- Gate: tsc 0, eslint clean, static contracts + 219/219 asset integrity PASS; full E2E set green — task13 17/17, ocr_langs 15/15, ink 20/20, session_restore 12/12, autoocr 10/10, annotate 21/21, flatten harness + flatten_save 8/8, image_replace 13/13, compress_toolbar 14/14, cloud_bump 8/8, check_ink_outline 10/10, decompression limits 37/37, stale_defaults 12/12.

## [3.6.0] — 2026-10-29

### Last god components split, asset-integrity gate, dead-code sweep (Task 31)
- **Toolbars.tsx split (tech-debt #4 closed)**: 800-line six-toolbar god component → a 16-line re-export facade + 7 modules under `src/components/pdfedit/toolbar/` (`shared.tsx` Dropdown/ColorPicker/ToolbarProps, then one file per tab: View/Edit/Annotate/Protect/Organize/Export). Extracted JSX verified byte-identical by diff (only `export` keywords added); `PdfEditorApp.tsx` untouched; `export type { ToolType }` preserved.
- **PropertiesPanel.tsx split (tech-debt #4 closed)**: 621-line panel → a 168-line orchestrator + 13 store-free per-type section modules under `src/components/pdfedit/properties/` (`shared.tsx` Row, Text/Sticky/Shape/Draw/Eraser/Markup/Whiteout/Link/FormField/Stamp/Callout/Image sections, props-threaded `set`/`updateLive`/`commitHistory` callbacks). All store subscriptions and the `propertiesOpen` gate stay in the orchestrator; `??` coalescing fallbacks (Task 27 controlled-input fix) carried verbatim; the cloud **Bump density** slider and all 30 aria-labels unchanged (e2e_cloud_bump 8/8, e2e_annotate_suite 21/21 green on the split tree).
- **Vendored-asset integrity (tech-debt #19, audit SEC-A3)**: committed manifest `docs/asset-integrity.json` — sha256 of all 219 vendored runtime files (public/pdfjs, public/ocr, public/fonts; 200 npm-sourced, 19 vendor-only). `scripts/check_vendored_assets.ts` (verify.sh step 4) fails the gate on hash drift, on bytes diverging from the lockfile-pinned node_modules source, or on unmanifested files in the vendored dirs; tamper probe proven (corrupted cmap → FAIL → restore → OK). Regenerate only after a reviewed dependency bump: `bun scripts/gen_asset_manifest.ts`.
- **installDebugHook import guard (tech-debt #19, audit SEC-A4)**: eslint `no-restricted-imports` bans importing `debugHook` anywhere in `src/` except `PdfEditorApp.tsx` (the one NODE_ENV-guarded call site, probed both ways); verify.sh step 3 now also statically asserts the guard + zero import leaks.
- **storeCore dead code removed** (Task 30 leftover note): the write-only `dirtySinceAutosave` flag (R7 leftover — persist middleware owns autosave) and the never-subscribed `listeners` Set unwound from `storeCore.ts`, `store.ts`, `documentActions.ts`, `pageActions.ts`; commit-path behavior unchanged (session_restore 12/12, annotate/ink suites green).
- Gate: tsc 0, eslint clean, static contracts + 219/219 asset integrity PASS; full E2E set green — task13 17/17, ocr_langs 15/15, ink 20/20, session_restore 12/12, autoocr 10/10, annotate 21/21, flatten harness + flatten_save 8/8, image_replace 13/13, compress_toolbar 14/14, cloud_bump 8/8, check_ink_outline 10/10, decompression limits 37/37.

## [3.5.0] — 2026-10-28

### Outline-true ink export, decompression ceilings, store split (Task 30)
- **Ink export now emits the smoothed outline (WYSIWYG closed)**: solid pen/marker strokes export as the SAME perfect-freehand filled outline the canvas renders — `ink.ts inkOutlinePoints()` feeds the exporter; every outline vertex maps to PDF user space via `displayPointToUser` (rotation-true at any `/Rotate`) and pre-flips y for `drawSvgPath`'s internal `scale(1,-1)`, anchored at (0,0). The canvas's Q-midpoint path carries over 1:1 (affine-invariant Béziers; pdf-lib emits them as reflected cubics `v`/`y`/`c`). Dashed/wavy styles and 1-point taps keep the stylizeInk centerline. `e2e_ink_tools.sh` section G reworked: outline structure (cubic ops, closed subpaths, fills), a CTM-aware path-coordinate walk proving every point lands inside the MediaBox, and md5 export determinism; new offline harness `scripts/check_ink_outline.ts` (10 checks) additionally proves the old centerline geometry is wrapped by the new outline on rot-0 AND rot-90 pages. Wired as verify 5/15.
- **Decompression ceilings (tech-debt #18, audit SEC-B4)**: new `src/engine/limits.ts` — 512 MB uncompressed ceiling with `assertZipTotal`/`assertDeclaredSize` (zip central-directory sizes checked BEFORE allocation in `convert.ts` + `office/docxToPdf.ts`), streaming `inflateWithCeiling()` via native `DecompressionStream` for redaction's async content streams (aborts mid-inflate), and post-decode `assertActualSize` guards at the sync decode sites (`redact.ts` CMap/form-XObjects, `imageReplace.ts`). `DecompressionLimitError` carries a user-facing message through the existing toast/crash machinery. Harness `scripts/test_decompression_limits.ts` (37 checks incl. a hand-crafted lying-central-directory zip and a 600 MB flate bomb) wired as verify 5/16.
- **store.ts split (tech-debt #4 remainder, part 1)**: 1390-line god module → 305-line facade + 6 focused modules — `appState.ts` (AppState shape + initialState), `normalize.ts` (session-restore schema migration), `storeCore.ts` (zustand + persist middleware, state mirror, HistoryManager commit path, hydration gate, hooks), `actions/documentActions.ts` + `actions/annotationActions.ts` + `actions/pageActions.ts` (action groups over an injected ctx — no circular imports, zero behavior change). Public surface (`store`, `useAppStore`, `useAppSelector`, types) unchanged; the verify.sh store-contract greps still hit store.ts. Remaining god components: Toolbars 799, PropertiesPanel 621.
- **Environment restore**: platform reset had restored template leftovers (`examples/`, `prisma/`, `db/`, `mini-services/`, `src/lib/`, `src/components/ui/`, `src/hooks/use-mobile.ts`, template `tailwind.config.ts`, `src/app/api/`) and wiped `perfect-freehand` from node_modules — re-deleted/reinstalled per tech-debt #2/#3; tsc baseline back to 0.
- Gate: tsc 0, eslint clean, full verify.sh suite set green — task13 17/17, ocr_langs 15/15, ink 20/20 (new outline parity assertions), session_restore 12/12, autoocr 10/10, annotate 21/21, flatten harness + flatten_save 8/8, image_replace 13/13, compress 14/14, cloud_bump 8/8, check_ink_outline 10/10, decompression limits 37/37.

## [3.4.0] — 2026-10-28

### Cloud bump-density slider & full security audit (Task 29)
- **Revision-cloud bump density (denser/looser)**: new `bumpDensity` knob (0.5–2.5, default 1 = auto) on cloud shapes — a PropertiesPanel slider that divides the per-edge target bump size and scales the 6–20 pt clamp band with it, so the density effect is consistent at every edge length (≈2× more/fewer bumps at the extremes). One geometry source (`geometry.buildCloudArcs/cloudPathData`) drives canvas SVG and PDF export alike, so the knob is export-true. Legacy/restored clouds default to 1.0 (bit-identical to the old auto sizing). New E2E suite `e2e_cloud_bump.sh` (8 checks: panel presence, default, denser/looser render response, two-way binding, export parity) wired into `verify.sh` as 5/14.
- **Project-wide security audit** (dynamic code execution, risky execution patterns, injection vectors) — full report in `docs/SECURITY_AUDIT.md`. Posture: low risk; zero `eval`/`new Function`/HTML-injection sinks, strict nonce CSP, allowlisted URLs at every sink.
- **Fixed (High) — source-PDF active content no longer survives export**: lossless save/merge/extract previously deep-copied the source document's annotation `/A` actions (`/JavaScript`, `/Launch`, any-scheme `/URI`), `/AA` triggers and media/file-attachment annotations verbatim. New `src/engine/exportSanitize.ts` sanitizes every copied page (fail-closed): actions stripped unless a `/URI` passes the existing `isSafeLinkUrl` allowlist (with `/Next` chains cut), `/AA` deleted, payload subtypes removed; each strip is counted into the `sanitize-actions` audit log.
- **Fixed (Med)** — redaction executor: O(1) open-array tracking replaces the quadratic per-token backward rescan, and a hostile never-closed `[` array now aborts fail-closed at 60 000 buffered tokens instead of OOM-ing the tab.
- **Fixed (Low/Info)** — OCR language code allowlisted before jsDelivr URL interpolation; markdown striper skips >8 KB lines (superlinear backreference scans); session restore now enum-validates `fontFamily`/`style` and re-validates `link.url` at the trust boundary; EPUB `xml:lang` escaped; stale "mutate in place" exporter comment corrected (it masked the High finding).
- **Verified N/A** — pdfjs-dist 6 has zero `new Function` call sites (eval path removed upstream), so the pdf.js eval-hardening item is closed by the dependency version.
- Gate: tsc 0, full `verify.sh` PASS including the new 5/14 suite.

## [3.3.0] — 2026-10-28

### Parallel batch: ink, tools, cleanup, compress (Task 28)
- **Ink smoothing (perfect-freehand)**: Pen and Marker now render as filled variable-width outlines (`getStroke()`; pen = velocity-thinned round caps, marker = butt-cap highlighter) instead of raw polylines. Annotation data model unchanged — `src/engine/ink.ts` gained `inkOutlinePath()` while `stylizeInk` stays for dashed/wavy styles and exporter parity.
- **Revision Cloud tool** (`ShapeType 'cloud'`): closed cloud of cubic-arc bumps around a dragged bbox; single source of truth `geometry.buildCloudArcs()/cloudPathData()` drives BOTH the canvas SVG and the pdf-lib `drawSvgPath` export (0.009 pt arc fidelity; rot>0 falls back to the straight border like polygon fill). Lives on Annotate (button) and Edit (Shapes dropdown).
- **Content eraser** (`eraser` annotation): Sejda-style raster eraser — brush strokes of opaque paper-white paint over page content, exported as white round-cap line ops so erased regions stay erased in the saved file. Distinct from the ink eraser (`eraseInkPass`), which still splits pen strokes.
- **Garamond removed entirely** (user decision over metric-clone work): font lists/maps cleaned; restored sessions migrate `garamond→times`; imported-PDF `EBGaramond` still coerces to Times on Edit Text re-detection.
- **DOCX→PDF rich content**: `docxChart.ts` (vector charts), `docxOmml.ts` (OMML equations linearized to readable text), `docxSmartArt.ts` (labeled node boxes) wired into `docxToPdf.ts` — previously skipped constructs now render.
- **PageCanvas.tsx split** (tech-debt #4): 2070-line god component → 347-line orchestrator + 20 focused modules under `src/components/pdfedit/canvas/` (per-family pointer hooks, per-type renderers, previews, handles). Zero behavior change; all suites re-verified green.
- **HistoryManager adaptive clone** (perf): snapshots clone via `structuredClone` when string-dominated (image dataUrls) and via the JSON round-trip when object-graph-dominated, chosen by a cached per-kind shape estimator (crossover ≈256 string-bytes/node); 64 MB mass budget enforced. Benched in `scripts/bench_history.ts`.
- **Toolbar dedup (user-reported)**: Organize toolbar no longer repeats the page-bar Rotate CCW/CW buttons; Export toolbar no longer repeats the global app-bar Save PDF button (Ctrl+S / app-bar Save remain the single save action).
- **Compress → image PDF color modes (user request)**: rasterize presets now take a color mode — Full color (JPEG), Grayscale (DeviceGray 8-bit, Flate), Black & white (DeviceGray 1-bit, Otsu threshold, Flate) — selected in the Compress modal; gray/B&W payloads are luma-converted and bit-packed in the exporter via native CompressionStream.
- Gate: `scripts/verify.sh` → VERIFY: PASS (hook contract now 17 members; suites incl. new `e2e_compress_toolbar.sh` 14/14 — which caught a real render-breaking bug where `PDFPageLeaf.newXObject()` uniquified image names and left the `/Do` op dangling).

## [3.2.0] — 2026-10-28

### Toolbar regroup & session-restore hardening (Task 27)
- **Callout moved from the Edit tab to the Annotate tab** (user request) — it now sits next to Sticky note in the comment-style tool group; Edit keeps Text / Edit text / Image / Sign / Link.
- Fixed the React *"A component is changing an uncontrolled input to be controlled"* warning (PropertiesPanel callout color inputs): annotations restored from OLDER persisted sessions carried `undefined` for additive fields (callout `fillColor`/`textColor`/`strokeColor`/`borderWidth`, etc.) because the persist middleware migrates pass-through.
- Root fix: `store.ts` `normalizeAnnotations()` — during session restore, every annotation's per-type additive fields are filled with the same defaults the creation code uses (callout, stamp, markup, draw, text, shape, whiteout, link, formfield, sticky). Defined values are never touched; the exporter now also can't receive `undefined` for restored annotations.
- Belt-and-braces: PropertiesPanel callout color/width inputs and the stamp date-text input coalesce `??` fallbacks at render.
- Full gate re-run: `scripts/verify.sh` → VERIFY: PASS (tsc strict 0, eslint clean, flatten-save 8/8, image-replace 13/13, annotate suite 21/21, zero page errors).

### Flatten on save (Task 25)
- New engine `src/engine/flatten.ts`: every source `/Annot` with an `/AP /N` appearance is painted into the page content stream on export (`cm = RectM · BBoxNorm · APMatrix`, rotation-safe), source form widgets burn their value appearances, links stay interactive, popups/hidden dropped; `/Filter`+`/DecodeParms` preserved for compressed appearances.
- "Flatten markups" toggle in the Export toolbar, **ON by default** (Acrobat-style; user complaint was the spec). Evidence: `e2e_flatten_save.sh` 8/8 + 17-check engine harness.

### In-place image XObject replacement (Task 26)
- Acrobat "Edit Image" semantics: `src/engine/imageReplace.ts` parses page `/Resources /XObject` image entries + `q/Q` `cm` placement scans → Select-click an image to see pixel dims/placement/encoding and replace it; the exported file REPOINTS the XObject dict entry in place (content stream untouched → position/size exact) and the UI letterboxes the replacement to the original aspect (no stretch). Evidence: `e2e_image_replace.sh` 13/13 incl. export parity.

### Drawboard annotation suite (Task 23)
- 15-tool suite: text-SNAPPED review markup (Highlight/Underline/Strikeout/Squiggle snap bar-for-bar onto detected text lines), polyline/polygon click-to-place + dashed borders, 6 dynamic stamps with frozen date, and the text callout (SVG leader box→knee→tip with independent drag handles + DOM text box). Evidence: `e2e_annotate_suite.sh` 21/21.

### Redact / Whiteout UX + true redaction (Tasks 20–21)
- Redact places BLACK boxes (Adobe-style), Whiteout stays white; both are directly movable (drag body) and resizable (corner handles) without switching tools; per-box cover color with White/Black presets.
- **True redaction**: `src/engine/redact.ts` content-stream glyph surgery (Tj/TJ rewrite with kerning compensation, Form XObject recursion) — glyphs under redact boxes are REMOVED from the export (copy/paste/search return nothing), fail-closed. Evidence: `e2e_redaction.sh` 10 checks + 7-suite harness.

### Multi-language OCR (Task 22)
- 28-language registry (`ocrLangs.ts`); `eng` pre-bundled 100% offline as default; other languages download traineddata once from jsDelivr (user-initiated) and cache in IndexedDB for offline reuse. Evidence: `e2e_ocr_langs.sh` 15/15.

### Preview infrastructure (Tasks 18/19/24)
- Dev-server supervisor (probe :3000 every 15s, self-healing restarts) replaced the fatal `db:push` boot path; persistent backup at `scripts/dev.sh.fixed` survives platform resets (`cp scripts/dev.sh.fixed .zscripts/dev.sh` to restore). Session autosave → IndexedDB with the legacy local copy superseded.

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
