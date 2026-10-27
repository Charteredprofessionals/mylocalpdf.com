# Worklog

---
Task ID: 1
Agent: main (Z.ai)
Task: Read docs.rar specification package and initialize build environment for PdfEditor

Work Log:
- Extracted docs.rar (44 spec files) to /home/z/my-project/upload/docs_extracted/docs/
- Read PRD.md, ARCHITECTURE.md, WORKFLOW.md, AGENTS.md, system-map.md, data-model.md, specs/schema.md, specs/sprint.md, invariants-and-gotchas.md, api-contracts.md, config-and-env.md, APP_TSX_STRUCTURE.md (core sections), IMPLEMENTATION_ROADMAP.md
- Ran fullstack init script; Next.js 16 + TS scaffold present at /home/z/my-project
- Installed: pdf-lib@1.17.1, pdfjs-dist@6.4.299, tesseract.js@7.0.0, jszip@3.10.2
- Copied pdf.worker.min.mjs, cmaps/, standard_fonts/ to public/pdfjs/

Stage Summary:
- Product: 100% client-side offline-first PDF editor (Adobe-style workflow). No server, no DB, no network for document data (invariant).
- Original spec targets Vite+React19; build target here is Next.js 16 App Router, fully client-side ('use client'), same engine architecture: custom useSyncExternalStore store, HistoryManager deep-clone 5-field snapshots, PdfEditError wrapping, pdf.js rendering, pdf-lib lossless export.
- Key decisions: annotation coords stored in per-page DISPLAY space (top-left origin, effective rotation applied); export converts display->user space via rotation mapping; OCR via tesseract.js is strictly opt-in CDN (ADR-008); password encryption omitted (pdf-lib cannot encrypt - not faked per sprint honesty rules).

---
Task ID: 2
Agent: main (Z.ai)
Task: Build the full PdfEditor application per the docs spec

