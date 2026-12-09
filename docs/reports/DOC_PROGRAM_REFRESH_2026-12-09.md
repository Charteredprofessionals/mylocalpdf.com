---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Human
---

# Documentation Program — Refresh Record (Phase 2 batch delivery, 2026-12-09)

Execution record for the queued "Phase 2 batch" against the **v3.22.4 tree** (HEAD `e0abbb1bef4e485ba194a56ab9380cf9b69c1f57`). Supersedes the verification scope of `DOC_PROGRAM_VERIFICATION_2026-12-05.md` (whose baseline SHA `acb5a36d…` no longer exists — snapshot-history rewrites).

## 1. Why a refresh was required

The 2026-12-05 program verified 41 docs against v3.19.0. Tasks 69–79 (v3.19.1→v3.22.4) then shipped: DSC signing (`src/engine/sign/`, ADR-class decision), the page-spec engine (v3.20.0), the production static server + preview switch (v3.22.2), the ContinuousScroller fix (v3.22.3), the favicon (v3.22.1), and the zip-privacy purge (v3.22.4). Staleness audit: `serve_static`, `pageSpec`, `favicon`, `ContinuousScroller` had ZERO mentions across all 41 docs; the `sign/DSC` mentions were the pre-DSC stamp tool. Additionally the deliverables had never been pushed (allowlist grep over all push scripts).

## 2. What was executed

- **27 of 41 docs edited**; every added fact re-derived from the current tree with `[FACT]`+file:line discipline. Highlights: new invariants #20/#21; new ADR-0011; SRS FR-020/FR-021 + traceability sync (31/31); troubleshooting +9 rows; change-impact +5 rows; testing +4 suites; deployment/runbook/release-process/security/data-privacy/tech-debt/risk-register brought current (CI resolved, GH_PUSH_TOKEN documented, R16 added); AGENTS.md 85 lines (rules 12–13).
- **Citation drift audit** (`scripts/verify_doc_citations_20261209.py`): 225 assertions re-checking every file:line citation in the refreshed docs → **225/225 PASS**; 30 drifted citations corrected (full list in `worklog.md` Task 80).
- **Phase 3 self-check re-run** (`scripts/verify_doc_program.py`, ADR count 11): **ALL CHECKS PASS** — 42 metadata headers `2026-12-09` @ `e0abbb1b…`; AGENTS.md 85 < 150; inventory 31/30 + 11/11 ADRs; SRS↔traceability 31/31, zero orphans; README index coverage complete. (One dropped FR-016 traceability row was introduced by a batch edit and caught + fixed by this check — the check doing its job.)
- **Headers swept** to `2026-12-09` / `e0abbb1bef4e485ba194a56ab9380cf9b69c1f57` across all 42 files (`scripts/sweep_doc_headers_20261209.sh`); `docs/README.md` per-row dates updated.

## 3. Adversarial spot-simulation (continuing the Phase 3 method)

| Module | Simulated change | Simulated outage | Verdict |
|---|---|---|---|
| `src/engine/sign/pdfsign.ts` | "Switch RSA padding to raw digest" | "Adobe says signature invalid" | Covered: invariants #20 names DigestInfo-wrapping as load-bearing with the NSS/Adobe failure mode; testing.md requires the full node suite for sign changes; ADR-0011 bar |
| `scripts/serve_static.mjs` | "Cache the parsed `_headers` for perf" | "Rebuild → every handler dead (React #608)" | Covered: change-impact row (mtime re-read `:64-71`), troubleshooting row, runbook §6b, invariants gotcha |
| `src/engine/pageSpec.ts` | "Sort/dedupe the parsed output for cleanliness" | "Extract `3,1` returns pages in 1,3 order; `0` blanks vanish" | Covered: invariants #21 (order = typed order, blank materialization), testing `test_pagespec.ts` row, glossary page-spec term |

## 4. Known limitations (honest)

1. `e2e_task66_quicktools.sh` still asserts a 12-card grid — the DSC card (v3.21.0) made it 13; the suite needs its count assertion updated before the next battery run (logged as a roadmap hygiene item; docs-only change here, no suite touched).
2. `docs/testing.md` `testing.md:47/48` self-cites were renumbered implicitly by edits; the coverage-gap rows now self-reference by section, not stale line numbers.
3. The GitHub push of this docs delta LANDED same-session as `91cec998f60b3883c8f1096f6324accbc521e0a3` (first attempt hit a transient PAT rejection, the immediate retry succeeded; verified by ls-remote SHA match + fresh-fetch tree equality). Correction notes (CHANGELOG/worklog/report push-status wording) ride a small follow-up curated push.
4. Business/product `[UNKNOWN]`s remain as registered in `open-questions.md` (per the standing instruction to log rather than invent).
