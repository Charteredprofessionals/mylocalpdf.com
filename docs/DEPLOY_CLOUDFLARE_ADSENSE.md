# Deploy to Cloudflare Pages + set up AdSense — runbook

Canonical runbook (v3.8.9, Task 56). Everything below is FACT from this repo unless tagged. The app is 100% client-side (ADR-0001) — Cloudflare only serves static files; all PDF/OCR work happens in the visitor's browser.

## 0. What is already wired up

| What | Where |
|---|---|
| Static-export build | `npm run build:static` → `scripts/build-cloudflare.sh` → outputs `out/` (~67 MB, largest file 4.5 MB, under Cloudflare's 25 MiB/file limit) |
| Security headers + CSP | generated into `out/_headers` by `scripts/gen_cloudflare_headers.mjs` (hash-based inline-script CSP; the standalone server's nonce CSP in `src/proxy.ts` is NOT used in this mode) |
| Header/hash verifier | `node scripts/verify_csp_headers.mjs` (must PASS before every deploy) |
| Ads wiring | `AdsBanner.tsx` (bottom) + `AdsRail.tsx` (left/right rails, ≥1280px viewports), Welcome screen only — ADR-0009 |
| ads.txt | `public/ads.txt` ships COMMENTED until a publisher id exists |

## 1. Deploy — Option A: Git-connected Pages (recommended, auto-redeploy on push)

1. Push the repo to GitHub/GitLab (it is a standard Next.js repo; no CI needed — Cloudflare Pages builds it).
2. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** → pick the repo.
3. Build settings:
   - **Framework preset**: `Next.js (Static HTML Export)` — or none; the values that matter:
   - **Build command**: `npm run build:static`
   - **Build output directory**: `out`
   - **Production branch**: `main` (or yours)
4. **Environment variables (Production + Preview)** — set BEFORE the first build; `NEXT_PUBLIC_*` vars are inlined at build time, so adding them later requires a redeploy:

   | Variable | Purpose | Required? |
   |---|---|---|
   | *(none)* | — | The app deploys and runs fully ad-free without any variable (CSP byte-identical to the pre-ads build) |
   | `NEXT_PUBLIC_ADSENSE_CLIENT` | AdSense publisher client, e.g. `ca-pub-1234567890123456` | only if you want ads |
   | `NEXT_PUBLIC_ADSENSE_SLOT` | bottom banner display-unit id | with CLIENT: enables the banner |
   | `NEXT_PUBLIC_ADSENSE_SLOT_LEFT` | left rail display-unit id | with CLIENT: enables the left rail |
   | `NEXT_PUBLIC_ADSENSE_SLOT_RIGHT` | right rail display-unit id | with CLIENT: enables the right rail |

5. Deploy. **Verify**: open the site → home page shows the editor welcome; DevTools → Network → `_headers` response must carry `Content-Security-Policy` with `script-src` containing `https://pagead2.googlesyndication.com` ONLY when the ads env vars were set; `/ads.txt` must 200.

## 2. Deploy — Option B: Direct upload (no Git)

```bash
npm run build:static          # produces out/
node scripts/verify_csp_headers.mjs   # must PASS
npx wrangler pages deploy out --project-name pdfeditor
```
(Or dashboard → Pages → Upload assets → drag `out/`.) Re-run for every release; keep the same project name to preserve the domain.

## 3. AdSense setup (after the site is live)

1. **AdSense account** → Sites → Add site → your Cloudflare domain. Google reviews the site (the `/help`, `/about`, `/privacy` pages exist for exactly this — they disclose the ads policy).
2. **ads.txt**: AdSense gives you a publisher line `google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0`. Replace the commented template in `public/ads.txt` with that line and redeploy (verification crawlers fetch `https://<domain>/ads.txt`).
3. **Create the 3 display units** (AdSense → Ads → By ad unit → Display ads):
   - one **horizontal/responsive** unit → its slot id goes to `NEXT_PUBLIC_ADSENSE_SLOT` (bottom banner)
   - two **vertical/skyscraper** units (they render 160×600-ish) → slot ids go to `NEXT_PUBLIC_ADSENSE_SLOT_LEFT` / `NEXT_PUBLIC_ADSENSE_SLOT_RIGHT`
   Set all four variables in Pages build settings → redeploy.
4. **Placement guarantees already implemented** (do not violate them — ADR-0009 "Do not change unless"): units render ONLY on the Welcome screen (bottom banner + left/right rails on viewports ≥1280px); the editing workspace is ad-free; units collapse when offline or script-blocked; document bytes are never exposed to ad iframes.
5. **EEA/UK consent (required before serving there)**: AdSense → Privacy & messaging → enable the Google-certified CMP message for EEA/UK. The CMP host `fundingchoicesmessages.google.com` is already in the CSP allowlist of both build modes.
6. **First-validation checklist** (after the ads-enabled deploy):
   - [ ] Home page shows "Advertisement" caption banner and (≥1280px viewport) both side rails
   - [ ] Open any PDF → editor → DevTools `document.querySelectorAll('.ads-banner,.ads-rail,ins.adsbygoogle').length === 0` (editor ad-free invariant)
   - [ ] `out/_headers` `script-src` gained `https://pagead2.googlesyndication.com` (and frame/img/connect hosts) — `node scripts/verify_csp_headers.mjs` PASSes with the same env set locally
   - [ ] No console CSP violations on the welcome screen
7. **If ads never appear**: see `docs/troubleshooting.md` row "Ads (banner/rails) never appear in production" — 99% it is env vars not present at build time (they are inlined; a settings-only change without redeploy does nothing).

## 4. Rollback

- Git-connected: revert the commit → push → auto-redeploy; or Pages → Deployments → **Roll back** to any previous deploy (per-deploy snapshots are kept).
- Direct upload: redeploy a previous `out/` (keep a copy per release, e.g. the committed zip's `out/` is reproducible via `git checkout <tag> && npm run build:static`).

## 5. Non-Cloudflare fallback (unchanged)

`npm run build && npm start` runs the standalone bun server with the nonce CSP (`src/proxy.ts`) — useful for a VPS/preview gateway; ads work identically there (hosts allowed via `strict-dynamic` instead of explicit allowlist).
