# Testing — PdfEditor

FACT unless tagged. There is no unit-test runner; verification = tsc + eslint + shell-driven E2E against the real UI.

## Gates (run in this order before declaring any change done)

```bash
npx tsc --noEmit          # 0 errors required (build enforces too: next.config.ts)
npm run lint              # must be clean
bash scripts/e2e_*.sh     # relevant suite(s) below
```

## E2E organization

- **Driver**: `agent-browser` CLI (headless Chromium). Sessions MUST be `close`d after each suite — leaked browsers crashed the sandbox before (invariants §10).
- **Locator strategy**: prefers semantic helpers on `window.__pdfedit` (`store.setTool()`, `store.select()`), falls back to CSS/text selectors. Gotchas: eval needs explicit `(() => …)()`; click coords must avoid the top page-bar strip (use `x = width*0.08, y = height*0.35`); after `setTool` allow a settle delay.
- **Assertions**: DOM state + `window.__pdfedit.store` fields + exported-byte round-trips via `debugVerifyExport`/`debugPageText`. Every suite ends with **zero page/console errors** and a PASS/FAIL tally.

## Suites → guarded areas

| Suite | Checks | Guards |
|---|---|---|
| `scripts/e2e_task50_crop_scope.sh` | 19 | Edit-workflow drag-crop confirm bar (This page / All pages / Cancel): single-page crop isolated to page 2 (exact dragged-rect match + audit row), /CropBox verified per page via pypdf round-trip (page 2 only; pages 1+3 full mediabox), single-undo revert, All-pages regression on 3 pages (same rect everywhere + crop-all audit), Escape cancel, clean console/dev.log |
| `scripts/e2e_task13_ocr_engines.sh` | 17 | Nav buttons+keyboard (A1–A5), font dropdown groups+live switch (B1–B3), OCR modal+engine on 12-page scan: 756 words @95% conf, searchable layer (C1–C3), DOCX zip (D1), EPUB payload (E1), preflight (F1), DOCX→PDF render (G1), no errors (H1) |
| `scripts/e2e_task12_scanned.sh` | 20 | Scanned notice (exact copy, learn-more, dismissal persistence across reload), locate outlines, dual-mode text tool, too-small guard, empty-click box + undo, honest toasts |
| `scripts/e2e_crop_margins.sh` | 18 | Margins panel, live preview rect, odd/even scoping, single-step undo, /CropBox verified via pdf.js round-trip, degenerate guard, Escape close |
| `scripts/e2e_fonts.sh` | A/B/C/D | Dropdown structure, live switch, 7-font export embedding, console health |
| `scripts/e2e_live_ink.sh` | — | Pen/highlighter progressive ink, commit, tail capture |
| `scripts/e2e_flex_sidebar_convert.sh` | — | Sidebar flex-hide, convert menu |
| `scripts/e2e_crop_margins.sh`/others (one-off) | — | earlier task suites retained as regression bank |

`scripts/audit-verify-encrypted-export.mjs` — byte-level verification of encrypted exports (protect flow). `platform-tests/*.sh` are platform runtime-build scripts, NOT app tests (renamed from `tests/` 2026-10-27). One-shot gate: `bash scripts/verify.sh [--quick]`.

## Coverage gaps (what is NOT guarded — INFERRED from suite list)

- No automated coverage: protect/password flow (manual only + audit script), merge/split/compress modals, signature modal, form fields, links, image stamping, themes, recents/autosave recovery, prod-mode (CSP) smoke, i18n, mobile viewports, >100-page perf.
- OCR asserted with `eng` only; other languages untested.

## How to verify a change safely

1. Map the change to change-impact.md rows → run the listed suites (minimum: the suite guarding that area + `e2e_task13_ocr_engines.sh` as the widest smoke).
2. Touching export/coordinates? Add a `debugVerifyExport` round-trip assertion to your manual check before trusting visuals.
3. Touching `src/proxy.ts`/CSP? Dev suites CANNOT catch it — run `npm run build && npm run start` and load `/` once.
4. Touching store/history? Verify undo granularity manually (one action = one undo step).
5. New fixture files go in `public/` (committed) so suites stay reproducible.
6. After green: update affected docs (change-impact rows, invariants, CHANGELOG) + `worklog.md` entry with suite name and pass counts (existing convention).
