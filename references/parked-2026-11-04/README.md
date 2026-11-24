# Parked 2026-11-04 — recovered files, unverified against the current tree

Everything in this directory was recovered from pre-rollback workspace
snapshots and parked (not deleted) during the Task 51 workspace tidy-up.
**None of it is compiled, imported, or executed by the shipping app.** Each
item is re-usable raw material — promote a file back into `src/`/`scripts/`
only together with the feature it belongs to, its type-check (tsc 0), and a
green suite run.

## Layout

- `src-engine-*.ts`, `src-engine-office/pageText.ts`, `src-state/blurEditor.ts`
  — engine-side leftovers of the **Task 44/45 documented loss** (pixel font
  classification + burn-face matrix, see worklog Task 44/45) and OCR
  line-formatting experiments. They type-check only against the lost type
  extensions (`TextLine.color/background`, `OcrWordItem.fontName/pooledBold`,
  `SCAN_TEXT_CHARS` export), which do not exist in the current tree.
- `scripts/` — e2e suites + harness generators whose features are lost or were
  never re-verified in this tree (`e2e_font_classify`, `e2e_ocr_font`,
  `e2e_caret_direction`, `e2e_edittext_ux`, `e2e_text_format`,
  `e2e_user_1pdf_edit`, `e2e_reorder_sequence`, `e2e_reorg_parse`,
  `e2e_production_readiness`, plus their tsconfigs/fixture generators and the
  `_swap_perf.py` probe helper used during the Task 51 before/after
  measurement).
- `scripts-fixtures-ocr-font/` — fixtures for the parked font suites
  (`scripts/fixtures/` retains the suites that ship: blue/red.jpg image
  fixtures).
- `public/` — fixtures used only by the parked suites.

## Provenance

- 2026-11-03/04 sessions (Task 50/51) worked from a restored snapshot in which
  these files were present but the platform had rolled tracked files back;
  Task 44/45 was declared a documented loss (worklog) — these are its remains.
- Suites referenced by `docs/testing.md` and the worklog Tasks 46–49 (the
  re-landed recovery) were **kept** in `scripts/` and committed:
  `e2e_ocr_edit_flow.sh`, `e2e_multi_merge.sh`, `e2e_scanocr_fallback.sh`.
