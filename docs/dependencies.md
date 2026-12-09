---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Config
---

# Dependencies — PdfEditor

`[FACT]` All versions from `package.json:13-39`. ADR-0001 forbids adding new third-party dependencies without an explicit decision; this table is the approved list. The v3.21.0–v3.22.0 DSC signing feature deliberately added ZERO packages: the PKCS#12/CMS/RSA stack is hand-rolled pure TS in `src/engine/sign/` (ADR-0011) — do not "simplify" it into a signing library without revising both ADRs.

## 1. Runtime dependencies

| Package | Version | Used for | Upgrade risk | Where imported (primary sites) |
|---|---|---|---|---|
| `next` | 16.5.0 | App Router framework, static export | HIGH — framework version moves fast; Next agent-rules block in `AGENTS.md` warns "This is NOT the Next.js you know" | `src/app/*`, `PdfEditorApp.tsx:9` (dynamic), `Modals.tsx:6` |
| `react` / `react-dom` | ^19.0.0 | UI runtime | HIGH (major) | all components |
| `pdf-lib` | ^1.17.1 | lossless PDF mutation/export | MEDIUM — central to export; pinned behaviors relied on by redact/flatten | `pdfExporter.ts:12-22`; redact, ocrLayer, rasterize, exportSanitize, imageReplace, office/*; lazy `import('pdf-lib')` in `exportOps.ts:101` |
| `@cantoo/pdf-lib` | ^2.11.1 | AES-256 encryption ONLY | HIGH — fork with custom crypto; strings-encryption gap patched locally (`protect.ts:58-70`) | SINGLE site `src/engine/protect.ts:13,34` (ADR-0002); must stay lazy |
| `@pdf-lib/fontkit` | 1.1.0 | subset TTF embedding | LOW | `pdfExporter.ts:23` |
| `pdfjs-dist` | ^6.4.299 | PDF rendering/text extraction | HIGH — vendored runtime assets in `public/pdfjs/` (worker, cmaps, standard fonts) MUST match; bump requires `restore-vendored-assets.sh` + manifest regen | `pdfRenderer.ts:9,18` |
| `tesseract.js` | ^7.0.0 | OCR engine (self-hosted assets) | HIGH — two documented UPSTREAM WORKAROUNDS (`ocrRecognize.ts:201-208,248`); vendored cores/worker under `public/ocr/` | `ocrRecognize.ts:176` |
| `docx` | 9.5.1 | PDF→DOCX packaging | MEDIUM | `office/pdfToDocx.ts:8` |
| `jszip` | ^3.10.2 | zip read (DOCX/ODT/PPTX/XLSX parse) + zip write (images/export) | LOW-MED — total-size guard `assertZipTotal` (`limits.ts:80`) | `convert.ts:433`; `exportActions.ts:96`; `office/docxToPdf.ts`, `office/pdfToEpub.ts` |
| `zustand` | ^5.0.16 | state store (vanilla + persist) | MED — persist middleware semantics load-bearing | `storeCore.ts:11-12` |
| `idb-keyval` | ^6.3.0 | IDB session persist + OCR lang cache | LOW | `storeCore.ts:13`; `ocrLangs.ts` |
| `lucide-react` | ^0.525.0 | icons | LOW (tree-shaken, `next.config.ts:37-38`) | 25+ component files |
| `perfect-freehand` | ^1.2.3 | ink stroke geometry | LOW-MED — shared by render AND export; drift = visible mismatch | `ink.ts:20`; `InkShapes.tsx`, `pdfExporter.ts` |

## 2. Dev dependencies

`[FACT]` `@tailwindcss/postcss` ^4, `tailwindcss` ^4, `tw-animate-css` ^1.3.5, `@types/react(-dom)` ^19, `typescript` ^5, `eslint` ^9, `eslint-config-next` 16.4.3 (lags `next` 16.5.0 — acceptable), `bun-types` ^1.3.4 (`package.json:29-39`).

## 3. Vendored binary assets (not npm — but upgrade-coupled)

| Asset group | Coupled package | Upgrade rule |
|---|---|---|
| `public/pdfjs/` (186 files) | `pdfjs-dist` | bump package → run `scripts/restore-vendored-assets.sh` → regenerate `docs/asset-integrity.json` via `scripts/gen_asset_manifest.ts` ("Run this ONLY after a deliberate change", `gen_asset_manifest.ts:14-16`) → `verify.sh` |
| `public/ocr/` (15 files) | `tesseract.js` (+ `@tesseract.js-data/eng` pinned jsDelivr version, `restore-vendored-assets.sh:158`) | same restore+manifest flow |
| `public/fonts/` (18 files) | none (system/pinned google/fonts URLs) | license note in open-questions #8 |

## 4. External services

| Service | Purpose | Notes |
|---|---|---|
| `cdn.jsdelivr.net` | opt-in OCR language packs only | sole CSP `connect-src` exception (`gen_cloudflare_headers.mjs:123`) |
| AdSense | env-gated ads | ADR-0009; `ads.txt` empty until publisher id set |
| Cloudflare Pages | hosting | `_headers` format + wrangler deploy |

## 5. Policies

- `[FACT]` Zero-TODO codebase: grep TODO/FIXME/HACK in `src/` → 0 matches (re-confirmed 2026-12-09); debt is tracked as `tech-debt #N` markers (`docs/tech-debt.md`).
- `[UNKNOWN]` No CVE-scanning policy, `npm audit` gate, or Dependabot config exists in the repo. ADR-0001 (no new deps) is the current supply-chain control. Logged in `docs/open-questions.md`.
- `[FACT]` Must NOT bump without running the full battery (`docs/testing.md`): `pdfjs-dist`, `tesseract.js`, `pdf-lib`, `@cantoo/pdf-lib`, `perfect-freehand`, `zustand`.
- `[FACT]` Lockfiles: BOTH `bun.lock` and `package-lock.json` are present; `bun.lock` workspace name (`"nextjs_tailwind_shadcn_ts"`, `bun.lock:5`) mismatches `package.json` name `"pdfeditor"` — cosmetic but confusing; tracked in `docs/tech-debt.md`.
