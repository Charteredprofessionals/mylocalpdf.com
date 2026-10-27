# Tech Debt — PdfEditor

Concrete, file-referenced debt. Ordered by risk-to-future-work, not size.

| # | Debt | Where | Risk / Notes |
|---|---|---|---|
| 1 | **`noImplicitAny: false`** weakens strict mode; `any`-heavy boundaries in engine calls | `tsconfig.json:12`; PDF/OCR interop points in `pdfRenderer.ts`, `ocrRecognize.ts` | Silent type drift in the riskiest code (byte/render APIs). Fix incrementally: flip on, fix errors per module |
| 2 | **~30 `@radix-ui/*` deps + `@radix-ui/react-toast` etc. installed with ZERO imports in `src/`** | `package.json` dependencies vs `grep -rl "@radix-ui" src/` → none | Supply-chain surface, install weight, confusing for AI readers ("is it used?" — no). Safe to prune; app uses hand-rolled components + `lucide-react` icons |
| 3 | **Vestigial backend scaffolding** invites wrong assumptions ("this app has a DB") | `src/app/api/route.ts` (hello-world GET), `prisma/schema.prisma`, `db/custom.db`, `mini-services/` (empty), `examples/websocket` | Remove all; each is unused (grep-verified). Keep `output: standalone` build contract in mind when touching next.config |
| 4 | **God components**: `PageCanvas.tsx` 1198 lines (15 tools' interaction state machines), `store.ts` 909, `Toolbars.tsx` 674 | `src/components/pdfedit/` | High merge-conflict + regression risk; extract per-tool modules only WITH E2E cover (suites green first) |
| 5 | **`tests/` directory is not app tests** (platform runtime-build scripts) | `tests/database-runtime-build.sh`, `python-runtime-build.sh`, `python-runtime-container.sh` | Name misleads AI/humans into running them as the test suite; real tests are `scripts/e2e_*.sh`. Rename or document |
| 6 | **Stale comments/refs**: `next.config.ts` says CSP lives in "src/middleware.ts" (file is `src/proxy.ts`); docs/spec-package mirrors pre-implementation claims | `next.config.ts:11`, `docs/` | Misleads debugging; keep comments with the code they describe |
| 7 | **Two pdf-lib forks both shipped** (`pdf-lib` 5 files + `@cantoo/pdf-lib` 1 file) | `src/engine/pdfExporter.ts` vs `src/engine/protect.ts` | Bundle weight + divergence risk. Consolidation requires verifying @cantoo parity for all export ops — currently forbidden by invariant §6 until proven |
| 8 | **No CI** — gates are manual discipline | no `.github/`; gates = `npx tsc --noEmit && npm run lint && scripts/e2e_*.sh` (AGENTS.md) | Regressions land when discipline lapses; suites are shell+agent-browser (headless-friendly) so CI is feasible |
| 9 | **Repo weight**: `public/ocr/` 46 MB, `public/fonts/` 8.2 MB, fixtures, `scripts/` artifacts (PNGs/PDFs/b64 chunks committed) | `public/`, `scripts/e2e-*.png`, `scripts/b64_*.txt` | Clone/zip bloat; b64_* and e2e screenshots are transient test artifacts — gitignore candidates |
| 10 | **OCR limited to `eng`**; worker cache designed per-language but no additional traineddata shipped | `public/ocr/lang/`, `ocrRecognize.ts` | Adding a language = drop traineddata + pass lang; untested path |
| 11 | **DOCX→PDF skips SmartArt/charts/OMML** | `office/docxToPdf.ts` | Documented limitation (IMPLEMENTATION_STATUS §7); needs a real layout-budget plan before promising parity |
| 12 | **eslint is heavily relaxed** (`no-explicit-any`, `no-unused-vars`, `exhaustive-deps` off) | `eslint.config.mjs:11-27` | `exhaustive-deps` off hides stale-closure bugs in canvas/event code — the class of bug that caused nav/suppress issues before |
| 13 | **`reactStrictMode: false`** hides double-effect bugs | `next.config.ts:15` | If re-enabled, audit worker/canvas lifecycle for double-mount (INFERRED risk, untested) |
| 14 | **Debug-hook API is unversioned** and load-bearing for all E2E | `src/components/pdfedit/debugHook.ts` | Any rename silently breaks suites; consider freezing behind a typed const + doc test |
| 15 | **Large-doc performance untested** (>100 pages), full-document OCR is sequential per page | `ocrLayer.ts` loop; Viewport | Scaling limit; progressive decode mitigates rendering only (invariants) |
