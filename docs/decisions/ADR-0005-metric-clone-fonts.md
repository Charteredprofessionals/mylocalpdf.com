---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---
# ADR-0005: Metric-clone TTF strategy for named fonts

**Status**: Accepted
**Context**: Properties → text promises named fonts (Calibri, Arial, Helvetica, Verdana, Times New Roman, Garamond, Georgia). Browsers without those fonts must preview identically, and exported PDFs must embed real glyphs (no Standard-14 guessing) while staying license-clean.
**Decision**: Ship 18 metric-compatible clone TTFs in `public/fonts/` (Carlito→Calibri, Liberation Sans→Arial/Helvetica, Tinos→Times New Roman, DejaVu Sans→Verdana, DejaVu Serif→Georgia; 8.2 MB). Export embeds the mapped clone subset via `@pdf-lib/fontkit` (`FONT_FAMILY_TTF` in `src/state/types.ts`; `fetchTtf` cache + `embedFont(…, { subset: true })` in `src/engine/pdfExporter.ts`). Garamond has no clone → Standard-14 Times fallback. Canvas preview uses matching `@font-face` rules (`src/styles/app.css`). Edit Text reverse-maps embedded names (e.g. `ArialMT`, `Carlito`) via `familyFromName()` (`src/engine/textEdit.ts`).
**Alternatives** (evidenced): rely on system fonts — rejected (cross-OS preview drift, export gaps); embed original commercial fonts — rejected (licensing).
**Consequences**: Canvas = PDF fidelity (verified by `scripts/e2e_fonts.sh` C-suite); Garamond preview/export mismatch is a documented limit; font changes must touch 3 layers (change-impact.md §Global 4).
**Do not change unless**: a Garamond-compatible OFL clone is selected (then add files + table rows together), or pdf-lib/fontkit is replaced.
**Evidence**: `worklog.md` Task 14 (font work), `public/fonts/` contents, `types.ts:24-40` + FONT_* tables.
