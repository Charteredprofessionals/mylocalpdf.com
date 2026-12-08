---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code, Config
---

# Dev Setup — PdfEditor

Zero-to-running. `[FACT]` No local services are required: no DB, no API server, nothing to seed (ADR-0001). All state is browser-local.

## 1. Prerequisites

| Requirement | Evidence / note |
|---|---|
| Node.js (for `npx next`, tsc, eslint) + npm | `package.json` scripts; `package-lock.json` present |
| Bun (preferred runtime; some scripts hard-require it) | `bun.lock`; `scripts/gen_export_worker.ts` uses `bun build`; `verify.sh` runs `bun scripts/check_vendored_assets.ts` |
| Python 3 (pypdf) | several E2E arbiters import pypdf (`e2e_task50_crop_scope.sh:130`, `verify_stream_export.py`) |
| ~60 MB disk for vendored assets | `restore-vendored-assets.sh:5-9` — the repo "intentionally excludes the large binary assets… (~59 MB)" |

## 2. Steps

```bash
# 1. Install dependencies
npm install            # or: bun install

# 2. Restore the vendored binary assets (pdfjs / ocr / fonts — 219 files)
bash scripts/restore-vendored-assets.sh   # ends by running the sha256 checker

# 3. Sanity gate
bash scripts/verify.sh --quick            # tsc + eslint + debug-hook contract + assets + worker drift

# 4. Run the app
npm run dev                               # http://localhost:3000 (port fixed; dev.log tee'd)
```

`[FACT]` `npm run dev` = `next dev -p 3000 2>&1 | tee dev.log` (`package.json:7`). If port 3000 is busy, stop the stale server — do not drift ports (`docs/config-and-env.md`).

## 3. Seed data / test personas

`[FACT]` There are none — no accounts, no server state. Test input comes from committed fixtures in `public/`:

| Fixture | Used for |
|---|---|
| `public/test-doc.pdf`, `public/nav-test-12.pdf` | general editing/navigation suites |
| `public/degraded-scan.pdf` | OCR/scanned flows (`e2e_task12_scanned.sh`) |
| `public/synthetic-scan.pdf` | scanned-document notice path, A1 of `e2e_task12_scanned.sh` (replaces the real `vitae.pdf` document, purged for privacy — Task 73b) |
| `public/att-fixture.pdf`, `public/sig-fixture.pdf` | attachments + digital-signature gate (`e2e_task56/57`) |
| `public/fixtures/deskew-scan.pdf` | deskew positional arbiter (`e2e_task63_deskew.sh`) |
| generated: `bun scripts/make_stream_fixture.mjs 60` (105 MB), `make-large-fixture.mjs` (150-page), `make_image_heavy_fixture.mjs` | perf gates (gitignored, regenerable) |
| `upload/*.pdf` | NOT fixtures — user uploads, never referenced by suites |

Session seeding: E2E prefs MUST go through `store.setPrefs` — raw `localStorage` seeding is stomped by the IDB persist restore (invariants, Task 38 gotcha).

## 4. Common setup failures

| Failure | Cause | Fix |
|---|---|---|
| `verify.sh` step 4 FAIL (missing assets) | Vendored assets not restored after fresh clone | `bash scripts/restore-vendored-assets.sh` |
| tsc errors mentioning `scratch/` or baseline paths | A git worktree exists inside the repo tree | Move it outside (`/tmp/…`); see `troubleshooting.md` |
| Preview/gateway blank, chunks 403 | Dev origin allowlist | `next.config.ts:32` `allowedDevOrigins: ["**.space-z.ai"]` (already set) |
| Worker ops fall back to sync in E2E | `public/workers/*.js` missing (not restored) or drifted | Regenerate via `bun scripts/gen_export_worker.ts` / `gen_imageops_worker.ts` |
| OCR suites fail on language fetch | Offline sandbox + non-bundled language requested | Suites use bundled `eng` for core paths; keep the nothing-implicit boundary (`ocrPrefetch.ts:11-24`) |
| `bun build` missing | Bun not installed | Install bun or run npm equivalents where supported (worker generation requires bun) |
