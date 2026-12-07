---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code, Human
---

# Documentation Program — Verification Report (Phase 3)

Execution record of the "Document a Production App (Mode 1)" program against the v3.19.0 tree, 2026-12-05. Baseline commit for all doc headers: `acb5a36d41a1cf2a11de4afb13db61a6f10455a6`.

## 1. What was executed

**Phase 1 (discovery)** — three parallel evidence sweeps (foundation / safety / product-security) returned cited evidence packets; blocking business questions were answered with the standing "proceed with `[UNKNOWN]` placeholders" instruction, so all business unknowns were logged to `docs/open-questions.md` instead of invented.

**Phase 2 (sequential generation, dependency order)** — 41 files written or refreshed:

| Batch | Files |
|---|---|
| Foundation (7) | `docs/architecture.md` (new), `system-map.md`, `data-model.md`, `api-contracts.md` (rewrites), `background-jobs-and-integrations.md` (new), `config-and-env.md` (rewrite), `dependencies.md` (new) |
| Safety & debugging (6) | `change-impact.md`, `invariants-and-gotchas.md`, `testing.md`, `tech-debt.md` (headered + Task 67/v3.19 rows + invariants #17–19 + battery note), `troubleshooting.md` (full rewrite), `decisions/ADR-0001…0010` (headers + ADR-0010 "Do not change unless" section) |
| Ops & security (9) | `dev-setup.md`, `deployment.md`, `release-process.md`, `observability.md`, `runbook.md`, `security.md`, `data-privacy-and-compliance.md`, `risk-register.md`, `ownership.md` (all new) |
| Product (7) | `product/glossary.md`, `project-charter.md`, `prd.md`, `srs.md`, `user-flows.md`, `traceability.md`, `roadmap.md` (all new; supersede the stale desktop-era PRD/roadmap docs, which remain as history) |
| Indexes (3) | `docs/open-questions.md` (20 consolidated unknowns), `docs/README.md` (categorized index with required columns), root `AGENTS.md` (Top-8 index, 11 hard rules, <150 lines) |

## 2. Self-check results (machine-checked, `scripts/verify_doc_program.py`)

| Check | Result |
|---|---|
| Metadata header (`last-verified` / `commit-sha` / `source-of-truth`) on every deliverable | **41/41 PASS** (30 docs + AGENTS.md + 10 ADRs) — AGENTS.md initially failed (blockquote-only header) → frontmatter added |
| `AGENTS.md` < 150 lines | **PASS — 82 lines** |
| Deliverable inventory | **PASS** — all 30 spec paths + 10 ADRs present |
| Traceability orphan check (FR/NFR ids srs ↔ traceability) | **PASS — 29/29, zero orphans** — one orphan found initially (`NFR-010` hidden in a combined `NFR-009/010` row) → row split |
| `docs/README.md` index coverage of new docs | **PASS** |
| Placeholder sweep (`TODO`/`FIXME`/`XXX`/`【`) in generated docs | **PASS — zero** (codebase itself also has zero TODO markers, grep 2026-12-05) |

## 3. Citation spot-check (evidence discipline)

14 high-risk `file:line` citations were re-verified directly against source with `sed -n '<line>p'`:

- Exact matches: `redact.ts:1353` (`applyTrueRedaction`), `redact.ts:845` (`T* … Tw … Tc` order), `exportActions.ts:324` (`getExportedStateBytes`), `storeCore.ts:50` (`PERSIST_NAME 'pdfedito-session'`), `pdfRenderer.ts:36` (`MAX_PAGES = 2000`), `limits.ts:23` (`UNCOMPRESSED_CEIL_BYTES 512 MB`), `protect.ts:13` (`@cantoo` import), `ocrLangs.ts:31` (`BUNDLED_OCR_LANGS ['eng']`), `historyManager.ts:80` (`MAX_MASS 64 MB`), `reachabilityGc.ts:97` (encrypted skip comment), `store.ts:318` (`pendingModal` consumption), `textEdit.ts:598` (`isPageScanned`) — **12/12 exact**.
- Range citations verified as range starts: `appState.ts:111-114` (pendingModal "deliberately NOT persisted" comment block), `exportOpsClient.ts:148-161` (timeout-latch comment block) — **2/2 consistent**.

## 4. Adversarial simulation — 3 random modules (deterministic pick: one engine, one UI, one crypto)

| Module | Simulated modification | Simulated outage | Verdict → action |
|---|---|---|---|
| `src/engine/flatten.ts` | "Add flatten option to skip link annotations" — change-impact had the test cited but NO dedicated row; the load-bearing "links stay interactive" contract was undocumented | "Flattened export still shows interactive widgets" — troubleshooting had NO row | **Gaps fixed**: dedicated change-impact row (flatten pass order, toggles, default `flattenAnnotations: true`, harness refs); troubleshooting row; NEW invariant bullet ("Flatten bakes `/Annots` but links stay interactive") |
| `src/components/pdfedit/ThumbnailSidebar.tsx` | "Change card layout / DnD" — dedicated change-impact row already exact (thumbQueue one-at-a-time, cache fingerprinting, tests) | "Thumbnails blank/stale after document swap" — no troubleshooting row | **Gap fixed**: troubleshooting row (thumbQueue + `clearRenderCache()` discipline + verifying suites) |
| `src/engine/protect.ts` | "Change permission defaults / password minimum" — change-impact row already exact (`@cantoo` isolation, `encryptDocumentStrings` load-bearing, attachments pass-through, verify harnesses) | "Protected PDF opens without password prompt" — garbling symptom existed, no-prompt symptom did not | **Gap fixed**: added no-prompt symptom row (`isPdfEncrypted`, byte-level audit script) |

Post-fix simulation verdict: all three modules now have exact, accurate paths in `change-impact.md`, `invariants-and-gotchas.md`, and `troubleshooting.md`.

## 5. Known limitations (honest)

1. Business/product unknowns remain `[UNKNOWN]` by instruction (Phase 1 "proceed with placeholders") — 20 items registered in `open-questions.md` (#11–#20 are new from this program).
2. Docs-only change: no code was modified, so the verification battery was not re-run; `tsc`/`eslint` are unaffected. The self-check script + citation spot-checks above are the verification for this change.
3. Line numbers drift as code evolves — every doc header carries the SHA it was verified against; refresh per the `docs/README.md` drift-check rule (`git diff <last-verified-sha>..HEAD`).
4. Historical docs (`PRD.md`, `ARCHITECTURE.md`, `adr/`, spec package) were deliberately left as-is and marked superseded in the index rather than deleted.
