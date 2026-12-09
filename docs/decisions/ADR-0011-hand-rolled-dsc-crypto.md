---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---
# ADR-0011 — DSC signing is a hand-rolled pure-TS crypto stack (zero new dependencies)

**Status**: Accepted (2026-12-08, Tasks 74/75, v3.21.0–v3.22.0)
**Constraints honored**: ADR-0001 (no new third-party dependencies, no build-config changes), ADR-0002 (dual pdf-lib forks untouched — `pdfsign.ts` reuses plain `pdf-lib` for ByteRange/widget embedding).

## Context

Task 74 required client-side Digital Signature Certificate (DSC) signing for MCA/ROC filing flows: parse PKCS#12 `.p12/.pfx` identities, build CMS `adbe.pkcs7.detached` SHA-256 SignedData, sign RSA PKCS#1 v1.5, and embed a ByteRange signature (optionally as a true incremental revision so earlier signatures stay valid — Acrobat parity, Task 75). The npm ecosystem's signing libraries (`node-signpdf`, `pdf-lib-plus-signpdf`, …) would each have been a NEW third-party dependency — forbidden by ADR-0001 — and the app cannot use Node crypto (browser-only, client-side).

## Decision

Implement the crypto stack in-house as pure TypeScript under `src/engine/sign/` (8 files, ~2.4k lines): `asn1.ts` (DER encode/decode, SET-OF canonical sorting), `ciphers.ts` (PKCS#12 PBE: 3DES/RC2-128/RC2-40/RC4-128/RC4-40, PBES2 with PBKDF2 + AES-CBC; raw DES/3DES-CBC and RC2/RC4 from the RFC tables), `pkcs12.ts` (RFC 7292 key derivation, ID=1/2/3 semantics, MAC integrity), `cert.ts` (minimal X.509 reader), `cms.ts` (RFC 5652 SignedData with signedAttrs), `rsa.ts` (BigInt + CRT, DigestInfo-wrapped RSASSA per RFC 8017), `incremental.ts` (revision append + `/Prev` xref chain), `pdfsign.ts` (ByteRange placeholder + zero-filled `/Contents` byte-exact patching, SigFlags, widget + stamp appearance on pdf-lib).

**Verification bar**: correctness is pinned against EXTERNAL ground truth, not self-assertion — openssl reference vectors for the ciphers (incl. the eight official RFC 2268 RC4 vectors), a 7-variant openssl-generated PKCS#12 matrix checked against `openssl pkey`, `openssl cms -verify -binary`, and pdfsig (NSS — the same crypto stack Adobe Reader uses) via `scripts/test_sign_pdf.mjs` (21 checks) + `scripts/test_sign_ciphers.mjs` + `scripts/test_sign_pkcs12.mjs`; browser E2E `scripts/e2e_task75_dsc.sh` (11). Two spec-level bugs were caught by exactly this cross-verification (IssuerAndSerialNumber needs the full issuer TLV; RSA must be DigestInfo-wrapped) — evidence the bar is real.

## Consequences

- ~2.4k lines of security-sensitive code are app-owned; any future crypto correctness work starts from `docs/invariants-and-gotchas.md` #20 and the harnesses above, never from intuition.
- The bundle carries only what it uses (tree-shaken per-file imports; signing is main-thread and modal-scoped — key material never crosses a `postMessage` boundary, see `background-jobs-and-integrations.md`).
- New signing features (timestamp tokens, PAdES, ECDSA identities) extend this stack under the same constraints.

**Do not change unless**: the product explicitly decides to accept a third-party signing dependency (revising ADR-0001 AND this ADR, with the pdfsig/NSS + openssl harness matrix re-run green on the new stack before any release), or an upstream pdf-lib change breaks `pdfsign.ts`'s byte-exact patching assumptions (then fix in place and re-run `test_sign_pdf.mjs`).
**Evidence**: `src/engine/sign/*` headers; `worklog.md` Tasks 74/75; `docs/CHANGELOG.md` 3.21.0/3.22.0; invariants #20.
