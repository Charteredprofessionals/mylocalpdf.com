# PdfEditor — AI Maintenance & Architecture Companion

Welcome, AI maintainer. This is the canonical technical blueprint for **PdfEditor**.
It lets any future AI agent or developer understand the codebase structure, design
principles, test suites and maintenance protocols instantly, without external context.

> Rewritten 2026-10-29 to match the shipped codebase. The previous revision described
> an older Vite-based plan (Vitest/Playwright, `toolRegistry.ts`, `src/engine/export/`,
> `D:\sdlc_studio…`) that never matches this repo — treat THIS file and `AGENTS.md`
> as authoritative. Historical docs (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/adr/`)
> record original intent only.

---

## 1. Project Overview & Core Identity

- **Project:** `PdfEditor` — 100% client-side PDF editor. **No backend, no DB, no
  runtime network calls** (ADR-0001; the only outbound fetches are optional OCR
  language packs from jsDelivr, user-initiated).
- **Stack:** Next.js 16.4.3 (App Router, Turbopack), React 19, TypeScript, Tailwind 4,
  Zustand. Rendering: pdf.js 6 (`pdfjs-dist`, assets self-hosted under `public/pdfjs/`).
  Export: `pdf-lib` rewrites bytes; `@cantoo/pdf-lib` fork ONLY for AES encryption
  (`src/engine/protect.ts`, loaded lazily); `@pdf-lib/fontkit` embeds subset TTFs.
  Document ops (export/merge/split/images→PDF/blank) run in the GENERATED export
  worker (`public/workers/export.worker.js`, Tasks 62+65) with an identical
  synchronous fallback — pdf.js touches stay main-thread in `rasterize.ts`.
  OCR: `tesseract.js` 7, fully self-hosted (`public/ocr/`, offline-capable).
  Conversions (PDF↔DOCX/EPUB, PDF/A preflight): pure TS in `src/engine/office/`;
  the pure packaging/rendering halves run in the export worker, DOMParser/canvas
  extraction halves stay main-thread.
- **Privacy guarantee:** no document, metadata or telemetry ever leaves the browser
  tab. Everything runs locally (JS + WASM in workers).

## 2. Directory Structure (real, verified)

```
/home/z/my-project/
├── AGENTS.md                  # START HERE — rules, doc index, commands
├── worklog.md                 # append-only per-task log (Task ID format)
├── src/
│   ├── app/                   # Next.js App Router
│   │   ├── page.tsx           # renders <PdfEditorApp/>
│   │   ├── layout.tsx         # metadata, OG, CSP nonce hookup (headers())
│   │   ├── help|about|privacy/page.tsx  # SEO content routes (SeoShell)
│   │   ├── sitemap.ts, robots.ts        # metadata routes (force-static)
│   │   └── globals.css
│   ├── proxy.ts               # R10 nonce-CSP middleware (never rename to middleware.ts)
│   ├── components/
│   │   ├── pdfedit/           # the app: PdfEditorApp.tsx + WelcomeScreen, Viewport,
│   │   │                      # PageCanvas, AnnotationLayer, ThumbnailSidebar,
│   │   │                      # Toolbars, ActivityRail, PropertiesPanel, StatusBar,
│   │   │                      # Modals, debugHook, ErrorBoundary, AdsBanner
│   │   │   ├── toolbar/ canvas/ properties/ modals/   # subgroups
│   │   └── seo/SeoShell.tsx   # static chrome for content routes
│   ├── engine/                # pdfRenderer, pdfExporter (PURE pdf-lib core),
│   │                          # exportOps/exportOpsClient/exportWorker (worker
│   │                          # path), rasterize (main-thread pdf.js passes),
│   │                          # convert, protect, redact,
│   │                          # flatten, sanitize, exportSanitize, textEdit, ink,
│   │                          # geometry, storage (IndexedDB), historyManager, audit,
│   │                          # errors, limits, imageReplace, ocr* , office/
│   ├── state/                 # Zustand store: store.ts (commit() = undo boundary),
│   │                          # storeCore, appState, types, normalize, cursorStore,
│   │                          # actions/{document,annotation,page}Actions.ts
│   └── styles/                # app.css (all component styles), design-tokens.css
├── scripts/                   # verify.sh (one-shot gate), e2e_*.sh suites (shell-driven,
│                              # agent-browser based), build-cloudflare.sh,
│                              # gen_cloudflare_headers.mjs, verify_csp_headers.mjs,
│                              # rebuild-zips.sh, restore-ocr-assets.sh, fixtures/
├── platform-tests/            # platform runtime scripts — NOT app tests
├── public/                    # pdfjs/ (worker, cmaps, standard_fonts), ocr/ (core wasm,
│                              # lang, worker), workers/ (generated imageops +
│                              # export workers),
│                              # fonts/, fixtures/, test PDFs, ads.txt
├── docs/                      # AGENTS.md-adjacent docs + decisions/ADR-0001..0010
│                              # + reports/ + governance/ (see AGENTS.md index)
└── download/                  # delivery zips (the CURRENT version's
                               # zips are force-tracked — Task 39 exception — and
                               # replaced on each version bump via scripts/rebuild-zips.sh)
```

## 3. Core Architectural Principles & Decisions

1. **Dual-build security model.** Default `next build` = standalone, per-request
   **nonce CSP** from `src/proxy.ts`. `BUILD_TARGET=static` (`npm run build:static`)
   = `output:"export"` for Cloudflare Pages: proxy stashed, CSP delivered
   **hash-based** via generated `out/_headers` (same directive set). Both paths must
   change together — see `scripts/gen_cloudflare_headers.mjs` + `verify_csp_headers.mjs`.
2. **One commit = one undo step.** All undoable state mutations flow through
   `commit()` in `src/state/store.ts`. Never mutate `state.annotations`/`state.pages`
   outside it. HistoryManager deep-clones snapshots.
3. **Coordinate systems are load-bearing.** Display space: top-left origin, y-down,
   72 dpi. PDF user space: bottom-left, y-up. All conversions go through
   `src/engine/geometry.ts` helpers. Task 63 extended the rule to PIXEL
   pipelines: boxes annotating pixels live in the frame of the image the
   recognizer actually saw — when a pipeline rotates/downscales the raster
   (OCR deskew), the boxes must be mapped back through the inverse transform
   (`imageOpsCore.ts map/unmapPointThroughExpandRotation`) before they are
   interpreted as page coordinates.
4. **`pageIndex` vs `originalIndex`** (data-model.md): current position vs immutable
   source page. Never conflate.
5. **pdf-lib fork discipline (ADR-0002).** `pdf-lib` for everything; `@cantoo/pdf-lib`
   ONLY inside `src/engine/protect.ts`, and loaded **lazily** (`import('@cantoo/pdf-lib')`
   inside the async entry points) so the AES fork stays out of first-load JS.
6. **Self-hosted assets are contractual.** `/pdfjs/` and `/ocr/` paths are wired into
   `ocrRecognize.ts` and the CSP. CDN fallbacks must never be re-enabled.
7. **Fault-tolerant errors.** `PdfEditError` + `ERROR_CODES` (`src/engine/errors.ts`);
   wrap, never swallow.
8. **Worker-first heavy ops, sync-identical fallback (ADR-0010 discipline,
   Tasks 62+65).** pdf-lib document ops (save/export, merge, split,
   images→PDF, blank) AND the pure office-conversion packaging (text
   typesetting via `textLayout.ts`, DOCX model render, PDF→DOCX/EPUB
   packaging) run in the generated export worker; every wrapper in
   `src/engine/exportOps.ts` falls back to the IDENTICAL synchronous pipeline
   on any worker failure — a broken worker costs latency, never correctness.
   One algorithm source per core — worker-bundled modules must stay free of
   pdf.js/DOM at module scope (DOMParser/canvas extraction and pdf.js page
   rendering stay main-thread: `convert.ts` extractors, `rasterize.ts`,
   `office/render.ts`); worker artifacts are generated by
   `scripts/gen_*_worker.ts` and drift-checked in verify.sh; byte buffers
   handed to workers must be OWNED copies (transfers detach).

## 4. Maintenance & Testing Runbook

```bash
npm run dev              # http://localhost:3000 (port fixed in package.json)
npx tsc --noEmit         # type gate — 0 errors required before any commit
npm run lint             # eslint — must stay clean
npm run build            # standalone production build
npm run build:static     # Cloudflare Pages export → out/ (+ _headers, sitemap, robots)
bash scripts/verify.sh [--quick]     # one-shot quality gate (tsc, eslint, contracts, main E2E)
bash scripts/rebuild-zips.sh         # regenerate download/pdf-editor-{source,workspace}.zip
```

There is NO Vitest/Playwright runner: verification is shell-driven E2E
(`scripts/e2e_*.sh`, agent-browser based — **always `close` browser sessions**;
leaked processes have crashed the sandbox). Map suites to modules via
`docs/testing.md`; check blast radius in `docs/change-impact.md` before editing.

Workflow for every change: read change-impact + invariants rows → edit (tsc+eslint
clean) → run relevant e2e suite → update affected docs in the SAME change
(change-impact, invariants, troubleshooting, CHANGELOG.md) → append `worklog.md`
entry (Task ID format) → rebuild zips if deliverables changed.
