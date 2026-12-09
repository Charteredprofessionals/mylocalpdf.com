---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Config, Human
---

# Release Process — PdfEditor

## 1. Versioning scheme

`[FACT]` App versions are semver-like `vX.Y.Z` recorded in `docs/CHANGELOG.md` (newest first, each entry maps to a `worklog.md` task — "Each entry corresponds to a work-log task", `docs/CHANGELOG.md:3`) and the README H1. Pattern observed across v3.7.7 → v3.22.4: PATCH = small fixes/regression locks/docs+ops hygiene; MINOR = feature tasks (Quick Tools expansion v3.18.0, streaming export v3.17.0, page-spec engine v3.20.0, DSC signing v3.21.0); MAJOR unused in the 3.x line.

`[FACT]` **Known inconsistency**: `package.json` still reads `"version": "3.1.0"` (`package.json:3`) while README/CHANGELOG are at v3.22.4 (`README.md:1`; `docs/CHANGELOG.md:5`). The CHANGELOG/README pair is the de-facto version authority; package.json is not consulted at runtime. Tracked in `docs/tech-debt.md` and `open-questions.md`.

## 2. Changelog location

`docs/CHANGELOG.md` — every release adds an entry with: Request, per-fix detail, Verification (tsc/eslint/verify/battery results with numbers), Docs updated. Example pattern: v3.19.0 entry (`docs/CHANGELOG.md:5-20`).

## 3. Branching model

`[FACT]` Single-branch (`main`) + integration refs. Work lands on `main` directly after gates. GitHub delivery is the **curated push** (established pattern, all pushes since the v3.20.1 hygiene release): fresh-fetch the remote main → seed a temp `GIT_INDEX_FILE` via `git read-tree FETCH_HEAD` → copy ONLY the allowlisted delta files into the index → exact-delta check (`git diff --name-only FETCH_HEAD <commit>` must equal the allowlist) → `git commit-tree` with the release message → fast-forward `git push <commit>:refs/heads/main` → verify with a fresh fetch + `ls-remote` SHA match. The PAT is passed ONLY via the `GH_PUSH_TOKEN` env var (never stored in files, never echoed; scripts abort without it). Never-push classes: `upload/`, `download/` screenshots and zips (except the sanitized delivery zips), `references/docs_extracted/`, `scripts/.msg_*`, `.zscripts/`, `public/qa-*`. Baseline/backup refs like `backup/wcag-reland-6442673` preserve pre-task states for step-0 E2E comparisons (`e2e_task65_stream_office.sh:57`). No feature branches, no PR review flow observed `[UNKNOWN]` whether the remote GitHub repo uses PRs (push scripts push straight to `main`).

## 4. PR / review rules

`[UNKNOWN]` No CODEOWNERS, no PR template, no branch protection evidence in this workspace. The de-facto gate is the verification battery (below). Logged in `open-questions.md`.

## 5. Release checklist (the de-facto gate)

1. `npx tsc --noEmit` — 0 errors.
2. `npm run lint` — clean.
3. `bash scripts/verify.sh --quick` — 219/219 vendored assets + both worker drift checks + debug-hook contract.
4. `npm run build:static` + `node scripts/verify_csp_headers.mjs` — CSP PASS.
5. `bash scripts/run_regression_battery.sh` — 19/19 suites OK (known baselines exempt: flex 39/3 byte-identical; ink flaky-on-wedged-daemon). DSC-area changes additionally: `test_sign_pdf.mjs` + cipher/PKCS#12 matrices.
6. Update docs in the SAME change: `docs/CHANGELOG.md` entry, `worklog.md` task entry, affected rows in `change-impact.md` / `invariants-and-gotchas.md` / `testing.md` (AGENTS.md workflow step 4).
7. If delivery artifacts changed: `bash scripts/rebuild-zips.sh` (privacy guards must pass).
8. Push (on request): curated push per §3 (`GH_PUSH_TOKEN` env only). Deploy (optional, manual): `docs/deployment.md` §3.

## 6. Emergency hotfix procedure

1. Reproduce with the nearest E2E suite; write a regression lock if the failure class is new.
2. Fix on `main`; run steps 1–5 of the checklist (minimum: tsc + verify --quick + the suites guarding the touched area per `change-impact.md`).
3. Document as a PATCH entry in `CHANGELOG.md` + worklog entry (pattern: v3.7.8 flush fix entry).
4. Redeploy per `deployment.md` §3; post-release verification per §5.
