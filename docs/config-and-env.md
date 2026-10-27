# Config & Environment — PdfEditor

Deliberately tiny: the app is client-side with no server config surface. FACT unless tagged.

## Environment variables

| Name | Where used | Required | What breaks if missing/wrong |
|---|---|---|---|
| `NODE_ENV` | `src/proxy.ts:23` (CSP dev relaxations: `'unsafe-eval'` + `ws: wss:` only when ≠ `'production'`); `package.json` start script | set by tooling (`next dev`/`start`) | If prod build ran with dev value: CSP weakened (audit regression). If dev run as prod: HMR breaks (expected) |

No other env vars are read by app code (grep `process.env` in `src/` → only `NODE_ENV`). There is no `.env` file, no DB, no `DATABASE_URL` — the former `prisma/` + `db/` template vestiges were deleted 2026-10-27 (tech-debt #3 resolved).

## Build-time flags / config files

| File | Knob | Effect |
|---|---|---|
| `next.config.ts` | `output: "standalone"` | `npm run build` produces `.next/standalone`; `start` runs it with bun. **Build script also copies `.next/static` + `public` into standalone** (`package.json`) — missing copy = 404 on `/pdfjs/`+`/ocr/`+`/fonts/` in prod |
| `next.config.ts` | `typescript.ignoreBuildErrors: false` | Type errors fail the build (restored after audit R10 — do not flip) |
| `next.config.ts` | `allowedDevOrigins: ["**.space-z.ai"]` | DEV-only origin allowlist for Next internal resources (`/_next/*`, `/__nextjs/*`, HMR socket). The chat preview gateway serves the app from `preview-chat-*.space-z.ai` while the dev server sees a different Host header — without this every chunk request from the preview browser is 403'd and the app never boots there (fixed 2026-10-27; earlier "preview not working" was this, not a transient restart). Wildcard = remotePatterns semantics; prod builds unaffected |
| `next.config.ts` | `headers()` | nosniff, DENY framing, referrer policy, Permissions-Policy (camera/mic/geo/payment denied) |
| `next.config.ts` | `reactStrictMode: false` | intentional — double-invoked effects complicate canvas/worker lifecycles (INFERRED; see open-questions) |
| `tsconfig.json` | `strict: true`, `noImplicitAny: true` | full strictness (flipped from false in tech-debt pass 2026-10-27) |
| `tsconfig.json` | `exclude` | `examples`, `skills`, `scripts`, `tests`, `upload`, `mini-services`, `tool-results`, `download` are OUT of tsc |
| `eslint.config.mjs` | rule overrides | `no-explicit-any`, `no-unused-vars`, `exhaustive-deps`, etc. off — lint is structural, not style |
| `Caddyfile` | reverse proxy | Platform gateway → `localhost:3000` (query-param port override for previews) |
| `package.json` scripts | dev on **port 3000 fixed** | port conflicts → stop stale server, don't drift ports |

## Static asset contracts (config-like; see invariants §7)

| Path | Contents | Coupled code |
|---|---|---|
| `public/pdfjs/` | `pdf.worker.min.mjs` (must match `pdfjs-dist` npm version ^6.4.299), `cmaps/`, `standard_fonts/` | `pdfRenderer.ts:19,52-54` |
| `public/ocr/` | `worker.min.js`, `core/`, `lang/eng.traineddata.gz` (~46 MB total) | `ocrRecognize.ts:52-54` |
| `public/fonts/` | 18 TTF metric clones | `types.ts FONT_FAMILY_TTF`, `pdfExporter.ts fetchTtf` |
| `public/*.pdf` | fixtures: `test-doc.pdf`, `degraded-scan.pdf`, `vitae.pdf`, `nav-test-12.pdf` | E2E suites |

## Feature flags

None. No flag system exists (FACT). Behavior toggles that exist: themes (runtime UI), `ScannedNotice` dismissal (localStorage). If you need a flag, prefer a localStorage key following the existing `pdfedit.*` naming.
