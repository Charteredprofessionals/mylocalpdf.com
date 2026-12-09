---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Human
---

# Documentation Program — Phase 3 Adversarial Verification (2026-12-09)

Third pass of the Phase 3 method (adversarial spot-simulation) — this time aimed at the modules that shipped AFTER the Phase-2 refresh (v3.22.5): the transport recompression (v3.22.6), the P0 security batch (v3.22.7), the search engine + find bar + page-jump (v3.23.0), and the remaining-triage fixes (v3.23.1). Method unchanged: for each critical module, SIMULATE a plausible well-intentioned change and a plausible outage report, then check whether the doc program (invariants, change-impact, testing, troubleshooting, runbook) would steer the next maintainer away from the mistake and toward the diagnosis. Wherever the simulation found a coverage gap, the gap was closed IN THIS PASS (rows added, assertions re-anchored).

## 1. Self-check re-run

`scripts/verify_doc_program.py`: **ALL CHECKS PASS** (metadata headers, AGENTS.md < 150 lines, inventory, SRS↔traceability 31/31 zero orphans, README index coverage). `scripts/verify_doc_citations_20261209.py`: 225/225 PASS post-v3.23.1 (re-run after the engine line shifts — no re-anchoring needed this time).

## 2. Adversarial spot-simulation results

| Module | Simulated change ("helpful" mistake) | Simulated outage report | Verdict before this pass | Action taken |
|---|---|---|---|---|
| `src/engine/redact.ts` (v3.22.7+v3.23.1 hardening) | "Raise `MAX_FORM_EXECUTIONS` to 4096 so big scans stop failing" / "restore the silent skip for fontless ops — aborting on garbage is rude" | "Redaction exported a file with extractable text under the box on a form-heavy page" | **GAP** — the P0 fixes existed only in CHANGELOG/worklog; no invariant forbade re-loosening the limits, no disposition row, no troubleshooting signature for the new failure modes | **CLOSED**: invariant #22 (fail-closed at every layer: TJ window, RedactionAbortError, XFA strip FIRST, fontless counted/warned); `SECURITY_AUDIT.md` dispositions SEC-D1…D7; testing.md suite row (11 suites / 49 checks); troubleshooting rows for "form limits exhausted" and `fontless:N` |
| `src/engine/textSearch.ts` + `SearchBar.tsx` (v3.23.0, new module) | "Switch matching to regex for word-boundary search" / "key the results cache by page index only — simpler" | "Ctrl+F freezes the tab on a hostile query" / "highlights drift after rotating" | **GAP** — no change-impact row, no suite row, no invariant stating ReDoS-immunity is BY CONSTRUCTION | **CLOSED**: invariant #23 (query NEVER compiled to RegExp; soft caps fail soft; full-signature cache keys); change-impact row "Search engine + find bar"; testing.md rows `test_text_search.ts` (21) + `tool_matrix_engine.ts` (18); troubleshooting rows for cap statuses and rotated-doc 0-matches |
| `scripts/serve_static.mjs` (v3.22.6 recompression) | "Pre-compress everything at build time and serve `.br` unconditionally — fewer runtime branches" | "An asset got BIGGER on the wire than its raw bytes" | **PARTIAL GAP** — recompression was documented in CHANGELOG + runbook, but nothing forbade the build-time pre-compression variant; the never-increase rule was not an invariant | **CLOSED**: invariant #24 (never-increase rule, brotli > gzip, per-(file, mtime, size) lazy cache); change-impact serve_static row extended with the rule + a wire-size verification step |
| `src/components/pdfedit/Viewport.tsx` (`PageJumpInput`, v3.23.0) | "Move the page-number input outside the global-key-guard list so arrows work while typing" | "Typing digits flips pages" | **COVERED** — the typing guard exclusion is stated in CHANGELOG v3.23.0 + the tool matrix (jump 5/5 with Escape revert), and the existing invariants keyboard-nav bullet covers the guard class; the input is `<input>`-tag-guarded (structural, not a list to maintain) | No change needed; covered by the existing mechanism + FULL_TOOL_MATRIX evidence |
| `src/engine/protect.ts` (`isPdfEncrypted`, v3.22.7) | "Re-add `catch { return false }` — unreadable files are probably fine" | "Compress produced a garbled file from an encrypted source" | **PARTIAL GAP** — the fail-closed semantics shipped in v3.22.7 CHANGELOG, but the change-impact protect row didn't state the propagation contract | **CLOSED**: change-impact protect row now states parse errors PROPAGATE + the rasterized-only rebuild (no plaintext fallback) with the Task 57 + audit evidence |

## 3. Hygiene item closed (from the Phase-2 known-limitations list)

`scripts/e2e_task66_quicktools.sh` asserted **12** quick-tool cards while the grid has **13** since the DSC card (v3.21.0) — the Phase-2 report logged this as a pending hygiene item. The assertion (header comment + A1 check) is re-anchored to 13 and the testing.md task66 row updated. Card count verified live in the tree (`WelcomeScreen.tsx` quick-tools grid = 13 buttons, labels enumerated incl. "Digital Signature").

## 4. Deliverables of this pass

- `docs/invariants-and-gotchas.md`: invariants #22 (redaction fail-closed), #23 (ReDoS-immune search), #24 (never-increase recompression).
- `docs/change-impact.md`: serve_static recompression clause; redaction-chain row hardened + new suite citations; protect row `isPdfEncrypted` contract; NEW search-engine row.
- `docs/testing.md`: suite rows for `test_redact_harness.ts` (49), `test_text_search.ts` (21), `tool_matrix_engine.ts` (18); task66 row re-anchored to 13 cards.
- `docs/SECURITY_AUDIT.md`: dispositions SEC-D1…SEC-D7 (desktop-triage P0 batch + Task 84 findings, all FIXED with version + regression pointers).
- `docs/troubleshooting.md`: 4 new diagnostic rows (form-limits refusal, `fontless:N`, search cap statuses, rotated-doc search).
- `scripts/e2e_task66_quicktools.sh`: 12 → 13 card assertion (hygiene closeout).

## 5. Known limitations (honest)

1. The simulated outages were NOT injected into a running browser for this pass — verdicts are coverage-verdicts (would the docs steer correctly?), not crash-reproduction exercises. The underlying behaviors themselves are harness-locked (49 + 21 + 18 engine checks) or were live-verified in the Task 83 UI sweeps.
2. Citation count grew with the new rows; the gate (225 → current) is re-run in the same session and every new `file:line` citation resolves at this tree.
3. Business/product `[UNKNOWN]`s remain as registered in `open-questions.md` (log, don't invent).
