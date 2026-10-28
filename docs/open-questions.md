# Open Questions — PdfEditor

Every UNKNOWN needing a human. Code can't answer these; answers should be folded back into the docs (ADR decisions / invariant notes).

| # | Question | Why it matters | Best current guess (INFERRED) |
|---|---|---|---|
| 1 | Was the "R10 audit" run by an external reviewer? Where is the audit report referenced by comments (`next.config.ts:11`, `src/proxy.ts:4` — "v3 audit", "§9.1")? | Those citations are load-bearing rationale for CSP choices; the report itself is not in the repo | Audit doc was external/lost; ADR-0004 captures the surviving decisions |
| 2 | Is `reactStrictMode: false` a considered choice or template default? | Re-enabling would double-run effects; canvas/worker lifecycles may not tolerate it | Considered-ish (canvas + worker lifecycle), but untested |
| 3 | ~~Should `src/app/api/route.ts`, `prisma/`, `db/`, `mini-services/`, `examples/` be deleted?~~ **ANSWERED 2026-10-27** — deleted (tech-debt #3 resolved); grep-verified zero references first. | was: mislead readers into assuming a backend | done |
| 4 | Target browsers/OS floor? PRD says "Windows / WebView2" (`docs/PRD.md §1`) but app ships web-first | Font fallbacks, `scrollend` support (nav guard uses it with fallback), WASM features | Modern evergreen Chromium-first; Safari/Firefox untested |
| 5 | Non-English OCR (deu/fra/…) — product requirement or eng-only forever? | 46 MB `public/ocr/` grows ~10-15 MB per language; CSP/offline contract must hold per language | eng-only for now; architecture already supports more |
| 6 | ~~`Garamond` — acceptable to ship Standard-14 Times fallback, or must we bundle a Garamond-like metric clone?~~ **RESOLVED (Task 28, 2026-10-28): Garamond REMOVED entirely** (user decision over metric-clone licensing work). Font tables cleaned; restored sessions migrate `garamond→times`; imported `/garamond/` embedded fonts still coerce to Times via `textEdit.familyFromName`. Properties no longer offers Garamond. | — | Closed by removal |
| 7 | Multi-window / multi-tab behavior on the same document: autosave last-writer-wins — is a conflict UX needed? | IndexedDB `workingState` is single-slot | Last-writer-wins is fine for now (single-user tool) |
| 8 | Any licensing constraints for shipped TTFs (Carlito/Liberation/Tinos/DejaVu) beyond their standard licenses (OFL/Apache)? | Redistribution compliance for the workspace zip | Standard OFL/GPL+exception licenses cover it; no legal review done (UNKNOWN) |
| 9 | Is there a planned production deployment target (the Caddyfile suggests a platform preview gateway only)? | Prod-mode CSP smoke isn't exercised anywhere today | Preview-gateway only; no deploy pipeline |
| 10 | ~~Should the `tests/` platform scripts stay in-repo, or move out of the app workspace?~~ **ANSWERED 2026-10-27** — renamed to `platform-tests/`, excluded from tsc. | was: masquerade as the app test suite | done |
