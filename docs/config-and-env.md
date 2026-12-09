---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Config
---

# Config & Environment — PdfEditor

`[FACT]` No runtime server config exists (no backend). All knobs are build-time (Next-inlined) or deploy-shell vars. Never include secret values in docs or code.

## 1. Environment variables

| Name | Kind | Where used | Required | Default | What breaks if missing/wrong |
|---|---|---|---|---|---|
| `BUILD_TARGET` | build-time | `next.config.ts:10`; `src/app/layout.tsx:10`; set by `build-cloudflare.sh:42` | only for static export | unset → standalone mode | Static build without it = wrong output mode (server build, no `out/`) |
| `NEXT_PUBLIC_ADSENSE_CLIENT` | build-time (inlined) | `src/proxy.ts:36`; `gen_cloudflare_headers.mjs:95`; `AdsBanner.tsx:29` | no | unset → ads fully off | Ads disabled; CSP omits ad hosts (safe default) |
| `NEXT_PUBLIC_ADSENSE_SLOT` | build-time | `AdsBanner.tsx:30` | with CLIENT | `''` | Ads disabled |
| `NEXT_PUBLIC_SITE_URL` | build-time | `src/app/layout.tsx:14`; `sitemap.ts:8` | no | `https://pdfeditor.pages.dev` | wrong canonical URLs in metadata/sitemap |
| `NODE_ENV` | tooling | `src/proxy.ts:61,78-91` (dev CSP branch: nonce-free `'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'`, no frame-ancestors — preview-gateway robustness, ADR-0004 amendment), `PdfEditorApp.tsx:95` + `debugHook.ts:19` (debug hook dev-only gate) | set by `next dev`/`start` | — | prod value hides debug hook (E2E suites then need the dev server); dev value in prod weakens CSP |
| `CLOUDFLARE_API_TOKEN` | deploy shell | `deploy_cloudflare.sh:20-24` | for deploy | none | deploy aborts: "ERROR: set CLOUDFLARE_API_TOKEN". Scope needed: Account → Cloudflare Pages → Edit |
| `CLOUDFLARE_ACCOUNT_ID` | deploy shell | `deploy_cloudflare.sh:18` | no | `507f7708…` pre-wired | deploys to wrong account if overridden |
| `PROJECT_NAME` | deploy shell | `deploy_cloudflare.sh:17` | no | `pdfeditor` | deploys as different Pages project |
| `GH_PUSH_TOKEN` | push shell (repo ops) | curated-push scripts (`scripts/push_*.sh`, `.zscripts/curated_push_*.sh`) — read via `: "${GH_PUSH_TOKEN:?…}"`, never stored in files, never echoed | for GitHub pushes | none | push aborts; a rejected token ("Invalid username or token") means the PAT was rotated — request a fresh one (happened 2026-12-09) |

`[FACT]` No `process.env` usage exists in `src/engine/**` (grep 2026-12-05). `[FACT]` `.env` may exist locally for the sandbox; it is not referenced by app logic beyond the vars above.

## 2. Build-time flags / config files

| File | Knob | Effect |
|---|---|---|
| `next.config.ts:23` | `output: isStaticExport ? "export" : "standalone"` | dual build modes (see `architecture.md` §3) |
| `next.config.ts:53-55` | `ignoreBuildErrors: false` | Type errors fail the build (restored after audit R10 — do not flip) |
| `next.config.ts:56` | `reactStrictMode: false` | intentional — double-invoked effects vs canvas/worker lifecycles (`docs/open-questions.md` Q2) |
| `next.config.ts:32` | `allowedDevOrigins: ["**.space-z.ai"]` | DEV-only preview-gateway origin allowlist; without it every chunk request from the preview browser is 403'd and the app never boots there (fixed 2026-10-27) |
| `next.config.ts:33-42` | `devIndicators.position: "bottom-right"` | DEV-only DevTools badge placement; default `'bottom-left'` parked the badge exactly over the Welcome screen's Settings gear and swallowed its clicks (fixed 2026-12-06, Task 68) — production has no badge |
| `next.config.ts:12-20,61-72` | security headers (server mode only) | nosniff, DENY framing, referrer policy, Permissions-Policy; CSP handled by proxy |
| `next.config.ts:44-49` | `optimizePackageImports: ["lucide-react"]`, `agentUpgrade: "security"` | icon tree-shaking; Next agent-rules workflow |
| `tsconfig.json:11,13` | `strict`, `noImplicitAny` | full strictness; `npx tsc --noEmit` must pass (verify.sh 1/4) |
| `tsconfig.json:39-48` | `exclude` | scripts, platform-tests, upload, references, download etc. are OUT of tsc |
| `eslint.config.mjs` | rule overrides | `no-explicit-any`, `no-unused-vars`, `exhaustive-deps` etc. off — lint is structural |
| `postcss.config.mjs` | Tailwind v4 | `plugins: ["@tailwindcss/postcss"]` |
| `Caddyfile` | reverse proxy | platform preview gateway → `localhost:3000` (port fixed in `package.json` dev script) |
| `scripts/gen_cloudflare_headers.mjs` | CSP generation | per-route `sha256-` hashes of every inline script; hard-fails on any external `<script src>` (`:55-59` "script-src is closed (ADR-0001)") |

## 3. Feature flags

`[FACT]` None — no flag system exists. Behavior toggles that DO exist: themes (runtime UI), ScannedNotice dismissal (localStorage `pdfedit.scanNotice.dismissed`), ads via build-time env (effectively a build flag). If you need a flag, prefer a localStorage key following the `pdfedit.*` naming.

## 4. Static asset contracts (config-like)

| Path | Contents | Coupled code |
|---|---|---|
| `public/pdfjs/` | pdf.worker.min.mjs (must match `pdfjs-dist` ^6.4.299), cmaps/, standard_fonts/ | `pdfRenderer.ts:19,52-54` |
| `public/ocr/` | worker.min.js, core/ (12 wasm cores), lang/eng.traineddata.gz | `ocrRecognize.ts:96-98` |
| `public/fonts/` | 18 TTF metric clones | `types.ts FONT_FAMILY_TTF`; `pdfExporter.ts:72` |
| `public/workers/` | export.worker.js + imageops.worker.js (generated; drift-checked) | `verify.sh:48-50` |

`[FACT]` Integrity: all 219 files sha256-manifested in `docs/asset-integrity.json`; `scripts/check_vendored_assets.ts` also byte-compares `source`-marked files against node_modules and rejects unmanifested strays; `scripts/restore-vendored-assets.sh` regenerates everything (`restore-vendored-assets.sh:5-9` — the repo "intentionally excludes the large binary assets… (~59 MB) — they are byte-verifiable"). `[FACT]` E2E fixtures: `public/test-doc.pdf`, `degraded-scan.pdf`, `synthetic-scan.pdf`, `nav-test-12.pdf`, `att-fixture.pdf`, `sig-fixture.pdf` etc. are consumed by suites (`config-and-env` evidence: fixture files in `public/`; `synthetic-scan.pdf` is the Task 73b image-only replacement for the real `vitae.pdf` document, purged for privacy).
