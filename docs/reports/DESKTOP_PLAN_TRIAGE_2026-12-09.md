---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Human
---

# Desktop Hardening Plan (PdfEditor-Tauri v3.9.0) — Triage vs the Web Tree

A desktop-app hardening plan (Phases 1–6, six P0 claims) was supplied by the user as
"suggestions based on desktop app". Every claim below was re-verified **directly against
this web tree** by grep/read — the desktop file/line coordinates do not transfer (the
desktop tree is a Tauri superset). Verdicts: CONFIRMED / PARTIAL / N-A / QUEUED.

## P0 claims (Phase 1.1–1.3)

| # | Claim (desktop wording) | Verdict on web | Evidence / action |
|---|---|---|---|
| 1 | `TJ` >10-element array silent bypass in `redact.ts` | **CONFIRMED** | `src/engine/redact.ts:893-911` — the array-closing token decrements `arrayDepth` (`:897`) *before* the buffer-eviction guard (`:900-911`), so at the outer `]` the splice keeps only the last 12 operand tokens; for a `TJ` array with >10 inner tokens the opening `[` is evicted before the `TJ` operator is processed — same structural order as the desktop finding. **Queued P1 fix**: keep the closer inside the protected window (`arrayDepth > 0 \|\| (tok.t === 'arr' && !tok.open)`) + regression test (long kerned `TJ` run intersecting a redaction rect). Note: the 60k operand cap (`:904-908`) already fails closed on hostile streams — correct as-is. |
| 2 | Shared Form XObject multi-`Do` race + silent recursion limits | **CONFIRMED (limits); race QUEUED** | `src/engine/redact.ts:640-641` (`MAX_FORM_DEPTH = 8`, `MAX_FORM_EXECUTIONS = 256`) and silent skip guard `:1106` (`depth < MAX_FORM_DEPTH && formsExecuted < MAX_FORM_EXECUTIONS`) — execution silently stops past the limits (fail-open while redaction rects are active). **Queued**: fail closed when limits are hit during active redaction; targeted audit of the shared-stream multi-`Do` path. |
| 3 | Dead `!st.fontDict` fail-safe in `rewriteShowOp` | **QUEUED (structure differs)** | Web `rewriteShowOp` lives at `src/engine/redact.ts:706` and the surrounding execution loop was restructured vs the desktop copy; the specific dead-path claim needs a targeted audit — not confirmed, not refuted by this pass. |
| 4 | `flattenSourceAnnotations` runs before AcroForm value application | **PARTIAL** | Web exporter has no desktop-style `applyAcroFormValuesToPdfDoc` step (zero hits); widget flatten is `form.flatten()` at `src/engine/pdfExporter.ts:1107-1113`, best-effort with a **silent catch** (`:1110-1112`) — a fail-open worth tightening — running before true redaction (`:1115-1131`). **Queued**: tighten the catch for redaction-bearing exports + widget-AP staleness audit. |
| 5 | XFA `$`-backreference injection | **N/A** | Zero XFA handling in the web exporter (`pdfExporter.ts` grep clean). Web exports never inject XFA content; whether XFA active content passes through untouched on export is a queued question, not a confirmed leak. |
| 6 | Rust `dsc.rs` null-pointer UB | **N/A** | No `src-tauri` in this tree — DSC crypto is browser-only TypeScript in `src/engine/sign/` (`asn1`, `cert`, `ciphers`, `cms`, `incremental`, `pdfsign`, `pkcs12`, `rsa`), already cross-checked against openssl vectors by `scripts/test_sign_ciphers.mjs` + `scripts/test_sign_pkcs12.mjs`. |

## HIGH items spot-checked (Phase 1.2–1.3)

- `isPdfEncrypted` fail-open — **CONFIRMED**: `src/engine/protect.ts:80-86` returns `false`
  on ANY parse error (`catch { return false; }`) — an unreadable file is treated as
  unencrypted. Queued: propagate the parse error (fail closed).
- `window.open` hardening — **PARTIAL**: two call sites pass `'noopener'` without
  `'noreferrer'`: `src/components/pdfedit/canvas/AnnotationLayer.tsx:198`,
  `src/components/pdfedit/canvas/FormAndLink.tsx:18`. Queued one-liner each.
- TSA `http://` default — **N/A as written**: no `tsa`/`http://` hits in web
  `DscModal.tsx`.
- `sanitizeFilename` `..` bug — **N/A as written**: web attachments use a uniquify path
  (`src/engine/attachmentMeta.ts:74`); queued check that it also neutralizes traversal.
- Encrypted-export plaintext fallback — **QUEUED VERIFICATION**: no `encryptionConfig`
  hits in web `src/state/actions/`; the web encrypt path (`rebuildDecryptedCopy`) must be
  audited before claiming parity either way.

## Phases 2–6 mapping

- **Phase 2 (state/geometry)**: component names overlap but the desktop line coordinates
  do not map — treat the checklist (FindBar staleness, `thumbCache` eviction, canvas
  keying, pointer-capture) as an audit list; queued, not confirmed.
- **Phase 3 (bundle/workerization)**: web is already worker-first (single
  `public/workers/export.worker.js` compiled from `src/engine/exportWorker.ts` with a
  drift gate in `scripts/verify.sh`; transport compression shipped v3.22.6 — brotli −64%
  on the 1.8 MB export worker). Dual `pdf-lib` remains a **deliberate** seam
  (ADR-0002); the desktop TD-07 migration idea applies conceptually and needs its own
  cost/regression analysis before any change.
- **Phase 4 (tooling)**: web lint gate is already 0-warning; version authority is
  `docs/CHANGELOG.md` (package.json pinned at 3.1.0 by convention). No bun-script
  duplication to unwind in the web tree.
- **Phase 5 (redundant files)**: already executed in the web tree (v3.20.1 purge,
  v3.22.4 zip-privacy rebuild with guard rails).
- **Phase 6 (docs)**: the web doc program (41 deliverables + ADR-0011) was refreshed and
  delivered in v3.22.5 with 225 machine-checked citations
  (`docs/reports/DOC_PROGRAM_REFRESH_2026-12-09.md`).

## Execution order adopted

1. P0-1 `TJ` array fix + regression test (redaction-critical).
2. P0-2 fail-closed form limits; Form XObject race audit.
3. `protect.ts` `isPdfEncrypted` fail-closed + exporter silent-catch tightening.
4. `window.open` `noreferrer` pair; attachments traversal check.
5. Remaining Phase-2 checklist audits (FindBar staleness, thumbCache, canvas keying).
