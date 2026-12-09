---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# Data Privacy & Compliance — PdfEditor

## 1. PII / sensitive data inventory

`[FACT]` The server holds NOTHING (no backend — ADR-0001; "never uploaded to us — there is no server", `privacy/page.tsx:19-24`). All "data at rest" is the user's own browser storage:

| Storage location | Sensitive content | Retention | Deletion |
|---|---|---|---|
| IndexedDB `pdfedito-session` (zustand persist v1) | full document bytes + annotations + attachment bytes + preferences during/after a session | until overwritten by the next session or cleared | user: editing a new doc overwrites; developer: clear in Settings/devtools; auto: hard restore failures clear (`documentActions.ts:226`) |
| IndexedDB `pdfedito` / `workingState` / `session` | legacy crash-recovery copy of the same | superseded layer, kept for recovery | `clearSession()` (`storage.ts:83`) |
| IndexedDB `pdfedit-ocr-langs` | downloaded OCR language packs (no PII) | forever (offline cache) | Settings/devtools |
| localStorage `pdfedito_recent_files` | file NAMES, sizes, timestamps (LRU cap 10) — metadata PII | until popped | per-row clear (`clearRecent`, `pageActions.ts:421`) + "Browsers cannot reopen files by path" (names only, `WelcomeScreen.tsx:243`) |
| localStorage `pdfedito_theme` / `pdfedito_prefs` / `pdfedit.scanNotice.dismissed` | preferences only | until cleared | — |
| Audit ring (memory only) | action log incl. file names in scopes; "Local-only, never transmitted" | 250 entries, session lifetime | export/clear in Bug & Capture tab |
| DSC modal state (.p12 password + derived key bytes) | signing identity secrets | lifetime of the modal / tab only | closing the modal discards them; never persisted to any store, never logged (audit rows carry names/mode only, `DscModal.tsx:188,350,355`) |

`[FACT]` No PII leaves the device except: OCR language pack downloads (jsDelivr — no document content), ads (env-gated, Welcome surface only, with CMP consent), and standard hosting requests. Redaction/logging of sensitive data: the audit ring stores file names in scope strings but never document content; console messages are code-authored, not content dumps.

## 2. Hard vs soft delete

`[FACT]` Hard delete only — `clearSession()` deletes IDB records; recents delete pops entries. No soft-delete/tombstone machinery exists. `[FACT]` Attachments deleted in-session are excluded from exports and GC removes orphaned payloads (S-01 fix, `reachabilityGc.ts`).

## 3. Anonymization

`[FACT]` N/A — no server-side records exist to anonymize.

## 4. Regulatory evidence

| Regime | Evidence in repo | Verdict |
|---|---|---|
| GDPR | Privacy page articulates data-minimum posture (`privacy/page.tsx`); no consent mechanism beyond ads CMP `[UNKNOWN]` | `[INFERRED]` architecture is privacy-friendly by construction; NO formal GDPR compliance program, DPIA, or DPA records exist in-repo |
| HIPAA | none | `[UNKNOWN]` — no controls evidenced; do not claim suitability for PHI |
| SOC 2 | none | `[UNKNOWN]` — no controls/evidence in-repo |
| PCI | none (no payments in-app) | N/A in-app; ads billing external `[UNKNOWN]` |
| WCAG 2.1 | Task 64: contrast gate 4.5:1 (35 pairs, `audit_contrast.py:28`), keyboard selection 2.1.1, disclosure semantics, focus management; "full screen-reader walkthrough (NVDA/VoiceOver…) remains manual-only" (`testing.md:48`) | `[FACT]` partial automated + manual a11y program |

## 5. Third-party processors (data shared with)

| Processor | Data shared | Gate |
|---|---|---|
| Cloudflare Pages | static app delivery + HTTP metadata (NOT document content — nothing is uploaded) | hosting |
| jsDelivr | nothing about the user beyond an ordinary CDN fetch, ONLY on explicit language download | user opt-in (`ocrLangs.ts:44-47`) |
| Google AdSense | ad delivery on Welcome surface when env-enabled; CMP consent | build-time env + ADR-0009 (`AdsBanner.tsx:29-30`) |

## 6. Privacy UX guarantees (code-enforced)

1. `[FACT]` Zero upload endpoints — no `XMLHttpRequest`/`FormData`/`WebSocket`/`sendBeacon` in `src/` (grep re-confirmed 2026-12-09, zero hits); `fetch` limited to same-origin assets + jsDelivr lang packs (`ocrLayer.ts:122`, `pdfExporter.ts:72`, `ocrLangs.ts:44-47`).
2. `[FACT]` OCR "nothing implicit": never prefetch/download a language the user didn't choose; never auto-run recognition; never auto-download results (`ocrPrefetch.ts:11-24`; `invariants-and-gotchas` #14).
3. `[FACT]` Ads never inside the editing workspace ("on the public landing and help pages only — never inside the editing workspace", `privacy/page.tsx:50-73`; ADR-0009 single Welcome surface).
4. `[FACT]` No analytics/telemetry/session recording (`privacy/page.tsx:80`).
5. `[FACT]` Delivery-clipboard privacy is enforced at the SOURCE (v3.22.4, open question #21 resolved): `scripts/rebuild-zips.sh` excludes `upload/` (workspace zip) and `public/qa-*` (both zips), and its privacy guards FAIL the build if those classes ever reappear; `upload/**` is purged from the tree (v3.20.1) and never re-tracked; pushes use curated allowlists (`scripts/push_*.sh` + `.zscripts/curated_push_*.sh`) with the PAT read only from `GH_PUSH_TOKEN`. Standing rule: run an MD5 sweep of any NEW `public/` fixture against `upload/` before it ships (three vitae-pattern leaks were caught and closed: `public/vitae.pdf` v3.20.2; `qa-mca1`/`qa-pmj` riding the zips v3.22.4).
6. `[UNKNOWN]` Privacy-page contact is a placeholder (`privacy@example.com`, `privacy/page.tsx:109-110`) — needs a real channel. Page dated "Last updated: October 29, 2026" (`:15`) — refresh if policy changes.
