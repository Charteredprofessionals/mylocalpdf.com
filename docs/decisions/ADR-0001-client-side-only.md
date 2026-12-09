---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---
# ADR-0001: 100% client-side architecture (no backend, no DB)

**Status**: Accepted (de-facto: enforced by code + CSP)
**Context**: Product promise is privacy-first PDF editing ("your documents never leave the tab", `README.md`; persona use cases in `docs/PRD.md §1-2`). All PDF byte work is achievable in-browser via pdf.js (render) + pdf-lib (write).
**Decision**: Every feature — render, edit, OCR, encryption, conversion — runs in the browser tab. No server actions, no API calls, no DB, no uploads (`src/app/page.tsx` mounts the whole app; the only route is `/`). Technically reinforced by CSP `connect-src 'self'` (`src/proxy.ts:32`).
**Alternatives** (evidenced): a conversion/OCR microservice — rejected: contradicts privacy stance; template scaffolding for a backend exists but is unused (`src/app/api/route.ts`, `prisma/`, grep-verified zero imports).
**Consequences**: Offline-capable after first load; no horizontal-scale concerns; heavy work (OCR 46 MB assets, conversions) ships as static assets; debugging is browser-only (`window.__pdfedit`); security posture depends on CSP (ADR-0004) since there is no server-side sanitization tier.
**Do not change unless**: the product explicitly pivots to server-assisted features; any exception must come with a new ADR and a CSP change (both must be reviewed together).
**Evidence**: `src/proxy.ts:9-11` ("The app is 100% client-side… no API fetches" — audit R10 comment), `docs/adr/ADR-008-opt-in-cloud.md` (historical stance).
