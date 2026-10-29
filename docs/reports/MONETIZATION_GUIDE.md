# PdfEditor Studio — Monetization & Ad Integration Guide

## 1. Overview
Monetizing **PdfEditor Studio** through advertisements requires a balanced approach. Because the application is a 100% client-side, privacy-first, offline-capable Progressive Web App (PWA), ad integration must preserve user trust and professional workspace ergonomics while generating sustainable revenue.

---

## 2. Recommended Ad Placement Strategies

### A. Dashboard & Home Screen Banners
- **Location:** Bottom or side panels of `HomeWorkspace.tsx`.
- **Rationale:** Keeps the active PDF viewing and editing canvas completely clean and distraction-free, avoiding any visual clutter during document review.

### B. Freemium Ad-Supported vs. Pro Tier Model
- **Free Tier:** Access to all 13+ core PDF tools with subtle, non-intrusive banner ads on non-working screens.
- **Pro Tier:** Ad-free experience with priority local processing and advanced batch automation.

### C. Contextual B2B Recommendations
- Display tasteful, professional affiliate or partner recommendations on processing success screens (e.g., after successful PDF compression or security protection).

---

## 3. Technical & Privacy Safeguards
- **Offline Graceful Degradation:** Ensure ad containers collapse cleanly when users are operating offline.
- **Document Privacy:** Programmatic ad trackers must never have access to document byte buffers or canvas data. Document processing remains strictly local.

---

## 4. Implementation Status (shipped)

The ad infrastructure is implemented and **inactive by default** — no third-party
request, script, or DOM node exists until you opt in at build time (ADR-0009):

| Piece | Where |
|-------|-------|
| Banner component (AdSense display unit, offline-collapsing) | `src/components/pdfedit/AdsBanner.tsx` |
| Placement: bottom of Welcome screen only | `src/components/pdfedit/WelcomeScreen.tsx` |
| Standalone-build CSP (nonce + strict-dynamic) | `src/proxy.ts` (`ADS_ENABLED`) |
| Static/Cloudflare-build CSP (hash-based + host allowlist) | `scripts/gen_cloudflare_headers.mjs` (`ADS_ENABLED`) |
| Seller declaration (commented until approved) | `public/ads.txt` |

Enabling ads for a build = two env vars:

```
NEXT_PUBLIC_ADSENSE_CLIENT=ca-pub-XXXXXXXXXXXXXXXX   # your publisher id
NEXT_PUBLIC_ADSENSE_SLOT=1234567890                  # display-unit slot id
```

Cloudflare Pages: Settings → Environment variables (production + preview).
Local: `.env` or inline before `npm run build` / `npm run build:static`.
Builds without the vars are byte-identical to the ad-free product.

## 5. Going Live with AdSense — Runbook

1. **Apply**: adsense.google.com → Add site (`yourdomain.com` from the Cloudflare
   deployment) → submit payment details. Approval typically takes days–2 weeks.
   **Approval assets are already shipped**: `/help` (original how-to guide +
   FAQ), `/about` (product background + contact), `/privacy` (policy
   disclosing ads/CMP), sitemap.xml, robots.txt and
   OpenGraph metadata — plus a cross-linked footer on the welcome screen.
   Before submitting: replace the placeholder contact addresses in `/privacy`
   and `/about`, and set `NEXT_PUBLIC_SITE_URL` to your domain so
   canonicals/sitemap/robots point at it.
2. **Create the ad unit**: AdSense → Ads → By ad unit → Display ads →
   horizontal/responsive. Copy the `data-ad-slot` number and your
   `ca-pub-…` publisher id into the two env vars above, redeploy.
3. **ads.txt**: uncomment the line in `public/ads.txt`, insert your numeric
   publisher id (`pub-XXXXXXXXXXXXXXXX`), redeploy. Verify at
   `https://yourdomain.com/ads.txt`.
4. **Consent (EEA/UK)**: before serving European traffic, enable Google's free
   certified CMP: AdSense → Privacy & messaging → create a GDPR message and
   publish it. The CMP host (`fundingchoicesmessages.google.com`) is already in
   both CSP allowlists. Without this, AdSense can't bid on EEA/UK inventory.
5. **Validate safely**: first deploy with the CSP as `Report-Only`
   (temporarily rename the header in `out/_headers` / `proxy.ts`) and watch the
   browser console / a report endpoint for violations; ad networks rotate
   infrastructure, and Google explicitly says restrictive CSPs "may break
   without notice". If a violation appears, extend the allowlist constants
   (`adFrameSrc` / `adImgSrc` / `adConnectSrc`) — one place per build mode.
6. **Monitor**: AdSense → Reports. Banner placement follows §2A — revenue on a
   tool site comes primarily from impressions on the entry screen, so expect
   modest RPMs; the freemium Pro tier (§2B) is the higher-leverage lever.

### Maintenance notes
- Never place ad code inside the editor canvas subtree — the component is the
  single sanctioned surface (ADR-0009 "Do not change unless").
- If you switch to a contextual network (EthicalAds/Carbon), the swap is
  confined to `AdsBanner.tsx` + a smaller allowlist in the two CSP files.
- The banner renders nothing when `navigator.onLine === false` and collapses on
  script block/failure — do not add persistent reserved space beyond the
  current `min-height`.
