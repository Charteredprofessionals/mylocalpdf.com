# Deploying PdfEditor to Cloudflare (Pages + Custom Domain)

This app is **100% client-side** (ADR-0001 — no backend, no API, no database),
so it deploys as a fully static site to **Cloudflare Pages**. All PDF/OCR work
happens in the visitor's browser; Cloudflare only serves files from its edge
network.

Everything needed is already wired up in this repo:

| What | Where |
|------|-------|
| Static-export build script | `npm run build:static` → `scripts/build-cloudflare.sh` |
| Export output directory | `out/` (67 MB, largest file 4.5 MB — well under Cloudflare's 25 MiB/file limit) |
| Security headers + CSP | generated into `out/_headers` (hash-based CSP replaces the per-request nonce CSP of `src/proxy.ts`) |
| Hash verifier | `node scripts/verify_csp_headers.mjs` |

The normal `npm run build` / `npm start` (standalone, nonce CSP) still works
exactly as before — the Cloudflare path is additive and activated only by
`BUILD_TARGET=static`.

---

## Option A — Git-connected Cloudflare Pages (recommended)

Auto-redeploys on every push.

1. **Push the repo to GitHub or GitLab**
   ```bash
   cd /home/z/my-project
   git init && git add -A && git commit -m "PdfEditor v3.1.0"
   git remote add origin https://github.com/<you>/pdfeditor.git
   git push -u origin main
   ```
   (Add a `.gitignore` with `node_modules/`, `.next/`, `out/`, `*.log` first —
   the deploy machine installs and builds from source.)

2. **Create the Pages project**
   - Cloudflare Dashboard → **Workers & Pages** → **Create application** →
     **Pages** tab → **Connect to Git** → authorize and pick the repo.
   - Build settings:
     - Framework preset: *None* (custom)
     - **Build command:** `npm run build:static`
     - **Build output directory:** `out`
   - Environment variables (add under Settings → Environment variables):
     - `NODE_VERSION` = `22`  ← required; Next.js 16 needs Node ≥ 20.9

3. Click **Save and Deploy** → your site goes live at
   `https://<project-name>.pages.dev` in ~2 minutes.

## Option B — Direct deploy with Wrangler (no Git needed)

```bash
cd /home/z/my-project
npm install          # if node_modules is missing
npm run build:static # produces ./out with _headers
npx wrangler login   # opens browser, authorize Cloudflare
npx wrangler pages project create pdfeditor --production-branch main
npx wrangler pages deploy out --project-name pdfeditor
```

Site is live at `https://pdfeditor.pages.dev`. Re-run the deploy command after
each change.

---

## Putting it on your own domain

Prerequisite: your domain's DNS must be on Cloudflare (free plan is fine).

1. **Add the domain to Cloudflare** (skip if already there)
   - Dashboard → **Add a domain** → type `yourdomain.com` → choose the **Free** plan.
   - Cloudflare shows you **two nameservers**, e.g. `ada.ns.cloudflare.com` and `bob.ns.cloudflare.com`.
   - At your current registrar (GoDaddy, Namecheap, …), replace the domain's
     nameservers with those two. Propagation takes minutes–24h; Cloudflare
     emails you when the zone is active.

2. **Attach the domain to the Pages project**
   - Dashboard → Workers & Pages → your project → **Custom domains** →
     **Set up a custom domain** → enter `yourdomain.com` (or `app.yourdomain.com`).
   - Cloudflare auto-creates the DNS record and issues the SSL certificate —
     no manual CNAME or cert work needed.
   - Repeat for `www.` if desired; set the production domain under
     **Custom domains → production** so deployments alias to it.

3. Verify: `https://yourdomain.com` serves the editor with a valid TLS cert.
   OCR, export, and every other feature work unchanged — nothing leaves the
   browser except the deliberate jsDelivr fetch for optional OCR languages.

---

## How the security model carries over to static hosting

- The per-request **nonce CSP** (`src/proxy.ts`) can't run on a static host.
  Instead, `scripts/gen_cloudflare_headers.mjs` hashes every inline script in
  the exported HTML and emits a **hash-based CSP** into `out/_headers` with the
  identical directive set (`wasm-unsafe-eval` for pdf.js/Tesseract, `blob:`
  workers, `data:` images, jsDelivr connect exception). Any injected inline
  script that isn't in the build output is blocked, same as with nonces.
- The CSP is scoped to `/` + `/index.html` only, so worker/asset responses keep
  carrying no CSP — matching the proxy matcher's exclusions today.
- `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`
  apply site-wide via `_headers`; hashed JS chunks get immutable caching.

## Content pages (SEO & AdSense readiness)

Besides the editor itself, the site ships three static, indexable content
routes — they give search engines (and the AdSense review team) real content
to evaluate, since single-page tool sites are often rejected as "thin
content":

| Route      | Purpose                                                              |
| ---------- | -------------------------------------------------------------------- |
| `/help`    | How-to guide + FAQ covering every tool group                          |
| `/about`   | What the product is, how it works locally, who it is for, contact    |
| `/privacy` | Privacy policy (local processing, local storage, ads/CMP disclosure) |

They share a server-rendered chrome (`src/components/seo/SeoShell.tsx`),
cross-link each other in a footer, link back to the editor, and are listed in
`src/app/sitemap.ts` / `robots.txt` (both emitted by every build; the URLs use
`NEXT_PUBLIC_SITE_URL` when set, with `https://pdfeditor.pages.dev` as the
fallback). The welcome screen links to all three in its footer.

Before going live (also listed in `docs/reports/MONETIZATION_GUIDE.md` §5):

1. Replace the placeholder contact addresses in `/privacy` (privacy contact)
   and `/about` (support contact) with your real mailbox.
2. Set `NEXT_PUBLIC_SITE_URL=https://yourdomain.com` so canonical URLs,
   the sitemap and robots.txt point at your production origin.
3. Redeploy once so the regenerated `sitemap.xml` / `robots.txt` are picked up.

## Troubleshooting

- **Build fails on Cloudflare with an engine/Node error** → confirm
  `NODE_VERSION=22` is set; Next.js 16 requires ≥ 20.9.
- **Blank page / CSP violation in console after deploy** → the HTML changed
  without regenerating headers; always deploy through `npm run build:static`
  (it regenerates `_headers` every run), never upload a stale `out/`.
- **404 on custom domain** → DNS zone not yet active or the nameserver change
  hasn't propagated; check Dashboard → your domain → Overview.
- **Want CI-only redeploys** → Option B from a CI runner with
  `CLOUDFLARE_API_TOKEN` + `wrangler pages deploy` works headlessly.

## Alternative: Cloudflare Workers (OpenNext)

If you ever need server-side Next.js features (the per-request nonce CSP
exactly as-is, middleware, RSC streaming), use
[`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare) to run the full
standalone build on Workers instead. For this app's architecture (single
client-rendered route, no server logic) Pages' static export is the simpler,
cheaper, and equally secure choice.
