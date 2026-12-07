---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code, Config
---

# Security — PdfEditor

## 1. Trust model

`[FACT]` The application runs entirely in the user's browser; documents "never uploaded to us — there is no server" (`src/app/privacy/page.tsx:19-24`). Trust boundaries are therefore **file-input boundaries** (untrusted PDF/DOCX/images parsed locally) and **storage boundaries** (IndexedDB/localStorage read back as untrusted). Authentication: none — no accounts, sessions, cookies, or server state (`docs/api-contracts.md` §1).

## 2. Content Security Policy

| Mode | Delivery | Key directives | Evidence |
|---|---|---|---|
| Static export (production) | `out/_headers` per route | `default-src 'self'`; `script-src 'self'` + per-route inline `sha256-` hashes + `'wasm-unsafe-eval'`; `worker-src 'self' blob:`; `img-src 'self' data: blob:`; `style-src 'self' 'unsafe-inline'`; `font-src 'self'`; `connect-src 'self' https://cdn.jsdelivr.net`; `object-src 'none'`; `base-uri 'self'`; `form-action 'none'`; `frame-ancestors 'none'` | `gen_cloudflare_headers.mjs:115-130` |
| Server/standalone (dev + smoke) | per-request header via middleware | `script-src 'nonce-…' 'strict-dynamic'`; dev-only `unsafe-eval` + `ws: wss:` relaxations | `src/proxy.ts:25-26,61-66` |

`[FACT]` Hardening details: generator hard-fails on ANY external `<script src>` ("script-src is closed (ADR-0001)", `gen_cloudflare_headers.mjs:55-59`); `verify_csp_headers.mjs` cross-checks hashes ↔ HTML both directions (`:71-83`); global headers include nosniff, `X-Frame-Options: DENY`, `strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` (`gen_cloudflare_headers.mjs:141-145`). WASM allowances are required by pdf.js + Tesseract — do not tighten without testing render+OCR (AGENTS.md rule 7).

## 3. Input validation patterns (untrusted files → local parse)

| Boundary | Control | Evidence |
|---|---|---|
| Decompression bombs | 512 MB ceiling in three layers (declared zip sizes → streaming inflate with mid-abort → post-decode assert); `DecompressionLimitError`; "a bomb is a bomb" — never retried | `limits.ts:10-18,23,31-40,80-124,97-98` |
| Page-count DoS | `MAX_PAGES = 2000` refusal at load | `pdfRenderer.ts:36,60-65` |
| Image entry points | MIME allowlist (`image/png`, `image/jpeg`) + 25 MB cap + emptiness check | `sanitize.ts:30-47` |
| Link URLs | allowlist regex `^(https?://\|mailto:)` enforced at every sink: render, restore re-validation, export, merge scrub | `sanitize.ts:9-22`; `normalize.ts:190-194`; `exportSanitize.ts:16-19`; `reachabilityGc.ts:269-279` |
| Embedded attachments | 100 MB per-attachment cap; inflate ceiling (S-03) | `attachments.ts:73-75` |
| Text-route conversions | 20 MB cap (`MAX_TEXT_ROUTE_BYTES`) | `convert.ts:226,639-643` |
| Canvas/memory | 8192 px side / 32 MP canvas, 96 MP raster cache, 64 MB history mass budget | `pdfRenderer.ts:116-132`; `historyManager.ts:80` |
| Restored session numerics | `normalize.ts` clamps/repairs non-finite values; annotations re-normalized at every restore boundary (M-10: "migrate is a trust boundary, not a cast", `storeCore.ts:240-247`) | `normalize.ts:27-73,88-210` |
| Source-document active content | `sanitizePageActiveContent` strips `/AA`, hostile `/A` (JavaScript/Launch/SubmitForm), media subtypes (RichMedia/Movie/Screen/Sound/FileAttachment), keeps only safe `/URI`, strips `/Next` — fail-closed by construction; orphan GC then removes the payloads entirely | `exportSanitize.ts:14-23,29,55-108`; `reachabilityGc.ts` |
| Merge catalog | `scrubMergedBaseCatalog` deletes `/OpenAction`, `/AA`, `/Names/JavaScript`, non-URI outline `/A` from merged bases | `reachabilityGc.ts:231-287` |
| Zip handling | `assertZipTotal` over declared central-directory sizes | `limits.ts:80-91` |

## 4. Secrets handling

`[FACT]` No secrets in code (grep `process.env`: only build-time inlined `NEXT_PUBLIC_*` + `BUILD_TARGET`; deploy token read from env only, `deploy_cloudflare.sh:20-24`). PDF passwords: never persisted — they live in modal state only (`AdvancedModals.tsx:353-360`); the fork's in-memory `encryptionKey` is used for string encryption during protect and not stored (`protect.ts:94-96`). `[UNKNOWN]` any external secret manager (none in repo).

## 5. Session management

`[FACT]` None server-side. Browser-local session = zustand persist in IndexedDB (incl. `fileBytes` structured-cloned, `storeCore.ts:27`); restored data passes the trust-boundary normalizers (§3). Password-protected autosaved sessions are kept and gated behind the password modal, never auto-opened (`documentActions.ts:216-224`).

## 6. Encryption (product feature)

`[FACT]` AES-256 via the `@cantoo/pdf-lib` fork, ISO 32000-2 recommended settings, single import site `protect.ts:13,34`; optional distinct owner password (min 8) gates permissions (S-04, `AdvancedModals.tsx:352-370`); accessibility permission stays enabled by default (`protect.ts:44-56`); fork-gap fix `encryptDocumentStrings` must stay (Task 57: stream-only encryption garbles reader-visible strings otherwise). Byte-level verification harness: `scripts/audit-verify-encrypted-export.mjs`.

## 7. Known attack surfaces (honest register)

| Surface | Posture | Notes |
|---|---|---|
| Malicious PDF parse (pdf.js / pdf-lib) | Inherent client-side risk; same exposure as any local viewer | render-only pdf.js for untrusted input; pdf-lib loads for mutation; no sandbox escape mitigation beyond upstream |
| Raster pixels under redact boxes | Documented honest limitation (S-05): burned/rasterized pixels can retain content under black boxes | `docs/audits/bughunt-2026-12-05-v3.16.0.md:96` |
| Encrypted-source carve-outs | Two documented exceptions to the export gate (Unlock rebuild `exportActions.ts:278-288`; encrypted-source compress rasterize `AdvancedModals.tsx:253-269`) — residual risk documented in-code | — |
| XSS via annotations | No `dangerouslySetInnerHTML` for annotation content; React escaping; link allowlist | `invariants-and-gotchas` §44; `sanitize.ts` |
| Supply chain | Zero-TODO codebase; sha256 manifest over 219 vendored files + npm-source byte comparison; no CVE-scanning policy `[UNKNOWN]`/absent | `check_vendored_assets.ts:4-9`; `docs/dependencies.md` §5 |

## 8. Vulnerability management policy

`[UNKNOWN]` No policy, advisory channel, or security.txt exists in-repo. `[INFERRED]` The de-facto process: fix via the bug-hunt ledger discipline (`docs/audits/bughunt-2026-12-05-v3.16.0.md` — findings P0–P3 with file:line + fix batches), release patched version, redeploy. Logged in `open-questions.md`.
