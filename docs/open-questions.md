---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Human
---

# Open Questions — PdfEditor

Consolidated `[UNKNOWN]` register across all docs (documentation program, 2026-12-05). Code can't answer these; answers should be folded back into the owning doc (noted per row). Struck-through items are resolved (kept for history).

| # | Question | Why it matters | Owning doc | Best current guess (INFERRED) |
|---|---|---|---|---|
| 1 | Was the "R10 audit" run by an external reviewer? Where is the audit report referenced by comments (`next.config.ts:11`, `src/proxy.ts:4` — "v3 audit", "§9.1")? | Load-bearing rationale for CSP choices; the report is not in the repo | security.md | Audit doc was external/lost; ADR-0004 captures surviving decisions |
| 2 | Is `reactStrictMode: false` a considered choice or template default? | Re-enabling double-runs effects; canvas/worker lifecycles may not tolerate it | architecture.md §2 | Considered-ish (canvas + worker lifecycles), but untested |
| 3 | ~~Delete `src/app/api`, `prisma/`, `db/` vestiges?~~ **ANSWERED 2026-10-27** — deleted (tech-debt #3). | was: mislead readers about a backend | — | done |
| 4 | Target browsers/OS floor? PRD said "Windows / WebView2" but app ships web-first; Safari/Firefox untested | Font fallbacks, `scrollend`, WASM features | srs.md NFR-010 | Modern evergreen Chromium-first |
| 5 | Non-English OCR — bundle languages or opt-in download forever? | 46 MB `public/ocr/` grows ~10-15 MB/language; offline contract per language | roadmap.md | Opt-in (eng bundled); architecture supports more |
| 6 | ~~Garamond metric clone?~~ **RESOLVED (Task 28)** — removed entirely; sessions migrate `garamond→times`. | — | — | Closed by removal |
| 7 | Multi-tab same-document autosave: last-writer-wins acceptable? | IDB `pdfedito-session` is single-slot | charter.md Assumptions | Fine for a single-user tool |
| 8 | Licensing constraints for shipped TTFs beyond OFL/Apache? | Redistribution compliance (workspace zip) | dependencies.md §3 | Standard licenses cover it; no legal review done |
| 9 | Production deploy target & custom domain? Caddyfile suggests platform preview gateway; is `mylocalpdf.com` attached in the Cloudflare dashboard? | Prod CSP smoke, DNS/canonical URLs | deployment.md | Pages project `pdfeditor` exists; domain binding unknown |
| 10 | ~~`tests/` platform scripts stay in-repo?~~ **ANSWERED 2026-10-27** — renamed `platform-tests/`, excluded from tsc. | — | — | done |
| 11 | **Business goals, budget, success metrics, stakeholders?** No artifacts in repo; no analytics by design. | charter/success measurement | charter.md, prd.md | Privacy-first public tool; monetization dormant (env-gated ads) |
| 12 | **Is i18n a requirement?** UI is English-only; no locale files. | srs NFR-009 status; effort estimate if yes | srs.md NFR-009 | English-only by choice `[INFERRED]` |
| 13 | **Does `.github/workflows/ci.yml` actually run on the remote?** (defined in-repo; activates "when the full source tree lands on GitHub"); pin wrangler version? | CI is the only automated gate besides local battery | deployment.md, risk-register R13 | RESOLVED 2026-12-07 (Task 73): 12 runs, 12× success (latest on 3e0a010) — CI is live and green; wrangler pin not applicable (CI does not deploy) |
| 14 | **Who owns this project?** No CODEOWNERS, no maintainer identities; git blame unreliable (sandbox snapshot commits). | Review routing, escalation | ownership.md | [UNKNOWN] |
| 15 | **Align `package.json` version (3.1.0) with CHANGELOG v3.19.0?** | Tooling/human confusion; release naming | release-process.md §1, tech-debt | Yes — trivial sync; CHANGELOG is authority |
| 16 | **Dependency CVE policy?** No `npm audit` gate, Dependabot, or advisory channel in-repo. | Supply-chain risk R9 | dependencies.md §5, security.md §8 | Manual battery + ADR-0001 freeze is the current control |
| 17 | **Vulnerability disclosure channel / security.txt?** None exists. | Coordinated disclosure | security.md §8 | Needed before public launch |
| 18 | **Uptime/SLA expectations & monitoring?** No in-repo alerting; Pages metrics only. | runbook escalation, risk R8 | observability.md §3, runbook.md §9 | Best-effort hosting, no SLA recorded |
| 19 | **Compliance claim sign-off** — GDPR-friendly wording is code-derived only; HIPAA/SOC2/PCI have no controls. | Do not overclaim publicly | data-privacy-and-compliance.md §4 | Human sign-off required before any claim |
| 20 | **Real privacy contact** to replace `privacy@example.com` placeholder. | Legal/compliance surface | data-privacy-and-compliance.md §6 | Needed before public launch |
| 21 | ~~**Exclude `upload/` from `download/pdf-editor-workspace.zip`?**~~ **RESOLVED 2026-12-08 (Task 79, v3.22.4)** — clean-staging rebuild: `rebuild-zips.sh` excludes `upload/` (workspace) and `public/qa-*` (both zips — hash audit found `qa-mca1`/`qa-pmj` byte-identical to user uploads riding the `public/*.pdf` glob); sanitized zips pushed; privacy guards added | was: privacy surface inside a tracked deliverable; zip structure change | rebuild-zips.sh, CHANGELOG 3.20.1 | closed — delivery zips never carry user documents |
