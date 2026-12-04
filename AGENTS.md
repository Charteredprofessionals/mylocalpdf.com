# AGENTS.md — PdfEditor

**App**: 100% client-side PDF editor (Next.js 16.4.3 App Router, React 19, TypeScript). One page (`src/app/page.tsx`) renders one component (`src/components/pdfedit/PdfEditorApp.tsx`); static content routes `/help`, `/about`, `/privacy` (SeoShell) + `sitemap.ts`/`robots.ts` serve SEO/AdSense review. Rendering: pdf.js 6 (npm `pdfjs-dist`, assets self-hosted under `public/pdfjs/`). Export: `pdf-lib` rewrites bytes; `@cantoo/pdf-lib` fork only for AES encryption (`src/engine/protect.ts`); `@pdf-lib/fontkit` embeds subset TTFs. OCR: `tesseract.js` 7, fully self-hosted (`public/ocr/`, offline). Conversions (PDF↔DOCX/EPUB, PDF/A preflight): pure TS in `src/engine/office/`. **No backend, no DB, no network calls at runtime.**

## Documentation index — read this when…

| Doc | Read when… |
|---|---|
| `docs/change-impact.md` | **Before touching any module** — blast radius, coupled files, tests to re-run |
| `docs/invariants-and-gotchas.md` | Before changing rendering/export/state/OCR/CSP — non-obvious load-bearing behavior |
| `docs/troubleshooting.md` | Something broke — symptom → cause → where to look |
| `docs/system-map.md` | You need to find where a capability lives, or the module dependency graph |
| `docs/data-model.md` | Changing annotations, page info, store state, persistence keys |
| `docs/api-contracts.md` | Touching `window.__pdfedit` debug hooks, storage schema, export byte contracts |
| `docs/config-and-env.md` | Anything env/config/build-flag related (tiny — app has ~1 env var) |
| `docs/AI_MAINTENANCE_COMPANION.md` | New to the repo — one-page architecture blueprint (rewritten 2026-10-29 to match reality) |
| `docs/testing.md` | Before/after any change — how to verify safely |
| `docs/tech-debt.md` | Planning cleanup; avoid "fixing" known-wonky-but-load-bearing code blindly |
| `docs/decisions/ADR-*.md` | Before reversing any architectural decision |
| `docs/open-questions.md` | You are a human with repo context — answer the UNKNOWNs |
| `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/adr/` (historical) | Original intent only — **superseded by** `docs/IMPLEMENTATION_STATUS.md` where they disagree |

## Hard rules (violations have broken the app before)

1. **Never add a server-side data path.** No fetch to own API, no DB, no server actions for app logic. All PDF work stays client-side (ADR-0001).
2. **Never remove or rename `window.__pdfedit` debug hooks** (`src/components/pdfedit/debugHook.ts`) — all E2E suites depend on them (19-member contract, statically asserted by `scripts/verify.sh` step 3).
3. **One commit = one undo step.** All state mutations that should be undoable go through `commit()` in `src/state/store.ts:226`. Never mutate `state.annotations`/`state.pages` directly outside it.
4. **PageIndex vs originalIndex**: `pageIndex` = current position (changes on reorder/delete); `originalIndex` = immutable source page (export mapping). Never conflate (see data-model.md).
5. **Display space is top-left origin, y-down, 72 dpi** for annotations/crops; PDF user space is bottom-left, y-up. All conversions go through `src/engine/geometry.ts` helpers.
6. **pdf-lib vs @cantoo/pdf-lib**: do not mix — encryption MUST use `@cantoo/pdf-lib` (`protect.ts`, loaded **lazily** via `import('@cantoo/pdf-lib')` inside the async entry points — keep it that way so the AES fork stays out of first-load JS); everything else uses `pdf-lib`. Export path divergence breaks files.
7. **CSP is nonce-based** (`src/proxy.ts`): any new inline script/style needs review; WASM (`wasm-unsafe-eval`) and `worker-src blob:` allowances are required by pdf.js + Tesseract — don't tighten without testing render+OCR.
8. **Keep `typescript.ignoreBuildErrors: false`** (`next.config.ts`) and tsc-clean — `noImplicitAny: true` is enforced: `npx tsc --noEmit` must pass before any commit.
9. **Self-hosted assets are contractual**: `/pdfjs/` (worker, cmaps, standard_fonts) and `/ocr/` (worker.min.js, core, lang) — Tesseract is created with `workerPath/corePath/langPath` pointing there (`src/engine/ocrRecognize.ts:52-54`). CDN fallbacks must never be re-enabled (CSP has no external hosts).
10. **Run E2E before declaring done** (`docs/testing.md`); agent-browser sessions must be `close`d — leaked browser processes have crashed the sandbox (spawn EAGAIN).

## Commands

```bash
npm run dev            # or: bun run dev → http://localhost:3000 (port fixed in package.json)
npx tsc --noEmit       # type gate (0 errors required)
npm run lint           # eslint (must be clean)
npm run build          # next build (standalone) — run before release
npm run build:static   # Cloudflare Pages export → out/ (+ generated _headers CSP, sitemap, robots)
bash scripts/rebuild-zips.sh   # regenerate download/pdf-editor-{source,workspace}.zip
bash scripts/e2e_task13_ocr_engines.sh   # main suite: nav/fonts/OCR/convert (17 checks)
bash scripts/e2e_task12_scanned.sh       # scanned notice + locate (20 checks)
bash scripts/e2e_crop_margins.sh         # crop margins (18 checks)
```

There is no migrate/test-runner: no DB, tests are shell-driven E2E (`docs/testing.md`). One-shot quality gate: `bash scripts/verify.sh [--quick]` (tsc + eslint + debug-hook/asset contract checks + main E2E). `platform-tests/` holds platform runtime scripts, **not** app tests.

## Workflow

1. Before changing code: read `docs/change-impact.md` row for that module + `docs/invariants-and-gotchas.md` section.
2. Make the change; keep it tsc+eslint clean.
3. Run the relevant `scripts/e2e_*.sh` (see testing.md for mapping).
4. After changing code: update the affected docs in the same change (change-impact rows, invariants, troubleshooting if you hit a new failure mode, CHANGELOG.md).
5. Append a work-log entry to `worklog.md` (see existing format).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
