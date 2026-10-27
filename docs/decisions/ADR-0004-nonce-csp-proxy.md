# ADR-0004: Nonce-based CSP via Next 16 proxy (middleware)

**Status**: Accepted (audit R10)
**Context**: The app executes WASM (pdf.js decoders, Tesseract core) and spawns workers, yet promises a hardened, origin-locked CSP. Next 16 moved middleware to `src/proxy.ts` (exported `proxy` fn).
**Decision**: Per-request nonce CSP generated in `src/proxy.ts`: `script-src 'self' 'nonce-…' 'strict-dynamic' 'wasm-unsafe-eval'`; `worker-src 'self' blob:`; `img-src 'self' data: blob:`; `style-src 'self' 'unsafe-inline'`; `connect-src 'self'` (+ dev-only `ws: wss:`); `object-src 'none'`; `frame-ancestors 'none'`. Nonce is set on REQUEST headers so Next stamps bootstrap scripts; response gets the same header. Static-asset routes are excluded from the matcher. Base hardening headers live in `next.config.ts headers()`.
**Alternatives** (evidenced): static CSP in next.config — rejected in config comments (must vary per request so Next can stamp nonces); hash-based CSP — not evidenced.
**Consequences**: Any new inline script requires the nonce pipeline (or a new ADR); dev/prod CSP differ (`unsafe-eval`, `ws:`) so prod smoke-testing is mandatory after CSP edits (troubleshooting.md); the `wasm-unsafe-eval` + `blob:` allowances are REQUIRED by pdf.js/Tesseract and must never be "tightened away".
**Do not change unless**: the app stops using WASM/workers or Next changes the middleware nonce contract — either way, run a full prod build + all E2E suites before merging.
**Evidence**: `src/proxy.ts:1-41` (extensive rationale comment), `next.config.ts:11-14` (stale filename mention — file is proxy.ts), matcher config lines.
