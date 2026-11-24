# references/ — archived material only

Everything in this folder is **archived input** — none of it is imported, built, or
tested. The app and its gates never read from here (verified 2026-11-04, re-verified
2026-11-23: zero references to `references/` in `src/`, `scripts/`; tsconfig
excludes the whole tree).

- `archive/` — parked snapshots merged 2026-11-04:
  - `parked-2026-11-04/` — Task 44/45 unverified remains, recovered during the
    platform-restore reconcile (see its README). The top-level duplicate copy was
    removed 2026-11-23 (Task 58) — `archive/` holds the canonical one.
- `docs_extracted/` — docs snapshot extracted from `upload/docs.rar` (canonical
  home; the identical `upload/docs_extracted/` copy was removed 2026-11-23, Task 58).
  Stale by design — current docs live in `docs/`.
- `engine_extracted/` — engine snapshot extracted from `upload/engine.rar` (same
  dedupe note as above; stale snapshot of `src/engine/`).
- `parked-2026-11-19/` — the superseded Nov 4–12 draft cluster parked to restore
  `tsc 0` before the Task 56 commit (attachments-panel draft, AdsRail, OCR
  consent gate + preprocess-worker extras, e2e drafts for task54/57/58). See its
  README. 2026-11-23 (Task 58): `e2e_task53_ocr_no_autodl.sh` (lost-session gate
  for consent-bridge UI that never shipped) moved here, and the OCR extras were
  superseded by the landed `imageOpsCore`/`imageops.worker` implementation
  (ADR-0010) — the drafts remain for provenance only.

Do not add new live material here. Parked work-in-progress goes to
`references/parked-<date>/` (or `references/archive/parked-<date>/`) with a
provenance README.
