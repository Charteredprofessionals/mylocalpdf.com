---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Human
---

# Roadmap — PdfEditor

`[FACT]` There are ZERO `TODO`/`FIXME`/`HACK` markers in `src/` (grep 2026-12-05) — planned work is evidenced instead by: `docs/tech-debt.md` open items, `docs/open-questions.md`, coverage gaps in `docs/testing.md`, and parked drafts in `references/parked-2026-11-19/` (superseded ones marked).

## Evidenced near-term work (code-derived `[INFERRED]`)

| Theme | Item | Evidence |
|---|---|---|
| Performance | Sequential per-page OCR remains the unbenchmarked scaling limit (tech-debt #15 remainder) | `testing.md:49-50`; `tech-debt.md` |
| Performance | True byte-streaming export output requires replacing pdf-lib's writer (documented limitation) | `invariants-and-gotchas` Task 65 note #74 |
| Test coverage | Automate: protect/password flow, merge/split modals, form fields, links, image stamping, themes, recents, prod-mode CSP smoke. (DSC signing got node+browser coverage in v3.21.0–v3.22.0; draw/type/upload SignatureModal remains manual) | `testing.md` §Coverage gaps |
| Accessibility | Full screen-reader walkthrough (NVDA/VoiceOver) over the canvas editing flow | `testing.md:48` |
| Platform | Safari/Firefox validation; browser floor decision (open-questions #4) | `open-questions.md` |
| Product | Non-English OCR bundled vs opt-in policy at scale (open-questions #5) | `open-questions.md` |
| Hygiene | `package.json` version sync to CHANGELOG authority (3.1.0 → v3.22.4); lockfile workspace-name mismatch | `tech-debt.md`; `release-process.md` §1 |
| Privacy | Replace placeholder privacy contact (`privacy@example.com`) | `privacy/page.tsx:109-110` |
| Hygiene | e2e_task66_quicktools expects a 12-card grid; the DSC card made it 13 (v3.21.0) — update the suite's count assertion before the next battery run | `testing.md` FR-018 note; `WelcomeScreen.tsx:132-199` |

## Parked / superseded (do NOT treat as planned)

`[FACT]` `references/parked-2026-11-19/`: ads-rail draft (parked — Auto Ads rejected by ADR-0009), attachments-panel-draft (superseded — Task 56 shipped properly), ocr-extras (superseded by ADR-0010 generated-worker pattern). `references/archive/parked-2026-11-04/`: pageText.ts experiment.

## Business roadmap

`[UNKNOWN]` No public-milestone, monetization, or growth plan is recorded in-repo. Skeleton for humans: (1) monetization decision — enable AdSense env + ads.txt (ADR-0009 path is built); (2) custom domain binding (`mylocalpdf.com` name appears in repo URLs `[INFERRED]` from push scripts); (3) language-pack policy; (4) compliance claims policy (GDPR wording needs human sign-off, `data-privacy-and-compliance.md` §4).
