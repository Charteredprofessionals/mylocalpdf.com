---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code, Config
---

# Deployment — PdfEditor

`[FACT]` Deployment is a script-driven Cloudflare Pages deploy of a static export. There is no observed external CI runner executing deploys in this workspace (`.github/workflows/ci.yml` exists as a defined workflow — tech-debt #8 "resolved" claims it activates "when the full source tree (incl. lockfile) lands on GitHub", `docs/tech-debt.md:9`); `[UNKNOWN]` whether it runs on the remote repository. Logged in `open-questions.md`.

## 1. Environments

| Environment | Target | Build mode | CSP delivery |
|---|---|---|---|
| Local dev | `localhost:3000` (+ platform preview gateway via `Caddyfile`) | `next dev` (standalone path) | nonce per-request, dev relaxations (`proxy.ts:61-66`) |
| Production | `https://pdfeditor.pages.dev` (Cloudflare Pages, project `pdfeditor`, production branch `main`; `deploy_cloudflare.sh:17-18,45`) | `BUILD_TARGET=static next build` → `out/` | hash-based `out/_headers` (`gen_cloudflare_headers.mjs`) |
| Prod-mode local smoke | `npm run start` (bun standalone server) | `next build` (standalone) | nonce (same as dev policy minus relaxations) |

Promotion rules: none formal — single production environment; "promote" = run the deploy script. `[INFERRED]` from the absence of staging config.

## 2. Build pipeline (static)

`[FACT]` `npm run build:static` = `bash scripts/build-cloudflare.sh` (`package.json:9`), which (`build-cloudflare.sh:8-45`):

1. Stashes `src/proxy.ts` (nonce middleware is meaningless in static export; stash/restore via trap `:31-35`).
2. `BUILD_TARGET=static npx next build` (`:42`) → static export to `out/`.
3. `node scripts/gen_cloudflare_headers.mjs` (`:45`) → writes `out/_headers`: per-route CSP with `sha256-` hash of every inline `<script>` (`:66-68`), closed `script-src` (hard-fails on external script tags, `:55-59` "script-src is closed (ADR-0001)"), `default-src 'self'`, `worker-src 'self' blob:`, `connect-src 'self' https://cdn.jsdelivr.net`, `frame-ancestors 'none'`, ad hosts only when `NEXT_PUBLIC_ADSENSE_CLIENT` is set (`:95,118-124`), immutable caching for `/_next/static/*` (`:174-175`), plus nosniff / `X-Frame-Options: DENY` / Referrer-Policy / Permissions-Policy (`:141-145`).
4. Verify: `node scripts/verify_csp_headers.mjs` cross-checks every inline script ↔ hash both directions (`verify_csp_headers.mjs:71-83`); the deploy script re-runs it as a pre-deploy gate (`deploy_cloudflare.sh:26-27`).

`[FACT]` IaC: none. The only infrastructure declaration is `out/_headers` (edge headers) — everything else is Pages defaults.

## 3. Deploy procedure

```bash
export CLOUDFLARE_API_TOKEN=...        # Account → Cloudflare Pages → Edit scope
bash scripts/deploy_cloudflare.sh
```

`[FACT]` Steps (`deploy_cloudflare.sh:17-45`): token gate (`:20-24`) → optional `--init` creates the Pages project with production branch `main` (`:36`) → CSP self-check (`:26-27`) → `npx wrangler pages deploy out --project-name "$PROJECT_NAME" --commit-dirty=true` (`:43`) → prints `https://pdfeditor.pages.dev (production branch: main)` (`:45`). Account pre-wired: `CLOUDFLARE_ACCOUNT_ID=507f7708…` (`:18`). `[UNKNOWN]` wrangler version pin (invoked via npx; not pinned anywhere in the repo — open-questions).

## 4. Rollback

| Scenario | Procedure |
|---|---|
| Bad deploy | Cloudflare Pages dashboard → Deployments → roll back to the previous deployment (instant, edge-level); or rebuild the previous commit and re-run the deploy script |
| Bad `_headers`/CSP | Re-run `npm run build:static` from the good commit and redeploy; `verify_csp_headers.mjs` must PASS first |
| Bad vendored assets | `bash scripts/restore-vendored-assets.sh` → `verify.sh --quick` → rebuild → redeploy |

## 5. Post-release verification

1. Load `https://pdfeditor.pages.dev/` — editor boots, open `public/test-doc.pdf`, make an edit, Ctrl+S downloads.
2. Console: zero CSP violations; zero page errors.
3. Spot-check `/about`, `/help`, `/privacy`, `/sitemap.xml`, `/robots.txt` (4-URL sitemap, `sitemap.ts:14-20`).
4. If ads enabled: verify ad script loads ONLY on Welcome surface, never inside the editing workspace (ADR-0009; `privacy/page.tsx:50-73`).
5. Full local battery BEFORE deploying (see `docs/testing.md`): `verify.sh --quick` + regression battery 19/19.

## 6. DB migrations during deploy

`[FACT]` N/A — no database exists (ADR-0001). The only persisted-shape changes are browser-local (IndexedDB) and are handled by runtime normalizers (`storeCore.ts migrate`; `docs/data-model.md` §6).