Work Log:
- Engine layer (src/engine/): errors.ts (PdfEditError + ERROR_CODES), audit.ts (ring logger, 250 entries, JSON export), historyManager.ts (deep-clone snapshots, 5-field HistorySnapshot contract), storage.ts (IndexedDB pdfedito/workingState autosave+recovery, localStorage guarded LRU recents, prefs, theme, triggerAutoDownload store-level download helper), geometry.ts (display->user rotation mapping for /Rotate 0/90/180/270, verified by corner tracing), pdfRenderer.ts (pdf.js wrapper: loadDocument with base rotation capture, renderPageToCanvas w/ devicePixelRatio, thumbnails, extractPageText), pdfExporter.ts (lossless pipeline: page rebuild w/ reorder/delete/blank, rotation via setRotation(rotation-base), whiteout/shapes/pen/highlight/markup/images/text/sticky drawing, real AcroForm widgets (text/checkbox/dropdown) + widget /Rotate for rotated pages, /Link URI annots via context.obj, Bates w/ effective rotated dims (fix B9), watermark, mergePdfBytes, extractPagesBytes, imagesToPdfBytes, createBlankPdf; standard-14 font mapping; WinAnsi sanitizer)
- State (src/state/): store.ts (useSyncExternalStore external store, all mutations via commit() -> HistoryManager; page ops w/ annotation remap; backgroundTask registry; watermark/bates configs; replaceDocument for merge/image2pdf; autosave debounce), types.ts (full annotation union, PageInfo w/ baseRotation, BatesConfig, WatermarkConfig), cursorStore.ts (separate store for status-bar coords to avoid app-tree re-renders)
- UI shell (src/components/pdfedit/): PdfEditorApp (header w/ undo-redo-open-save, recovery banner on both welcome+editor, drag-drop overlay, keyboard shortcuts Ctrl+O/S/Z/Y/D/=/-/0, arrows nudge, Delete, Escape; wheel zoom w/ invert + sensitivity prefs; autosave; debugHook), ActivityRail (7 sections + settings), WelcomeScreen (dropzone, open/blank/image2pdf, recents), Toolbars.tsx (6 context toolbars incl Shapes/Forms dropdowns, color pickers), ThumbnailSidebar (cached thumbs, rotate/insert/delete, drag reorder), Viewport (PageBar + single/continuous w/ IntersectionObserver current-page tracking + scroll sync), PageCanvas (3-layer viewport: pdf.js canvas / annotation overlay / selection gizmos; creation for text/shapes/line/arrow/pen/highlight/underline/strikethrough/whiteout/link/formfield/sticky; move/resize w/ pointer capture; inline contentEditable text editing; form widgets interactive on-screen; lazy page render), PropertiesPanel (per-type props), StatusBar (cursor coords via cursorStore, bg task progress), Toast
- Modals (10): base Modal w/ focus trap + ESC; Signature (draw pad w/ smooth strokes, type w/ cursive font, upload; transparent PNG stamp center-page); Settings (4 tabs: 5 theme cards, mouse+keyboard prefs incl wheel-zoom invert/sensitivity/profile, Bug & Crash Capture ring log w/ Export JSON/Clear, shortcut cheat sheet); PageReorganizer (Orig #N badge + Page N current label per ARCH §8, drag reorder); Merge (pdf-lib copyPages append, rotation preserved, doc replace); ExtractPages (range parser 1-3,5); ImageToPdf (multi-image, page sized to image); Watermark (text/size/color/opacity/rotation, applied on export); Bates (prefix/suffix/start/digits/position, live preview, effective-dims placement); Link (URL edit for link annots); TextExtract (embedded text extraction all/current pages + opt-in Tesseract OCR w/ consent gate, background task, store-level auto .txt download)
- Styles: design-tokens.css (5 full token sets: light/sepia/nordic/dark/oled via body.theme-*), app.css (~1000 lines editor UI)
- Wired src/app/page.tsx + layout.tsx (metadata, theme-dark default body class) + globals.css imports
- Fixed during build: union Omit/Partial distribution (distributive helper), pdfjs v6 render() requires canvas param, stale preview closure in pointerup (draft moved to ref), setPointerCapture try/catch for synthetic pointers, recovery banner placement (was editor-only, now also on welcome), Toast/Thumb setState-in-effect lint rules, commit() arg order in rotate actions
- E2E verified via agent-browser: welcome render, PDF drag-drop open, text tool create+type+commit, empty-text auto-delete, undo/redo chain (2-level transactional), whiteout drag, ellipse drag, pen freehand, highlight multiply-blend, signature draw->insert, Save PDF real download (test-doc-edited.pdf), debugExport %PDF header (2.5KB clean -> 2.9KB with annotation -> 9KB with Bates+watermark), reorder pages w/ annotation remap, insert blank/delete page + undo, rotate 90 with correct annotation remapping in display space, continuous mode, 5 themes (light applied), Settings tabs + diagnostics log, reorganizer badges, extract text (correct text layer), session autosave -> reload -> banner -> restore (annotations + rotation preserved), page ops via thumbnails
- Lint: 0 errors 0 warnings. tsc: clean (excl. pre-existing examples/skills). dev.log: no runtime errors.

Stage Summary:
- Deliverable: fully working PdfEditor SPA at / (Next.js 16 App Router, ~7000 LOC across 24 app files), spec-faithful to docs: same store architecture, 5-field history snapshots, lossless pdf-lib export with real AcroForm/links, Bates rotation fix, 5 themes, diagnostics, session recovery, opt-in OCR.
- Known scope decisions (documented, honest): password encryption omitted (pdf-lib cannot encrypt); radio form fields omitted (text/checkbox/dropdown shipped); redaction is opaque-box visual redaction (text-removal B2 not in v1); OCR language data via CDN is strictly opt-in per ADR-008.
- Dev server running on port 3000; preview via preview panel.

---
Task ID: 3
Agent: main (Z.ai)
Task: Add Sejda/Acrobat-grade PDF editing capabilities (v3 sprint)

Work Log:
- Read COMPETITIVE_GAP_ANALYSIS.md + EDITOR_SUBTOOLS_AUDIT.md; mapped gaps to build scope: B4 (edit existing text), B1 (encryption), Split/Compress/Crop/HeaderFooter/ExtractImages/Unlock/Flatten
- Installed @cantoo/pdf-lib@2.11.1 (encryption-capable pdf-lib fork; AES-256 standard security handler)
- types.ts: ToolType += edittext|crop; PageInfo.crop? (display-space CropRect); WhiteoutAnnotation.fill?; HeaderFooterConfig
- store.ts: ModalId += split|compress|protect|headerfooter|extractimages|password; addAnnotations (atomic multi-insert); setPageCrop/setAllPagesCrop/clearAllCrops; setHeaderFooter/setFlattenForms; passwordGate state; openBytes refactor; openFile detects PasswordException -> password gate; openWithPassword
- NEW engine/textEdit.ts: pdf.js textContent -> display-space line reconstruction (perpendicular-axis grouping, Util.transform math), hit-test, font family/weight/italic detection via commonObjs real font names, canvas pixel sampling for text/background colors
- NEW engine/protect.ts: encryptPdfBytes (AES-256, permissions incl. printing/copying/modifying/annotating/fillingForms/documentAssembly), isPdfEncrypted
- pdfRenderer.ts: loadDocument password param + PasswordException rethrow unwrapped; renderPageToDataUrl format/quality params; extractEmbeddedImages (operator-list scan, decode warm-up render, objs+commonObjs stores, bitmap/RGB/gray/RGBA to PNG)
- pdfExporter.ts: /CropBox application (display->user mapping both build paths); drawHeaderFooter w/ token expansion ({{page}}/{{pages}}/{{date}}/{{file}}), rotation-aware, top/bottom/both bands; flattenForms (form.flatten()); whiteout fill color; rasterizeToPdfBytes (DPI+JPEG rebuild for Compress/Unlock); FIXED latent bug: form fetched from pre-target doc (cross-doc widget refs) — now from final doc
- PageCanvas.tsx: edittext tool (hover line highlight w/ 80ms throttle+cache, click -> inline contentEditable styled to detected font/size/color/bg, Enter commits, Esc cancels, empty->erase, commit = whiteout(bg-matched fill)+text pair in ONE history entry); crop tool (drag rect w/ pointerup final-position fix, dim-outside overlay, confirm bar This page/All pages/Cancel); whiteout overlay honors fill
- NEW modals/AdvancedModals.tsx: SplitModal (every N / each page / custom ranges / extract selection; multi-output ZIP via jszip, single output direct PDF), CompressModal (extreme/balanced/high rasterize presets + lossless optimize, before/after size report), ProtectModal (password+confirm+6 permissions, bakes current edits then encrypts, downloads -protected.pdf), HeaderFooterModal (3 slots+tokens, band/size/margin/color/range, Remove), ExtractImagesModal (bg task, per-page PNGs in ZIP), PasswordModal (unlock gate, wrong-password retry)
- Toolbars: Edit += Edit text/Crop/Header & footer; Organize += Split PDF/Compress/Reset crop; Protect += Protect/Rebuild decrypted/Header-footer; Export += Flatten forms toggle/Extract images/Compress
- exportActions.ts: savePdfNow passes headerFooter+flattenForms; rebuildDecryptedCopy (rasterize unlock)
- debugHook.ts: added debugExportFull + debugVerifyExport (export->pdf.js round-trip: page text + cropbox view) for E2E
- Fixed during build: @cantoo encrypt API verified from node_modules types; PasswordException swallowed by wrapError (rethrow unwrapped); openWithPassword never passed password to loadDocument; extractEmbeddedImages returned [] because pdf.js populates page.objs only when operator list is CONSUMED (added 32px decode warm-up render) and objs.get throws when unresolved (try both stores); pointerup crop rect uses release coords (fast drags outrun move events); JSX fragment typos in 5 modal buttons; React hooks lint (setState-in-effect, unused imports)
- E2E verified via agent-browser: text edit hover+inline editor+replace+undo (2 annotations committed atomically); crop drag->confirm->applied, CropBox round-trip EXACT ([100,192,512,692]); split every-2 -> "Split into 2 PDFs — downloading zip"; compress balanced w/ honest 2.5KB→77.8KB report; protect AES-256 download; password gate -> wrong pw rejected -> test123 unlocked AES doc rendering "Secret page 1 of 3"; header/footer verified in exported PDF text: "Q3 Report Page 1 of 3 10/26/2026" w/ tokens expanded; extract images "1 image(s) extracted" (text-only doc correctly reports 0); flatten forms toggle wired
- Lint: 0 errors. tsc: clean (excl. pre-existing examples/skills). dev.log: no runtime errors.

Stage Summary:
- Deliverable: PdfEditor v3 — Sejda/Acrobat-grade editing capabilities on top of v2, all client-side/offline: edit existing text (B4 closed, whiteout+replace honest approach), real AES-256 password protection (B1 closed), Split ZIP, Compress (rasterize presets + lossless), Crop (true /CropBox), Header & Footer (token-based, lossless), Extract images, Unlock (password open + rasterize rebuild, honestly labeled), Flatten forms on export.
- Honest scope notes: text edit = background-matched cover + re-draw (not content-stream glyph surgery); Unlock rebuild is rasterize-based (no text layer); redaction remains visual (B2 rasterize-destroy option deferred); signatures remain visual (B3 PAdES deferred).
- Known quirk: pdf.js getTextContent clips items to page view on cropped pages (verification artifact only — rendering unaffected).

---
Task ID: 4
Agent: main (Z.ai)
Task: Exhaustive project-wide audit — risky execution patterns, dynamic code evaluation, injection vulnerabilities, bug & edge-case inspection

Work Log:
- Read all 40 app source files in full (~7,900 LOC): engine/, state/, components/pdfedit/ + modals, app shell, next.config, Caddyfile, .env, prisma
- Ran 12 ripgrep pattern batteries (eval-family, HTML sinks, workers/postMessage, network, navigation, storage, dynamic import, server exec, prototype pollution, ReDoS, ignoreEncryption, blank-target) — every hit manually reviewed
- Dependency audit: npm audit → 32 advisories (2 critical: next/next-auth); reachability pass showed all criticals except Next.js itself are unused scaffold deps
- EXPERIMENTAL VERIFICATION of encrypted-source export bug (scripts/audit-verify-encrypted-export.mjs): unlock-then-save silently produced corrupt PDF (flate decode failure, empty pages) — reproduced on upload/test-encrypted.pdf
- Applied 9 fixes: (1) assertNotEncrypted guard at all 7 ignoreEncryption sites (export/merge/split/protect); (2) NEW src/engine/sanitize.ts isSafeLinkUrl allowlist applied to 2× window.open + LinkModal + PDF /URI export; (3) thumbnail cache keyed by pdf.js fingerprint + 500-entry cap; (4) OCR tesseract worker terminated in finally; (5) password-protected autosave no longer deleted on failed restore; (6) canvas side≤8192px/area≤32MP clamps + degenerate-box detection in pdfRenderer + PageCanvas blank path; (7) loadPrefs per-field schema validation; (8) zero-pixel image stamp guard; (9) security headers in next.config.ts (nosniff, DENY, referrer-policy, permissions-policy)
- Validation: tsc 0 src errors, eslint clean, dev.log no runtime errors, guard verified on encrypted+control fixtures
- Generated 15-page audit report PDF (report brief: ReportLab body 14pp + Template 07 Crystal Blue cover via html2poster, pypdf merge): all gates PASS (code.sanitize, poster_validate, cover_validate, meta.brand, pages.clean 0 blank, font.check 0 issues, toc.check + toc_validate clean, pdf_qa PASS)

Stage Summary:
- Verdict: 0 dynamic-code-evaluation exposure; no classical injection sinks in app code (XSS closed by React + innerText commits); 2 HIGH (encrypted-export corruption, link URI scheme) both FIXED+verified; 5 MEDIUM (3 fixed: thumbnail cross-doc contamination, OCR worker leak, autosave data loss; 2 open: reorder remap ambiguity B9/R2, reorganizer render burst B10/R3); 7 LOW (4 fixed, 3 open: history memory R5, autosave churn R7, debug hook R6)
- Open recommendations R1-R10 documented in report §9.1 (lazy page enumeration, permutation-based reorder remap, sequential thumbs, MIME/size validation, history memory cap, debug hook dev-only, autosave dirty flag, self-host OCR assets + SRI, dependency prune + Next bump, nonce CSP)
- Deliverables: download/PdfEditor-Security-Audit-Report.pdf (15pp), download/PdfEditor-Security-Audit-Cover.html; scripts/audit-verify-encrypted-export.mjs + gen_audit_report.py + audit_cover.html + merge_audit_report.py retained for iteration

---
Task ID: 5
Agent: main (Z.ai)
Task: Solve all open audit issues (R1–R10) — post-audit remediation sprint

Work Log:
- R1 (pdfRenderer.ts): MAX_PAGES=2000 ceiling with explanatory PdfEditError (thrown BEFORE enumeration; PasswordException path untouched), event-loop yield every 32 pages during PageInfo enumeration.
- R2/B9 (store.ts): reorderPages now maps old→new indices via OBJECT IDENTITY (splice moves the same references) instead of ambiguous (originalIndex, isBlank) matching; added from/to bounds guards. Same identity remap added to applyPages (PageReorganizer path) gated on full-permutation detection.
- R3/B10 (DocumentModals.tsx): PageReorganizer thumbnails rendered through a concurrency-2 sequential pump with a ref-keyed cache (key includes rotation) — no more Promise.all burst on every drag; failed renders cached as empty to avoid retry loops.
- R4 (sanitize.ts + 3 call sites): shared validateImageFile (MIME allowlist PNG/JPG, 0-byte check, 25 MB cap) applied to toolbar insertImage, ImageToPdfModal, SignatureModal upload.
- R5 (historyManager.ts): measured deep-clone (single JSON round-trip returns size), per-snapshot mass accounting, 64 MB combined undo+redo budget — oldest snapshots dropped on overflow (length limit 100 kept); approxBytes getter exposed.
- R6 (PdfEditorApp.tsx): installDebugHook gated behind process.env.NODE_ENV !== 'production'.
- R7 (store.ts): dirtySinceAutosave flag — set on commit/undo/redo/replaceDocument, cleared on openBytes/createBlank/restoreSession/autosave; autosave() early-returns when clean. Verified E2E: workingState EMPTY after open, exactly 1 entry after first committed rotate.
- R8 (public/ocr/ + ProtectModals.tsx): self-hosted Tesseract — worker.min.js (109 KB), ALL core WASM variants (43 MB) from the pinned tesseract.js-core package, eng.traineddata.gz (2.9 MB, 4.0.0_best_int) downloaded from the same CDN path v7 defaults to; createWorker now passes workerPath/corePath/langPath + workerBlobURL:false. SRI note documented honestly: tesseract.js internal fetch/importScripts have no SRI hooks — same-origin + CSP is the integrity mechanism. Consent copy reworded (offline, ~3 MB bundled).
- R9 (package.json + scaffold prune): removed 33 unused runtime deps (next-auth, sharp, all @radix-ui/*, @dnd-kit/*, recharts, zod, zustand, framer-motion, @mdxeditor/editor, react-syntax-highlighter, @prisma/client, prisma, uuid, z-ai-web-dev-sdk, …); deleted unused scaffold (40 shadcn ui components, hooks/use-toast+use-mobile, lib/utils+db, prisma/, db/, dead v3-style tailwind.config.ts — Tailwind v4 is CSS-first via globals.css @theme). Kept genuinely used: @cantoo/pdf-lib, pdf-lib, pdfjs-dist, jszip, tesseract.js, lucide-react, next, react, react-dom.
- Next.js bumped 16.1.1 → 16.4.3 (audit: fixed line for the CRITICAL Next advisories incl. "XSS in App Router using CSP nonces" — prerequisite for R10; eslint-config-next matched). npm audit: 32 advisories → 0 vulnerabilities.
- R10 (src/proxy.ts + next.config.ts + tsconfig): nonce-based CSP middleware (Next 16 proxy.ts convention; mod.proxy||mod.default contract verified in dist) — script-src nonce+strict-dynamic+wasm-unsafe-eval, worker-src self blob:, img-src self data: blob:, connect-src self, object-src none, frame-ancestors none; dev-only unsafe-eval + ws:. KEY FIX: root layout reads nonce from headers() — nonce CSP requires DYNAMIC rendering (static prerender produced nonce-less HTML and strict-dynamic silently blocked all scripts → app never hydrated). ignoreBuildErrors restored to false (build is now a TS gate); tsconfig excludes examples/skills/scripts/tests/upload/mini-services/tool-results. Also migrated middleware.ts → proxy.ts (Next 16 deprecation).
- BONUS BUG FOUND+FIXED (Modals.tsx): modal switcher had NO case for 'imagetopdf' — the Image → PDF toolbar button set store.modal but rendered nothing; feature was unreachable. Added the case + exhaustive-switch guard (const _exhaustive: never) so any future ModalId without a case is a compile error.
- BONUS LINT FIX (PageCanvas.tsx): react-hooks v6 (via eslint-config-next 16.4.3) flagged set-state-in-effect; converted tool-change resets to the documented reset-during-render pattern + separate ref-sync effect.
- VALIDATION: tsc --noEmit clean; eslint 0 problems; next build passes WITH TypeScript gate enabled; production E2E (agent-browser): CSP nonce stamped, app fully interactive under strict-dynamic, PDF open/render/thumbs OK, Save PDF OK ("PDF exported"), reorganizer drag→apply→undo OK, OCR ran 100% self-hosted (zero non-localhost requests; only /ocr/worker.min.js), window.__pdfedit undefined in prod, R4 rejects non-image with toast and accepts PNG→"Images.pdf" conversion, autosave dirty-flag verified via IndexedDB, 0 console CSP violations, dev-mode smoke test clean (npm run dev interactive, __pdfedit present in dev only).

Stage Summary:
- All 10 audit recommendations (R1–R10) implemented and verified; both open MEDIUM bugs (B9/R2 reorder remap, B10/R3 render burst) fixed; 3 open LOW items (R5 history memory, R6 debug hook, R7 autosave churn) fixed; npm audit now 0 vulnerabilities on Next 16.4.3.
- Two new bugs discovered during remediation E2E: unreachable Image→PDF modal (fixed + exhaustiveness guard) and static-prerender nonce blindness under strict-dynamic CSP (fixed via headers()-driven dynamic render — required for any nonce CSP on App Router).
- Honest scope notes: R8 SRI is satisfied via same-origin + CSP (tesseract.js exposes no SRI hooks); R1 is a hard ceiling + yielding enumeration (full lazy per-page hydration deferred — continuous-scroll layout needs all page dims upfront).
- Deliverable state: PdfEditor v3.1 — audit-clean, CSP-hardened, offline-first (zero third-party requests at runtime), dev server on :3000.

---
Task ID: 6
Agent: main (Z.ai)
Task: Fix UI/UX bug — toolbar dropdowns (Theme/Shapes/Forms) hidden behind workspace

Work Log:
- Root cause: .toolbar { overflow-x: auto } forces overflow-y to compute to auto (CSS Overflow spec), making the 46px toolbar a two-axis clip container; .tool-dropdown (absolute, top: calc(100%+4px), z-index 80) extending below was clipped — a stacking problem, so z-index could not help.
- Fix (src/components/pdfedit/Toolbars.tsx): rewrote Dropdown as a portal (createPortal to document.body) with position:fixed anchoring — measures trigger via getBoundingClientRect, flips upward when space below is insufficient, clamps to window edges (8px margins), repositions on scroll (capture) + resize, closes on Escape / outside mousedown (outside-close treats the portalled menu as "inside"), auto-closes if trigger unmounts or becomes zero-size.
- Fix (src/styles/app.css): added .tool-dropdown.portalized { position: fixed; z-index: 150; max-height: min(60vh, 420px); overflow-y: auto } — above canvas layers (<=90) / below drop overlay (200), modals (300), toast (400).
- Lint fix: react-hooks v6 set-state-in-effect — removed anchor reset from layout effect (stale anchor is invisible while closed and recomputed pre-paint on reopen).
- E2E (agent-browser): Theme menu = portal to BODY, fixed, z150, fullyInViewport true, onTopAtCenter true, 5 items; click "Dark" -> body class theme-dark + auto-close; Shapes (4 items) + Forms (3 items) verified in-viewport/on-top; Escape closes; outside mousedown closes; 480px viewport -> right-edge clamp (menuRight 472 <= 472 limit); menu follows window resize while open; 0 page errors, 0 console errors, dev.log clean.
- Screenshots: download/theme-dropdown-fixed.png, theme-dropdown-narrow.png, theme-dropdown-open.png

Stage Summary:
- All three toolbar dropdowns (Theme, Shapes, Forms) now render above the workspace regardless of toolbar overflow scrolling; one shared-component fix covers the whole class. tsc + eslint clean.

---
Task ID: 7
Agent: main (Z.ai)
Task: Advanced OCR pre-processing for skewed/low-contrast scans (verify pasted "complete" report → implement for real)

Work Log:
- VERIFIED PASTED REPORT = FALSE: src/engine/ocrEngine.ts did not exist; preprocessImageForOcr/performDetailedOcr/performPageOcr nowhere in src. Real OCR pipeline was ProtectModals.tsx runOcr feeding renderPageToDataUrl output straight into worker.recognize with ZERO pre-processing (and prior OCR E2E had only verified network isolation, never text quality).
- NEW src/engine/ocrEngine.ts (self-contained, ~460 LOC): BT.601 grayscale; percentile contrast stretch (1/99.5, skips full-range images); Otsu binarization (plateau-midpoint convention); 3x3 binary speckle denoise; Postl projection-profile DESKEW (block-max downscale to 220px, coarse 1° sweep -12..+12 then 0.25° refinement, shear-profile scoring, corrective rotation = -estimated angle, skipped below 0.4°); canvas glue (area-capped source canvas, bounds-expanding rotate, loadImageFromUrl); stats object (stretch bounds, otsu, denoised count, deskew angle/applied, ms).
- Integration (ProtectModals.tsx): OCR now renders PNG (was JPEG q0.72 — binarization-friendly edges); optional enhance step (loadImageFromUrl -> preprocessImageForOcr -> PNG); "Enhance scans" checkbox default ON; per-run audit log 'ocr-enhance' with deskew count/max angle/otsu/ms; toast reports deskewed pages.
- BUG FOUND+FIXED 1: Otsu returned first spike on perfectly bimodal histograms — now returns midpoint of the optimal plateau.
- BUG FOUND+FIXED 2 (caught by E2E, unit tests passed but OCR output was garbage): imgData.data.set(gray) writes the w*h gray buffer SEQUENTIALLY into the w*h*4 RGBA buffer, scrambling RGB and corrupting alpha (gray values become per-pixel alphas; Otsu output {0,255} made page 1 mostly transparent -> Tesseract saw nothing). Fixed with writeGrayToRgba (channel-replicated, opaque).
- Unit tests (scripts/test_ocr_preprocess.mjs via tsc standalone emit scripts/.ocrbuild, 10/10 PASS): Otsu bimodal split, percentile bounds, stretch full-range, speckle removal/blob preservation, deskew estimation +4°/-3°/0° (sign convention verified), binarize split.
- Fixtures (scripts/gen_degraded_scan.py, PIL): upload/degraded-scan.pdf (Δ70 contrast, 4.5° skew p2) + upload/degraded-scan-hard.pdf (Δ36, 8° skew p2, 4000 specks) + ground truth.
- E2E A/B (agent-browser, real app OCR, word recall vs ground truth): moderate fixture both 100% (baseline had char errors: "py finance", case loss); HARD fixture ENHANCED 100% vs BASELINE 82% (-18pt), enhanced page-2 text near-perfect ("Purchase order 48291 approved by finance") vs baseline mangled ("26251 oproved"). Audit log verified deskew detection: max 4.5° and 8.0° on the two fixtures, ~300-450ms/page.
- Validation: tsc 0 src errors, eslint clean, dev.log clean.

Stage Summary:
- Advanced OCR pre-processing is NOW REALLY implemented (the pasted completion report was fictitious): contrast stretch + Otsu binarize + denoise + projection-profile deskew, integrated with toggle + observability. Measured improvement on heavy scans: 82% -> 100% word recall; clean pages unaffected (deskew auto-skips <0.4°, stretch auto-skips full-range).
- Honest notes: Tesseract's internal deskew already tolerates moderate skew (both engines 100% on 4.5° fixture) — the pipeline's value is on heavy skew/contrast/noise, where the gain was measured; specks intentionally left in fixture partially survive as noise chars (real-world scanner dust is sparser); single-language (eng) unchanged.

---
Task ID: 8
Agent: main (Z.ai)
Task: Fix "highlight and pen tools show the result directly, no smooth animation of writing lines"

Work Log:
- Root cause (PageCanvas.tsx): the live-drag preview renderer handled whiteout/shape/markup drafts but had NO branch for type 'draw' (pen/highlighter) — setPreview(drawDraft) fired on every move yet rendered nothing; ink only appeared on pointerup via store.addAnnotation(). Hence "result pops in directly".
- Fix 1 — live freehand preview: added a draw branch to the preview renderer using the SAME geometry math as the committed annotation (points bbox + strokeWidth pad, polyline, strokeOpacity 0.4 + mixBlendMode multiply for highlighter, 1.0 for pen; single point renders a round <circle> dot). Preview left/top/width/height identical to post-commit rendering so the stroke never jumps on release.
- Fix 2 — smoothness: pointerdown now seeds the draft + preview instantly (ink dot under the tip on press); pointermove coalesces raw samples via getCoalescedEvents() (high-Hz pens/mice emit several events per displayed frame) with 0.05pt dedupe, and React updates are batched to one per animation frame via requestAnimationFrame (stable draft object, points copied at flush). Pending RAF is cancelled on pointerup and unmount cleanup.
- Fix 3 — tail fidelity: pointerup synchronously flushes remaining points and incorporates the release position (same pattern as the crop tool's fast-drag guard) so fast strokes don't lose their tail; commit path unchanged.
- Fix 4 — touch/pen UX: new .annotation-layer.tool-active class (creation tools only) sets touch-action: none (drag = ink, never scroll) and now owns the crosshair cursor — previously crosshair mislabeled select mode too. .creating kept as an inert interactive marker.
- TS fix: pointerdown drag literal typed as NonNullable<typeof drag.current> so points/draft optional fields are assignable.
- E2E (scripts/e2e_live_ink.sh, agent-browser + real CDP mouse): 17/17 PASS — press shows instant dot; mid-drag polyline rendered with 6 points tracking an exact zigzag; commit seamless (preview points == committed points, preview element removed); highlight live ink stroke-opacity 0.4 + multiply mid-drag + commits as tool 'highlight'; synthetic release 60px past last move → committed last point exactly (150,450) (tail flush); whiteout live preview regression intact; overlay has tool-active class; 0 page errors, 0 console errors, dev.log clean.
- Screenshots: download/pen-live-preview.png (mid-draw ink, title bar "0 annotations" = live preview proof), download/highlight-live-preview.png (translucent live band), download/draw-tools-final.png.

Stage Summary:
- Pen and highlighter now draw progressive live ink that follows the pointer 1:1 (RAF-paced, coalesced-event sampled), with instant press feedback, seamless commit and tail capture; shape/whiteout/markup previews unchanged. tsc + eslint clean.

---
Task ID: 9
Agent: main (Z.ai)
Task: Implement the missing "Crop margins" submenu (user screenshot: Top/Bottom/Left/Right margins + All/Odd/Even scope + Apply Crop to Document)

Work Log:
- Confirmed the feature did not exist anywhere (grep found no margins-based crop); store only had setPageCrop/setAllPagesCrop/clearAllCrops. Exporter already maps page.crop -> /CropBox (applyCropBox), so the new feature only needed margins->rect logic + UI + preview plumbing.
- geometry.ts: cropFromMargins(width, height, margins) — trims each edge inward in effective (rotated) display space, clamps so the kept area never degenerates below 12pt (same floor as the interactive crop tool); non-finite/negative inputs guarded.
- store.ts: setCropMargins(margins, scope 'all'|'odd'|'even') — 1-based display parity (odd = index 0,2,…), single commit('cropMargins') = one undo step, toast "Crop applied to N page(s)", clears the preview; setCropMarginsPreview + AppState.cropMarginsPreview {pageIndex, rect} (visual-only, identity/dedupe-checked, no history).
- NEW CropMarginsPanel.tsx: 4 numeric margin inputs (spinners hidden, select-on-focus), All/Odd/Even segmented radiogroup, live schematic (aspect-correct page box, hatched margin bands, dashed keep rect), "N pages targeted · result ≥ W × H pt" meta computed as the WORST case across targeted pages (mixed page sizes), degenerate-crop warning + disabled apply (<24pt), Apply = setCropMargins + audit logAction('crop-margins', scope/pages/margins) + close.
- Toolbars.tsx: "Crop margins ▾" Dropdown in the Organize toolbar (portalized — cannot be clipped by toolbar overflow; active while any crop exists). Generic Dropdown upgrade: ResizeObserver on the menu re-anchors when panel height changes dynamically.
- PageCanvas.tsx: cropShown chain now cropDraft ?? cropMarginsPreview.rect (matching page) ?? cropConfirm ?? page.crop — the open panel streams a real on-page preview (dim margins + dashed keep-rect) without touching history.
- BUG FOUND+FIXED (debugHook.ts): debugExportFull returned a raw latin1 binary string in its `b64` field (docstring promised base64; atob consumers would crash with InvalidCharacterError) — now btoa-encodes properly.
- E2E (scripts/e2e_crop_margins.sh): 18/18 PASS — panel opens portalized with 4 inputs + 3 scopes; filling 40/40/50/50 sets live preview rect {50,40,512,712} and on-page overlay; odd-scope apply crops pages 1+3 only (page 2 untouched), toast, panel closes, preview cleared; exported /CropBox verified through pdf.js round-trip (debugVerifyExport page1View == [50,40,562,752]) — NOTE: plain-text /CropBox byte search is invalid because pdf-lib saves with useObjectStreams (Flate-compressed); single undo reverts the whole batch; even-scope crops page 2 only; margins 595/595 → warning + disabled apply; Escape closes; 0 page/console errors, dev.log clean.
- E2E-script gotchas hit (test bugs, not app bugs): agent-browser eval requires explicit IIFE invocation `(() => …)()` — a bare function expression returns {} without running (caused a false "Escape doesn't close" and a debug session of empty results); the crop dim bands are children of .page-wrap, not .annotation-layer.
- Screenshots: download/crop-margins-panel.png (closed state), crop-margins-preview.png (panel + live on-page preview with dimmed margins), draw-tools-final.png unchanged.

Stage Summary:
- The Crop margins submenu is now fully implemented: margins-based crop with All/Odd/Even page scoping, live on-page + schematic preview, worst-case result readout, degenerate-crop guard, single-step undo, and /CropBox export verified end-to-end. tsc + eslint clean; 18/18 E2E.

---
Task ID: 10 (session restore) + 12
Agent: main (Z.ai)
Task: Restore workspace after sandbox wipe; start preview for user's Vitae PDF; implement Task 12 — scanned-documents notice (Sejda parity) + Sejda-style text locate UX

Work Log:
- SANDBOX RECOVERY: /home/z/my-project had been wiped (only .git/uploads/docs survived). Found the intact project at /tmp/my-project (pdfeditor v3.1.0 + worklog through Task 9) and rsync-restored it. npm install re-run; removed unused template scaffolding (src/components/ui/, hooks/use-toast, lib/db+utils, tailwind.config.ts) that broke tsc (deps not installed, never imported by the app).
- TASK 12 IMPLEMENTED:
  (A) src/engine/textEdit.ts — isPageScanned(pdfDoc, idx): page is "scanned" when <20 non-ws text chars AND operator list paints an image XObject (OPS via lazy getPdfJs; pdfjs 6 has no paintJpegXObject). Memoized per doc+page. isDocumentScanned: samples up to 5 leading pages, doc is scanned when ≥half are — robust against image-only covers.
  (B) ScannedNotice.tsx — modal with EXACT copy: "Scanned documents are not supported" / full body as specified / "Don't show anymore" (localStorage pdfedit.scanNotice.dismissed) / inline "learn more why?" expansion (raster-vs-text-layer, Protect → Advanced OCR pointer, what still works). New ModalId 'scanned' + Modals.tsx case (exhaustive switch).
  (C) PdfEditorApp — notice opens at load for scanned docs (once per file per session, scanShownForRef); Edit Text activation on scanned doc → notice, or honest toast once dismissed. BUG FOUND+FIXED: stale docScanned verdict from document A could fire the notice for document B while B's detection was in flight — added scannedForRef per-file verdict keying.
  (D) PageCanvas Sejda parity — dual-mode Text tool (click detected line → in-place editor; empty click → new text box); too-small guard ("Text is too small to edit. Please zoom in and try again", fontSize*zoom<5); OCR-aware no-hit toast ("No editable text here — scanned pages need OCR first (Protect → Advanced OCR)"); locate mode: all detected lines get faint dashed outlines while a text tool is active (LOCATE_MAX 140, z 69 under hover 70); hover box + dashed editor outline shared by Edit Text and Text.
  (E) app.css — .edittext-locate (35% dashed), .edittext-editor outline solid→dashed, .scanned-notice-* styles.
- USER FILE ANALYSIS: upload/"Vitae Healthcare Audit Report AY 26-27.pdf" — ALL 11 pages have ZERO text characters (pure raster scan) → the scanned notice legitimately fires for it; candidate for Protect → Advanced OCR.
- E2E (scripts/e2e_task12_scanned.sh): 20/20 PASS, 0 page/console errors — vitae notice at load + Got it; test-doc no notice; locate outlines on both text tools; hover tracks line; click opens editor ("Form area below"); too-small guard toast; empty click creates text box + undo; degraded-scan notice with exact title/body; learn-more expands (4 bullets); dismissal persists across reload; dismissed → reopen silent + edittext toast; vitae edittext → honest no-text toast. tsc 0 errors, eslint clean.
- DELIVERABLES: download/pdf-editor-workspace.zip (28MB, 418 files — src+public+scripts+tests+upload+configs, excludes node_modules/.next/.git/skills/platform dirs); screenshots task12-scanned-notice.png, task12-learn-more.png, task12-locate-mode.png; dev server live on :3000.

Stage Summary:
- Workspace restored from /tmp survivor copy; Task 12 complete: Sejda-parity scanned-documents notice (exact copy, dismissal persistence, inline learn-more), per-file detection (majority of 5-page sample, immune to image covers), dual-mode Text tool, zoom guard, OCR-aware toasts, and locate-mode dashed outlines. 20/20 E2E; tsc+eslint clean; app serving on :3000 with the user's Vitae PDF testable via Open.

---
Task ID: 14
Agent: main (Z.ai)
Task: (1) Configure Properties→text font list (Calibri/Arial/Helvetica/Verdana + Times New Roman/Garamond/Georgia); (2) user-reported: Advanced OCR never implemented in editing/conversion; (3) page navigation < > broken; (4) integrate uploaded reference engines (engine.rar).

Work Log:
- SANDBOX CRASH RECOVERY: previous session's crash reverted node_modules, public/fonts/*.ttf, public/{degraded-scan,vitae}.pdf, tailwind.config removal, and ALL font-feature source edits (types.ts/pdfExporter/textEdit/PropertiesPanel/app.css). Everything re-applied from conversation context; deps reinstalled (incl. @pdf-lib/fontkit, docx@9.5.1); unused shadcn scaffold (src/components/ui, src/hooks, src/lib) deleted + 11 unused deps pruned to restore clean tsc.
- FONTS (re-applied): 18 metric-clone TTFs in public/fonts (Carlito→Calibri, Liberation Sans→Arial/Helvetica, Tinos→Times, DejaVu→Verdana/Georgia); FontFamilyKey +7 named keys; FONT_FAMILY_CSS/LABELS/GROUPS/TTF tables; grouped Font dropdown (Sans-Serif—Clean & Modern ×4 / Serif—Classic ×3 / Other ×4); pdfExporter registerFontkit + subset TTF embedding (Garamond → Standard-14 Times fallback); textEdit.familyFromName detects named fonts (squashed names: ArialMT, LiberationSans, DejaVuSerif); @font-face webfonts in app.css.
- NAVIGATION: reproduced + verified < > work in both view modes; real weakness found & fixed — continuous-view IntersectionObserver could bounce currentPageIndex back mid-scroll (700ms fixed suppress too short) → replaced with scrollend-based guard (1500ms fallback); added ArrowLeft/Right + PageUp/Down keyboard nav (guarded against input/textarea/contenteditable focus). User's report likely stemmed from the torn dev-server state during the crash.
- OCR RECOGNITION ENGINE (src/engine/ocrRecognize.ts): performPageOcr(canvas, pageIndex, scale, onProgress, lang, enhance) → OcrWordItem[] {str,x,y,w,h,fontSize,isBold,isItalic,confidence}; worker-per-language singleton cache (self-hosted /ocr/ worker+lang, LSTM_ONLY), blocks-traversal for word boxes, font_name styling, px→pt mapping via scale, reading-order sort; terminateOcrWorker().
- SEARCHABLE PDF / ADVANCED OCR EDITING (src/engine/ocrLayer.ts): buildSearchableOcrPdf — render→enhance→recognize→burn INVISIBLE text layer (pdf-lib pushOperators SetTextRenderingMode=3, rotation-aware displayPointToUser mapping, min-confidence filter). AdvancedOcrModal (Protect toolbar + ScannedNotice "Run Advanced OCR now" button): scope current/all, auto-download, "Open in editor" round-trip. ModalId 'advancedocr'.
- REFERENCE ENGINES INTEGRATED (upload/engine_extracted → src/engine/office/): pdfToDocx.ts (line clustering + table-grid reconstruction + heading/bold/italic, OCR for scanned), pdfToEpub.ts (compliant EPUB 3: mimetype STORE, container.xml, per-page XHTML chapters, toc.ncx, content.opf; OCR for scanned), docxToPdf.ts (full OOXML parse: styled runs/tables w/ shading/images/page setup → paginated PDF; replaces convert.ts paragraph-text route for .docx), preflight.ts (PDF/A-1b metadata/XMP/encryption checks), winAnsi.ts + render.ts helpers.
- UI: exportActions convertToDocx/convertToEpub/checkPdfACompliance; Export→Convert dropdown adds Word/EPUB/Preflight; PreflightModal (report via window.__pdfeditPreflight); FormatsModal matrix updated (DOCX→PDF full, DOCX/EPUB exports full, OCR full); debugHook += audit/debugAdvancedOcr/debugConvertDocx/debugConvertEpub/debugPreflight/debugDocxToPdf/debugPageText.
- E2E (scripts/e2e_task13_ocr_engines.sh): 17/17 PASS — nav buttons both modes + keyboard (A1-A5); font dropdown 3 groups/7 fonts + live switch (B1-B3); OCR modal + engine: 756 words @ 95% avg confidence on 12-page scan, 26KB layer (C1-C3); DOCX zip PK (D1); EPUB payload (E1); preflight verdict (F1); DOCX→PDF 1-page render (G1); zero page errors (H1). ROUND-TRIP PROOF: degraded-scan page-1 text "" BEFORE → "Scanned invoice… The quick brown fox jumps over the lazy dog… Purchase order 48291 approved by finance…" AFTER searchable rebuild + reopen.
- tsc 0 errors, eslint clean.

Stage Summary:
- All four requests delivered: font list configured with true TTF export embedding; Advanced OCR now REAL in editing (searchable-PDF text layer + reopen-to-edit, Sejda/Acrobat Recognize-Text parity, offline) and in conversion (scanned pages OCR'd inside DOCX/EPUB converters); page navigation hardened (race fix + keyboard); all 4 reference engines from engine.rar live behind Export→Convert + Protect menus. App serving on :3000.

---
Task ID: 15
Agent: main (Z.ai)
Task: Documentation update — user asked "did you updated documentation"

Work Log:
- Audited docs state: only worklog.md existed (internal log); NO README.md, NO docs/ folder — although src/state/types.ts references docs/data-model.md and docs/specs/schema.md from the original spec.
- Discovered the uploaded reference doc package (upload/docs.rar → upload/docs_extracted/docs/, 25 files: PRD, ARCHITECTURE, data-model, api-contracts, 8 ADRs, specs, workflows, governance) was the pre-implementation spec and sat untouched.
- Copied the full spec package into the canonical docs/ location (preserved as historical reference).
- WROTE CURRENT IMPLEMENTATION DOCS:
  * docs/README.md — documentation map: current docs (authoritative) vs original spec package (historical), quick facts.
  * docs/IMPLEMENTATION_STATUS.md — PRD feature-by-feature status matrix with E2E evidence per claim; honest Known Limits section (Garamond fallback, DOCX SmartArt/charts skipped, eng-only traineddata, raster-edit path via OCR, progressive large-doc behavior).
  * docs/ENGINES.md — real-engine internals: OCR pipeline diagram (preprocess chain → Tesseract LSTM worker → invisible-layer burn), SearchableOcrOptions table, measured E2E numbers (756 words @ 95% conf), all 4 office engines (pdfToDocx/pdfToEpub/docxToPdf/preflight) with API signatures, font embedding table, debug entry points.
  * docs/CHANGELOG.md — v3.1.0 entry (fonts/OCR/engines/navigation) + earlier-task summary.
  * README.md (project root) — entry point: features table, architecture tour, doc links, testing commands, privacy note.
- Verified before writing: tsc --noEmit 0 errors; dev server 200 on :3000; engine files + 18 TTFs present (Task 14 artifacts survived the crash).

Stage Summary:
- Documentation debt cleared: project now has README + docs/ with a clear separation between current implementation docs (IMPLEMENTATION_STATUS/ENGINES/CHANGELOG — all evidence-backed) and the original spec package. Workspaces and repo consumers can onboard from docs/README.md.

---
Task ID: 16
Agent: main (Z.ai)
Task: Document the production app for future AI maintenance (user prompt: AGENTS.md + 11 docs/, 3-phase process)

Work Log:
- PHASE 1 SCAN (all claims code-verified): Next.js 16.4.3 + React 19, output:standalone; single route /; src/proxy.ts = Next 16 middleware (nonce CSP, R10 audit comments); only runtime env var = NODE_ENV; prisma/db/mini-services/examples/api-route = unused template vestigia (grep: zero imports); ~30 radix deps installed with ZERO src imports; lucide-react in 18 files; pdfjs-dist ^6.4.299 (npm import, worker/cmaps/standard_fonts self-hosted /pdfjs/); tesseract.js ^7 self-hosted /ocr/ 46MB; pdf-lib 5 files vs @cantoo 1 file (protect.ts:7 only); jszip 3 + docx 1 (office engines); IndexedDB pdfedito/workingState + localStorage keys; no CI; tests/ = platform scripts (not app tests); 6 e2e_*.sh suites; store.ts:226 commit, :305 setTool, :361 select; Modals.tsx:29 exhaustive switch.
- PHASE 2 WROTE: AGENTS.md (root, 55 lines — summary, doc index, 10 hard rules, commands, workflow); docs/system-map.md (mermaid flow + 30-row module table + entry points/jobs/services); docs/change-impact.md (global couplings + 17-row blast-radius table); docs/invariants-and-gotchas.md (10 invariants, 16 gotchas, fragile-areas table, 7 past bugs w/ fixes); docs/troubleshooting.md (log-reading order, 17-row symptom table, error codes, reproduce/rollback); docs/data-model.md (PageInfo/10 annotation types/font tables/store/persistence/ER/change rules); docs/api-contracts.md (HTTP surface incl. vestigial /api, window.__pdfedit contract, storage contract, export byte shapes); docs/config-and-env.md (2 env vars, build knobs, static-asset contracts, no feature flags); docs/testing.md (gates, 6-suite guard map, coverage gaps, safe-change procedure); docs/tech-debt.md (15 items w/ file refs); docs/open-questions.md (10 UNKNOWNs); docs/decisions/ADR-0001..0008 (client-side-only, dual pdf-lib forks, self-hosted OCR, nonce CSP proxy, metric-clone fonts, hand-rolled office engines, debug-hook contract, browser-local persistence — each with Do-not-change-unless + Evidence).
- Pre-existing spec-era stubs of the same filenames (145 lines total, from docs.rar) archived to docs/spec-package/; docs/README.md index rewritten (current vs historical precedence).
- PHASE 3 SELF-CHECK (3 modules): (1) ThumbnailSidebar page-op → found vague organize-test cell; fixed to name e2e_flex_sidebar_convert.sh + explicit no-organize-suite gap. (2) OCR confidence/lang → solid (ADR-0003 + troubleshooting rows). (3) New modal → gap: no dedicated impact row; added "New modal (ModalId)" row (store.ts union + openModal :353, Modals.tsx:29 switch, Toolbars, debugHook). Also corrected invariants §9: setTool/select are STORE methods (store.ts:305/361) exposed via hook's store key, not top-level hook members (grep-verified).

Stage Summary:
- AI-maintenance documentation complete: root AGENTS.md + 12 code-derived docs + 8 ADRs, every claim FACT-labeled with file:line cites, 3-phase process followed with self-check fixes applied. Spec-era docs preserved under docs/spec-package/ + docs/adr/.

---
Task ID: 17
Agent: main (Z.ai)
Task: Solve tech debt (user: "solve tech debt") — execute actionable items from docs/tech-debt.md

Work Log:
- PRUNED 27 unused @radix-ui deps (zero imports grep-verified; tw-animate-css KEPT — used via globals.css @import). package.json 38 → 11 dependencies; npm install + bun install re-synced both lockfiles (bun: "Removed: 27").
- DELETED VESTIGIAL SCAFFOLDING: src/app/api/ (hello-world route), prisma/, db/, mini-services/, examples/. tsconfig excludes updated. Backend re-introduction now requires ADR-0001 revision (noted in config-and-env.md).
- STRICTNESS: flipped noImplicitAny to TRUE — exactly 1 error repo-wide: pdfExporter.ts:469 bracket-indexed a Map<number,number> → fixed to .set(). tsc 0 errors under full strictness.
- RENAMED tests/ → platform-tests/ (tsconfig exclude updated; they were platform runtime scripts, not app tests).
- CLEANED transient artifacts: scripts/e2e-*.png, b64*.txt, audit_*.{pdf,html}, e2e-export.pdf, export-b64.json deleted; .gitignore gained rules (+ tool-results/).
- NEW scripts/verify.sh — one-shot gate: tsc(strict) + eslint + debug-hook contract check (10 hook members incl. shorthand-property fix, store methods setTool/select, scanNotice key) + self-hosted asset check + optional main E2E (--quick skips). First run caught its own false positive: `store,` shorthand didn't match `name:` pattern → pattern fixed to [,:].
- FIXED next.config.ts stale comment: CSP attributed to src/middleware.ts → now src/proxy.ts with do-not-rename warning (tech-debt #6).
- VERIFICATION: bash scripts/verify.sh --quick → VERIFY: PASS; bash scripts/e2e_task13_ocr_engines.sh → 17/17 PASS (nav A1–A5, fonts B1–B3, OCR C1–C3 @95% conf, DOCX D1, EPUB E1, preflight F1, DOCX→PDF G1, zero page errors H1) — zero regression from all changes. Dev server restarted cleanly on :3000.
- DOCS SYNCED: AGENTS.md (vestige note → gone; verify.sh in commands; rule 8 now mentions noImplicitAny:true — renumbered 1–10), tech-debt.md (7 resolved w/ evidence, 8 remaining w/ defer rationale), open-questions.md #3 + #10 ANSWERED, testing.md platform-tests note, config-and-env.md (no DB/env vars), system-map.md (api route row removed), data-model.md (prisma note → deleted), change-impact.md (env coupling updated).
- INTENTIONALLY DEFERRED (documented): #4 god components (needs stepped refactor), #7 pdf-lib fork consolidation (ADR-0002 gate), #10 eng-only OCR, #11 DOCX SmartArt, #12 eslint relaxations, #13 StrictMode, #15 large-doc perf.

Stage Summary:
- Tech-debt backlog reduced from 15 items to 8 deferred-by-design items: deps 38→11, repo scaffolding honest, full strict tsc, one-command quality gate (verify.sh), zero E2E regressions (17/17). Workspace zip refreshed (29 MB, 407 files).

---
Task ID: 18
Agent: main (Z.ai)
Task: (1) Fix "preview is not working"; (2) organize workspace; (3) optimize efficiency / performance / robustness

Work Log:
- PREVIEW DIAGNOSIS: server + app verified healthy — HTTP 200 (40-120ms), welcome screen renders in headless browser with ZERO console errors, debug hook + store functional. The failure was the transient window while the dev server restarted during tech-debt work (next.config change auto-restarts; first compile 8.2s). Dev server restarted clean; re-verified 200 + functional.
- PERFORMANCE:
  * useAppSelector(selector, isEqual?) added to store (equality-cached useSyncExternalStore). PageCanvas (1198 lines) converted from ONE whole-state subscription to 7 per-field selectors + per-page slice: state.annotationsByPage Map (regrouped inside set() ONLY on annotations change, O(n) diff preserving referential identity per page) → editing page 1 no longer re-renders page 2; keystroke cost independent of total annotation count. PageCanvas wrapped in React.memo (named export preserved). formfield counter switched to imperative store.getSnapshot() read.
  * Page-raster LRU cache in pdfRenderer.renderPageToCanvas: offscreen raster keyed docEpoch|page|zoom|dpr|rotation|WxH, ~96 MP budget, LRU touch/evict; cache hit = drawImage (~100× cheaper than pdf.js raster). Invalidated by docEpoch++ in loadDocument + clearRenderCache() in store.setPdfDoc/replaceDocument. Annotation edits intentionally keep cache warm (background unchanged).
  * React.memo on ThumbnailSidebar.Thumb; next.config: experimental.optimizePackageImports [lucide-react] + poweredByHeader:false.
  * MEASURED (dev, nav-test-12): warm nav 18.4→14.0ms; zoom re-raster 13-15→12.1ms; structural win: cross-page re-render isolation (verified by design + suites). Dev-batched micro-benchmarks unreliable — documented honestly.
- ROBUSTNESS: new ErrorBoundary.tsx (logCrash audit + fallback UI); app-level boundary in PdfEditorApp; per-page boundaries around every PageCanvas in Viewport (single + continuous); panel boundaries around ThumbnailSidebar/PropertiesPanel. One hostile page degrades to "Page N could not be displayed — Try again", never blanks the editor.
- FIXED MID-REFACTOR: my own bad edit mangled toDisplay/ensureLines in PageCanvas — repaired before commit (tsc caught the duplicate declaration). ErrorBoundary initially used non-existent CSS classes (scanned-notice-backdrop/card/btn-primary) — corrected to verified classes (scanned-notice/-head/-body/-foot, btn primary) + inline backdrop.
- WORKSPACE ORGANIZED: references/ ← upload/{docs_extracted,engine_extracted} (spec + reference engines, both already integrated); upload/screenshots/ ← user PNGs; upload/fixtures/ ← 6 test PDFs + ocr-groundtruth.txt; download/screenshots/ ← 16 feature screenshots; download/README.md rewritten (layout + worklog path note). tool-results/ left (platform-managed, gitignored).
- VERIFICATION: tsc (noImplicitAny:true) 0 errors; eslint clean (fixed 1 unused-disable warning); verify.sh --quick PASS; e2e_task13 17/17; e2e_task12 20/20 — zero regressions.

Stage Summary:
- App is faster by construction (per-page render isolation + raster cache + memoized thumbnails + tree-shaken icons) and crash-resilient (5 error boundaries). Workspace reorganized (upload/, references/, download/screenshots/). Preview confirmed working; both main E2E suites green.

---
Task ID: 19
Agent: main (Z.ai)
Task: Fix "FAILED TO DOWNLOAD" (+ root-cause the earlier "preview is not working")

Work Log:
- DIAGNOSIS: download/pdf-editor-workspace.zip verified intact (unzip -t OK, 407 files) and dev server healthy (GET / 200, 40ms) — the failure was NOT file corruption. dev.log exposed the REAL root cause of the user's broken preview: "Blocked cross-origin request to Next.js dev resource ... from preview-chat-6693f84a-*.space-z.ai". Verified in Next 16 source (block-cross-site-dev.js): in dev mode ALL /_next/* + /__nextjs/* endpoints (including JS chunks) are 403'd unless the browser origin is in allowedDevOrigins. The chat preview gateway serves the app from preview-chat-*.space-z.ai while the dev server sees a different Host header → user's browser got 403 on every chunk → app never booted there → no preview, no in-app download. Task 18's "transient restart window" diagnosis was WRONG — this is the actual cause, now proven with a reproducible curl (403 → 200).
- FIX: next.config.ts += allowedDevOrigins: ["**.space-z.ai"] (wildcard per remotePatterns semantics — matches any subdomain depth of space-z.ai, covers future preview hosts; prod unaffected). Dev server restarted. VERIFIED: simulated cross-site script-tag request (Origin/Referer/Sec-Fetch headers of the preview host) now HTTP 200 on /_next/static/chunks/* AND /__nextjs_font/*; zero "Blocked cross-origin" warnings in fresh dev.log.
- DELIVERY FIX (chat download of the 29MB zip likely exceeded gateway limits): new scripts/restore-ocr-assets.sh (restores public/ocr/core wasm binaries from node_modules/tesseract.js-core after install — offline, idempotent, byte-identical verified) + new slim download/pdf-editor-source.zip (13.1MB vs 29.9MB, 454 files): src/docs/scripts/platform-tests/references + public/{fonts,pdfjs,ocr/lang,fixtures,4 test PDFs,logo,robots} + all configs + locks. Excludes ONLY public/ocr/core (43MB) + node_modules/.next/.git. unzip -t OK. download/README.md rewritten with "start here" guidance + post-extract steps (bun install → restore-ocr-assets.sh → bun run dev).
- SMOKE TEST (agent-browser, session closed after): app boots, debug hook 11 members, opened /test-doc.pdf via store.openFile (3 pages, docLoaded), debugExport → {size:2623, head:"%PDF-", pages:3}, debugVerifyExport round-trip → page-1 text intact ("PdfEditor Test Document..."), blob+anchor download mechanism fires clean under nonce CSP, zero page errors.
- DOCS SYNCED: docs/config-and-env.md (allowedDevOrigins row with full incident note; noImplicitAny row corrected to true — stale false from pre-Task-17), download/README.md.
- ARCHIVES REFRESHED: both zips rebuilt AFTER the config fix so they carry allowedDevOrigins + restore script + updated docs.

Stage Summary:
- Root cause of user's preview/download failure found and fixed: dev-mode cross-origin chunk blocking (403) for preview-chat-*.space-z.ai hosts, now allowlisted via wildcard. In-app export re-proven working (2623-byte PDF, round-trip verified). Chat delivery made feasible via 13MB source zip with one-command OCR asset restore. Full workspace zip retained unchanged in role.
- ADDENDUM (Task 19): verify.sh cold re-run exposed references/engine_extracted/*.ts leaking into tsc (Task 18 moved upload/engine_extracted → references/, tsconfig excluded "upload" but not "references"; stale tsconfig.tsbuildinfo had masked it). Fixed: tsconfig exclude += "references"; cache cleared; VERIFY: PASS cold. Both zips rebuilt with final tsconfig + config (grep-verified inside archives).

---
Task ID: 20
Agent: main (Z.ai)
Task: Redact = BLACK cover + Whiteout/Redact boxes movable & resizable in place (user directive)

Work Log:
- types.ts: ToolType += 'redact'. store.ts: ToolDefaults += whiteoutColor (#ffffff) / redactColor (#000000) — Redact and Whiteout are two TOOLS over the same whiteout annotation; only the default fill differs, so export/history/move/resize all inherit for free (exporter already drew ann.fill).
- PageCanvas.tsx: (1) 'redact' added to creating tools; whiteout/redact share the creation path with fill: coverDefaultFill, so the drag PREVIEW is also colored (black for Redact, white for Whiteout) instead of always-white. (2) Sejda-style direct manipulation: while whiteout/redact tool is active, pointerdown on an existing cover box MOVES it (beginMove coverAdjust) and selected cover boxes show the 4 resize handles even without switching to Select (interactive = select || coverAdjust). (3) New box auto-selected after creation so handles are immediately available. (4) Double-click a cover box under cover tool opens Properties (cover color).
- UX BUG FOUND+FIXED (layout jump): store.select() force-opens the properties panel (propertiesOpen: !!ann) → viewport re-centers (~118px) on EVERY cover-box selection — the page yanked sideways mid-draw and the next click landed elsewhere (reproduced twice in E2E before the fix). Added store.selectSilent(id) (selects without touching the sidebar); cover-tool creation and cover-tool body drags use it. Select-tool behavior unchanged (still opens Properties).
- Toolbars.tsx: Edit toolbar Whiteout keeps setTool('whiteout') + ColorPicker for whiteoutColor while active; Protect toolbar "Redact" now setTool('redact') (was setTool('whiteout') — user's complaint root) with active state + ColorPicker for redactColor. Tooltips updated (draw → drag body to move → handles to resize).
- PropertiesPanel.tsx: whiteout boxes get a "Cover color" row: color input + White/Black presets (converts a box between whiteout and redact visually).
- StatusBar.tsx: TOOL_LABELS += redact: 'Redact' (Record<ToolType,string> compile gate).
- E2E (agent-browser, session closed after): Redact tool → drag box → fill #000000 rendered rgb(0,0,0), auto-selected, 4 handles, overlay left UNCHANGED (no jump, propertiesOpen false). Body drag → exact +50/+35 move, size untouched, history committed. SE-handle drag → exact +30/+30 resize with pos unchanged. Whiteout tool → white box (#ffffff, rgb(255,255,255)) → body drag +50/+30 while tool still active. Double-click → Properties "Cover color" (White/Black) → fill toggles #ffffff↔#000000 and canvas re-renders. Undo chain: move revert → creation removed → redo×2 restores (transactional). debugExportFull → 2982-byte %PDF-1.7; scripts/verify_export_rects.py inflated 8 Flate streams: 0 0 0 rg (black) AND 1 1 1 rg (white) present → VERDICT PASS. debugVerifyExport round-trip: 3 pages, page-1 text intact, view [0,0,612,792]. Zero page errors; console clean (dev HMR only). Screenshot: download/screenshots/redact-black-movable.png.
- scripts/verify.sh: PASS (17 pass / 0 fail) incl. cold tsc strict, eslint, debug-hook contract, asset checks, OCR + conversions + preflight E2E.

Stage Summary:
- Protect → Redact now places BLACK boxes (Adobe-style redaction look) while Edit → Whiteout stays white; both are directly movable (drag body) and resizable (corner handles) WITHOUT switching tools, and the new-box flow no longer shifts the page (selectSilent). Cover color editable per-box (White/Black presets) in Properties. Export verified lossless with both cover colors in the content stream. Both zips rebuilt with Task 20 code.

---
Task ID: 21
Agent: main (Z.ai)
Task: True redaction (user: "take on true redaction") — Redact boxes must REMOVE underlying content from the exported PDF, not just cover it

Work Log:
- RECON: whiteout/redact were opaque overlay rectangles (exporter drew ann.fill rect; glyphs stayed extractable). Annotation model WhiteoutAnnotation had no destruction flag; export pipeline: copy pages → draw annotations → bates/watermark/hf → form.flatten() → save.
- NEW ENGINE src/engine/redact.ts (~1250 lines) — content-stream glyph surgery:
  * Byte-level tokenizer (literal/hex strings with escapes+nesting, names with #xx, numbers, arrays, dicts skipped verbatim, comments, inline images BI..ID..EI raw-scanned).
  * Content-stream state machine: CTM (cm, q/Q stack), text state (Tf/Tc/Tw/Tz/Ts/TL), text matrix (BT/ET/Tm/Td/TD/T*), recursing into Form XObjects (Do) with CTM·Matrix folded (depth≤8, ≤256 executions).
  * Per-glyph user-space AABB via font metrics: /Widths+FirstChar+MissingWidth (simple), Type0 /W+/DW+descendant descriptor with CMap codespace (bytes-per-code) + cidrange mapping, standard-14 AFM via @pdf-lib/standard-fonts (exact byte→width for Widths-less Helvetica/Times/Courier — the same source pdf-lib used to write them), conservative fallback 500 with widened kill boxes when no metrics.
  * Kill rule: glyph AABB ∩ any redact rect → glyph bytes REMOVED; removed advance re-inserted as TJ kern so surviving text keeps EXACT positions (fully-killed op → pure [kern] TJ repositioning; pdf.js merges consecutive show ops so pen flow is preserved).
  * All operator semantics CALIBRATED EMPIRICALLY against pdf.js v6 (scripts/calibrate_text_ops.ts): advance = w0/1000·Tfs·Th (+Tc·Th)(+Tw·Th for 0x20 single-byte); TJ number n displaces −n/1000·Tfs·Th; item.transform confirms corner mapping.
  * Write-back: stream dict swapped in place, FlateDecode via CompressionStream (uncompressed fallback). Shared-content streams safe (idempotent).
  * Hardening: PDF annotations with /Rect under a redact box are removed; AcroForm fields whose widget /Rect intersects are form.removeField()d; surgery runs AFTER form.flatten() so flattened field text is caught; FAIL-CLOSED — a page that cannot be processed aborts the export (silent leak worse than loud failure). Vertical writing (WMode 1) handled conservatively (whole-op drop). Known limit documented: image raster pixels beneath the box remain in embedded image data (black cover still hides them).
- EXPORTER WIRING (pdfExporter.ts): collectRedactRects() — whiteout annotations with redact:true → per-page user-space rects via the SAME displayRectToUser mapping the cover draws with (surgery and cover always agree); applyTrueRedaction after flatten; stats logged to audit + getLastRedactStats() for the debug hook. Plain whiteout boxes (redact false/absent) remain cover-only — the two tools now have genuinely different export semantics.
- MODEL+UI: WhiteoutAnnotation += redact?: boolean (IndexedDB persistence passes it through; legacy boxes default to cover-only). PageCanvas cover draft carries redact: activeTool==='redact'. PropertiesPanel cover boxes gain "True redaction (remove content on export)" checkbox with explanatory hint (per-box semantics switch, +.field-hint css).
- DEBUG HOOK: debugRedactVerify(needle) — exports, round-trips through pdf.js, reports per-page text, needle absence, redactStats, whiteout flags. verify.sh contract list updated (12 members).
- BUN HARNESS scripts/test_redact_harness.ts — ALL PASS: partial word kill (exactly 7 glyphs, "Delta" kept its original x within 0.6pt), whole-line kill, 90°-rotated page, embedded TrueType (with /Widths) kill+position, AcroForm field removal (secret value absent from bytes), TJ kern stream partial kills with original kern numbers preserved, no-op safety. scripts/calibrate_text_ops.ts kept as the formula-calibration artifact.
- E2E scripts/e2e_redaction.sh — ALL PASS (10/10): baseline SSN extractable → UI Redact drag creates box with redact:true + black fill → box movable +30/+30 with size unchanged (direct manipulation regression) → export → "SSN 123-45-6789" GONE from page-1 extraction while "Sensitive: (use whiteout to redact)" fragments, "embedded..." (whiteout cover-only), "Lorem ipsum" control and "Page 1 of 3" all survive at their positions; glyphsKilled=17 on page 1 only (pages 2-3 keep their SSN line — surgical scoping); debugVerifyExport round-trip 3 pages. Screenshot download/screenshots/true-redaction.png.
- FIXED LATENT FONT CORRUPTION (found via harness): all 4 public/fonts/Tinos-*.ttf were HTML error pages (0a0a0a0a + DOCTYPE, ~301KB — bad download in env setup, propagated to system font dir AND both delivery zips) → 'times'/'georgia' exports would throw "Unknown font format". Restored genuine Tinos (Apache-2.0) from github google/fonts ofl/tinos; all 4 verified embedding via fontkit (w(A)@12=8.666).
- CLEANED environment-resurrected template files breaking tsc/lint (deps were pruned in Task 17): examples/websocket/, src/components/ui/ (48 radix files, zero app imports), src/hooks/{use-toast,use-mobile}.ts, src/lib/{db,utils}.ts, tailwind.config.ts (Tailwind v4 needs no config).
- verify.sh: PASS (17/17 main E2E + cold tsc strict + eslint + hook contract + assets). Dev server restarted clean.

Stage Summary:
- Export now has two distinct semantics: Redact tool boxes = TRUE redaction (glyphs, annotations and form fields under the box are REMOVED from the exported file — copy/paste/search no longer return them), Whiteout tool boxes = visual cover (content stays extractable). Per-box toggle in Properties. Engine is calibrated against pdf.js, position-preserving, fail-closed, and fully covered by bun harness (7 suites) + browser E2E (10 checks) + existing 17-check gate. Tinos font corruption fixed; both zips rebuilt with Task 21 code.

---
Task ID: 22
Agent: main (Z.ai)
Task: Multi-language OCR — English pre-bundled offline default; every other language user-initiated CDN download with IndexedDB caching (user directive from feature selection)

Work Log:
- RECON: the multi-language layer was already coded in an earlier cut-off session (src/engine/ocrLangs.ts 28-language registry + bundled-eng flag + IDB status probe; ocrRecognize.ts per-language workers with CDN langPath + cachePath; AdvancedOcrModal language dropdown with honest bundled/download labels; CSP connect-src cdn.jsdelivr.net in src/proxy.ts (only third-party entry, script-src stays closed); debugOcrLangs hook) but had NEVER been verified, gated in verify.sh, documented, or shipped — and E2E runs exposed it as badly broken.
- ROOT-CAUSE BUG #1 (cache poisoning — the big one): getOcrLangStatus() called indexedDB.open('keyval-store') unconditionally. On a fresh profile that CREATES an empty version-1 db; tesseract.js's bundled idb-keyval only creates its 'keyval' object store inside onupgradeneeded — which never fires on an existing db — so every worker cache read/write threw NotFoundError silently. Net effect: opening the OCR modal poisoned the profile, downloads worked once but NOTHING was ever persisted, and offline reuse never worked. Discovered by dumping indexedDB.databases() after a successful boot (store list empty) vs a boot-only session (key present). Fix: probe enumerates indexedDB.databases() and refuses to open a non-existent db; if a db exists WITHOUT the 'keyval' store it self-heals by deleteDatabase so the worker's next write recreates it cleanly.
- ROOT-CAUSE BUG #2 (deadline handling): getOcrWorker cached the RACED promise — one caller's 60s deadline rejection poisoned the shared entry for every later caller, the 60s timer was never cleared, and terminateOcrWorker could hang forever awaiting a never-settling boot (upstream v7 loadLanguage hang). Fix: cache the RAW boot promise; per-call deadline race; 60s watchdog reclaims hung boots (drops entry + terminates zombie); timers cleared on settle; terminateOcrWorker caps its wait at 5s.
- ROOT-CAUSE BUG #3 (E2E harness self-sabotage): the script's evj() fed agent-browser output through j() which printed a python-repr (single quotes) that the next j() call could not parse — half the failures were parse artifacts masking real ones; worse, its new flush step used open+clear which itself created the poisoned empty db. Fix: evj() raw passthrough, j() handles quoted-JSON/plain-JSON/python-repr, flush = deleteDatabase.
- ENGINE HARDENING: bundled eng path now sets cacheMethod 'none' (the language is inside the app bundle — caching a ~3MB duplicate in IndexedDB was pure waste and it kept eng-only users touching the cache db at all). CDN layout verified live: langPath prefix + worker-appended '${lang}.traineddata.gz' → 200, fra = 707,406 bytes (matches the registry's 0.7MB hint).
- NEW HOOK MEMBER debugOcrBoot(lang): boots the OCR worker with full phase tracing (core → init → traineddata load → api init, each timestamped) and no recognition — permanent diagnostics for language-download problems; verify.sh hook contract updated to 13 members.
- E2E (scripts/e2e_ocr_langs.sh, wired into verify.sh as section 5/5): 15/15 ALL GREEN — A: registry+UI (29 options, eng default labeled 'bundled, works offline', deu labeled one-time download, fresh-profile fra=not-downloaded); B: bundled eng regression (146 words, unchanged); C: download-on-first-use (fra recognized 146 words + status flips to 'ready'); D: OFFLINE REUSE (worker recycled, CDN severed at browser level, fresh boot reads fra from IndexedDB, 146 words); E: blocked-download graceful failure (deu never fetched + CDN unreachable → engine deadline error / race marker, no hang, no crash); F: zero page errors.
- verify.sh: PASS — 17/17 main E2E + 15/15 multi-language E2E + cold tsc strict + eslint + 13-member hook contract + asset checks.
- DELIVERABLES: scripts/rebuild-zips.sh added (persisted, replicates the established zip layout); both zips rebuilt (source 15MB/496 files, workspace 36MB/529 files, unzip -t OK, new engine files confirmed inside); download/README.md notes the one-time CDN download model.

Stage Summary:
- Multi-language OCR is now genuinely DONE, not just coded: English runs 100% offline from the bundle; 28 more languages appear in the Advanced-OCR dropdown with honest size hints; picking one downloads its traineddata once from jsDelivr (the only third-party connect-src, user-initiated only), persists it in IndexedDB, flips the dropdown label to ready, and works offline forever after. Three real bugs fixed along the way — the cache-poisoning probe (which made offline reuse impossible for every fresh user), the poisoned shared boot deadline, and the E2E harness's own parser/flush bugs. Full gate green; both zips rebuilt.

---
Task ID: 23
Agent: main (Z.ai)
Task: Drawboard annotation suite — text-snapped markup (Highlight/Underline/Strikeout/Squiggle), polyline/polygon + dashed borders, dynamic stamps, text callout (user's 4-component spec over SVG + DOM overlay)

Work Log:
- RECON: pen/highlighter/eraser ink, 4 drag shapes, text box, sticky, image/signature already existed; missing vs the Drawboard spec = text-SNAPPED review markup + squiggle, polyline/polygon, dash toggle, stamps, callout. Existing textEdit.ts line-detection engine (getPageTextLines) reused instead of a pdf.js TextLayer — same display-space coordinate system as annotations.
- COMPONENT 1 — text-snapped markup: types MarkupStyle += 'squiggle'|'highlight'; MarkupAnnotation += lines?: per-line bar rects (absolute display space). textEdit.ts += collectIntersectedLines (40% vertical overlap OR thin-drag center-inside rule, horizontal trim) + snappedBarRect (full line height, drag-trimmed width). PageCanvas: hltext/squiggle tools join underline/strikethrough in one snap pipeline (markupTool), commit = one MarkupAnnotation with one bar per touched text line, fallback = raw drag bar (scans/blank areas). Render: per-line bars — highlight = multiply fill rect 0.35, underline = bottom edge, strike = center, squiggle = sine Q-curve path. Export mirrors bar-for-bar (drawRectangle opacity 0.35 / drawLine / sampled sine segments, rotation-safe point mapping).
- COMPONENT 2 — SVG vector layer: ShapeType += polyline|polygon (click-to-place vertices, Enter/double-click commits, polygon closes by clicking the first vertex, consecutive <0.75pt dupes collapse); ShapeAnnotation += points (bbox-held vertices) + dashed flag; vertices translate on move and RESCALE on bbox resize. Dash toggle in Edit toolbar (shape active) + Properties; SVG strokeDasharray, export borderDashArray/dashArray [6,4] on rect/ellipse/line/arrow and per-edge drawLine for vertex shapes; polygon fill via pdf-lib drawSvgPath (display deltas are y-down like SVG; verified semantics in pdf-lib source) at rot 0, border-only fallback on rotated pages (documented honest limit).
- COMPONENT 3 — draggable DOM overlay stamps: StampAnnotation {preset,color,bg,fontSize,includeDate,dateText frozen at insert}; STAMP_PRESETS registry (APPROVED/DRAFT/CONFIDENTIAL/VERIFIED/FINAL/RECEIVED with accent colors); Edit → Stamps dropdown places on click; badge render (.ann-stamp CSS); export = bordered rect + Helvetica-Bold-class centered label + optional date line, all rotation-mapped.
- COMPONENT 4 — SVG line + DOM box callout: CalloutAnnotation {base bbox = text box, tipX/Y, kneeX/Y}; drag-create box → leader defaults below-left; extent container spans box∪knee∪tip so the leader overflows the box; perimeter anchor clamps the knee; round .handle.point drags for tip (arrowhead) and knee (elbow) move ONLY their point (mode 'point'); body drag translates everything; box resize is box-only; dblclick opens contentEditable text (data-no-drag + stopPropagation so caret placement never drags). Export: box rect + 2 leader segments + arrowhead lines + wrapped text (rotation-mapped, line count clipped to box height).
- WIRING: ToolType += hltext/squiggle/callout/stamp; ToolDefaults += shapeDashed/stampPreset/stampIncludeDate/calloutFillColor/calloutStrokeColor; StatusBar TOOL_LABELS complete (Record<ToolType,string> compile gate); Annotate toolbar = Select | Sticky ‖ Highlight text | Underline | Strikeout | Squiggle | Marker (freehand, relabeled) | Pen | Eraser; Edit toolbar += Callout button, Stamps dropdown, Polyline/Polygon in Shapes, Dash chip; PropertiesPanel rows for markup thickness/snapped count, shape dashed/vertices, stamp preset/color/bg/size/date, callout text/colors/width/size. debugHook += debugAnnotStats (per-type counts, markup snap detail, vertex shapes, stamps, callout leader layout) + debugTextLines(page) (snap-target picker) + debugVerifyExport.page1FullText (embedded-TTF text is only readable via pdf.js round-trip, not raw streams). verify.sh hook contract now 14 members.
- BUGS FIXED EN ROUTE: (1) thin-drag snap — a 2px horizontal swipe has <40% line overlap → added center-inside acceptance rule (matches real swiping); (2) drag-created shape drafts were missing dashed → default never applied (commitPoly had it); (3) E2E viewport reset after page load (vh 577) killed all clicks below y≈577 — viewport re-issued post-load; (4) export text assertions moved to pdf.js extraction because embedded TTF (Carlito) writes glyph IDs, not literals.
- CHROME-156 IDB WEDGE (root-caused via stepwise bisection + browser diagnostic): e2e_ocr_langs regressed 8/15 after a browser auto-update — deleteDatabase('keyval-store') now leaves the page's IDB factory wedged FOREVER (databases()/open queue behind the never-settling delete; probes/worker cache reads all hang → modal labels fall back to download-hints → A3/A6/C/D cascade). Fixed BOTH ends: (a) app-side defense in depth — ocrLangs.ts probe serialized through a module-level mutex + withIdbTimeout(2–2.5s) on every IDB step, degrading to 'unknown'/'not-downloaded' instead of hanging; (b) suite-side — flush_ocr_cache now deletes the pdfedit-ocr-langs/* KEYS in a readwrite tx instead of the DATABASE (no deleteDatabase anywhere in the flow). Suite green again: 15/15 including download-on-first-use, offline reuse with CDN severed, and blocked-download graceful failure.
- E2E scripts/e2e_annotate_suite.sh (wired as verify.sh 5/9): 21/21 — highlight/squiggle/underline/strikethrough each snap (bar rect ≈ line rect ±10pt), polyline 3 vertices via clicks+Enter, polygon 4 vertices with dblclick-dupe collapse, dashed rect commits and [6 4] 0 d lands in the exported stream, CONFIDENTIAL stamp + frozen date + callout text all extractable via pdf.js round-trip, tip handle drag moves ONLY the tip (170→211, knee untouched), 3-page round-trip, zero page errors.
- GATE: verify.sh --quick PASS (strict tsc, eslint, 14-member hook contract, assets); all 6 E2E suites green post-change — task13 17/17, ocr_langs 15/15, ink_tools 19/19, session_restore 12/12, autoocr_convert 10/10, annotate_suite 21/21 (94 checks). Throwaway browser diagnostics removed from scripts/ after use.
- Also re-ran the full multi-language OCR path after the chrome-156 fix to confirm Task 22 behavior is intact (bundled eng offline, fra download + IDB cache + offline reuse).

Stage Summary:
- The Drawboard annotation suite is complete on the app's own engines: 4 text-review markups snap bar-for-bar onto detected text lines (highlight bars, underline, strike, squiggle wave), vertex shapes + dashed borders join the SVG layer, dynamic stamps freeze a dated badge, and the callout combines an SVG leader with a DOM text box with independent tip/elbow handles. Everything exports losslessly with matching geometry. A chrome-156 IndexedDB regression that wedged the OCR suite was root-caused (deleteDatabase factory wedge) and fixed at both the app-probe level (mutex + timeouts) and the E2E flush level (key-level deletes). Full gate green; zips rebuilt.
