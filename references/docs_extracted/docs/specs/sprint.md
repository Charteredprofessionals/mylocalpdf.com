# Sprint: PdfEditor v3.0 — Competitive Parity Remediation

> Owner: Tech Lead | Source: `task_dag.json` (18 tasks, 3 waves)
> Paradigm: `/clean-code` | Target: switch-ready parity with Adobe Acrobat Pro
> Rule: a task starts only when every `depends_on` task is green (verify loop).

## Objectives
1. **Restore credibility (Wave 0):** make security claims true — encryption applied (B1), redaction permanent (B2), undo complete (B6), Bates rotation-correct (B9), UX navigation + focus (UX).
2. **Legal/Enterprise parity (Wave 1):** PAdES signatures (B3), real AcroForm (B5), WCAG 2.1 AA + PDF/UA (B7), worker OCR + progressive load + autosave (§4), font fidelity + overflow (§4), PWA (mobile).
3. **Full parity + differentiator (Wave 2):** real content editing (B4), opt-in e-sign/collab (B8), batch wizard, PDF/A, audit log + sanitize.

## Scope (phases)
| Phase | Scope | Tasks |
|---|---|---|
| **Wave 0 — Credibility (0–2 wk)** | Exporter Modularization, Store, Encryption, Redaction, Undo, Bates, Command Palette/Focus, PWA | TASK-200, TASK-206, TASK-201, TASK-202, TASK-203, TASK-204, TASK-205, TASK-212 |
| **Wave 1 — Legal/Enterprise (1–3 mo)** | PAdES, AcroForm, WCAG/PDF-UA, OCR Worker+Progressive, Fonts/Overflow | TASK-207, TASK-208, TASK-209, TASK-210, TASK-211 |
| **Wave 2 — Full Parity (3–6 mo)** | Content Edit, Opt-in e-sign, Batch, PDF/A, Audit | TASK-213, TASK-214, TASK-215, TASK-216, TASK-217 |

## Execution Waves
| Wave | Theme | Tasks (parallel where independent) |
|---|---|---|
| **W0** | Credibility Restore | ► TASK-200 exporter modularize │ ► TASK-206 store │ ► TASK-212 PWA (independent) → ► TASK-201 encrypt │ ► TASK-202 redact │ ► TASK-204 bates │ ► TASK-203 undo (needs 206) │ ► TASK-205 palette/focus (needs 206) |
| **W1** | Legal/Enterprise Parity | ► TASK-207 PAdES │ ► TASK-208 AcroForm │ ► TASK-209 WCAG (needs 205,206) │ ► TASK-210 OCR/perf (needs 206) │ ► TASK-211 fonts (needs 200) |
| **W2** | Full Parity | ► TASK-213 content edit (needs 200,206) │ ► TASK-214 e-sign (needs 207) │ ► TASK-215 batch (needs 201,202,204) │ ► TASK-216 PDF/A (needs 200,211) │ ► TASK-217 audit (needs 206) |

## Dependency Graph (edges)
```
W0  TASK-200 ─┬─► TASK-201 ─┐
              ├─► TASK-202 ─┤
              ├─► TASK-204 ─┤
              ├─► TASK-207  │
              ├─► TASK-208  │
              ├─► TASK-211 ─┤
              └─► TASK-216  │
    TASK-206 ─┬─► TASK-203  │
              ├─► TASK-205 ─┼─► TASK-209
              ├─► TASK-210  │
              └─► TASK-217  │
    TASK-207 ────────────────► TASK-214
    TASK-201/202/204 ────────► TASK-215
```

## Critical Path
```
TASK-200 → TASK-201 → TASK-215 → (Wave2 batch)
TASK-206 → TASK-203 (undo)  |  TASK-206 → TASK-209 (WCAG)
```

## Definition of Done per Wave
- **W0:** encrypted export actually requires password; redacted text unrecoverable by inspector; 100% actions undoable; Bates correct on rotated pages; Ctrl+K + all 22 modals focus-trapped; installable PWA.
- **W1:** signature validates in Acrobat; exported forms fillable in Reader; passes axe + PDF/UA; OCR non-blocking on 200-page doc; fonts embedded, no header/footer overflow.
- **W2:** body-text edits mutate content stream; opt-in e-sign loop works offline-unaffected; batch sequence unattended; valid PDF/A; audit log + hidden-data sanitize present.

## Test Strategy
- **Engine unit tests** (Vitest, Node) per module: encryption negative test, redaction-permanent test, bates-rotation test, history-coverage test, pades-validation test, acroform test, font-fidelity test, pdfa test, audit test.
- **UI tests** (Vitest + Testing Library): command palette opens on Ctrl+K, modal focus trap + ESC, WCAG axe.
- **Regression**: existing `tests/engine.test.ts` must stay green through TASK-200 refactor.
- **Integration**: end-to-end export flows produce Acrobat-validatable output.

## 🛑 MANDATORY APPROVAL GATE
Between Phase 1 (Architecture) and Phase 2 (Coding). Author must inspect `architecture.md`, `schema.md`, `task_dag.json`, `sprint.md` before any code is written. `config.json` sits at `currentPhase: "Architecting"` with `approvalGates.architecture: false` until the gate flips to approved.

---

## Recently Completed (post-sprint maintenance)

| Item | Change | Files |
|---|---|---|
| Settings & Preferences modal | New tabbed `SettingsModal` (Themes / Mouse & Keyboard / Bug & Crash Capture / Keyboard Shortcuts) opened from Activity Rail gear | `src/components/Modals/SettingsModal.tsx`, `ActivityRail.tsx`, `App.tsx` |
| Five-theme system | `design-tokens.css` defines `theme-light/sepia/nordic/dark/oled`; applied via `body.theme-<x>`, persisted to `localStorage` | `src/styles/design-tokens.css`, `src/state/store.ts`, `App.tsx` |
| Keyboard Shortcuts migrated into Settings | Removed standalone `KeyboardShortcutsModal`; shortcuts now a Settings tab (`SHORTCUTS` exported) | `SettingsModal.tsx`, `App.tsx`, `EditWorkspace.tsx` |
| OCR background auto-download | `OcrWorkspaceView.handleRunOcr` registers a store background task and calls `triggerAutoDownload()` so the `.txt` downloads even after navigating away | `src/state/store.ts`, `OcrWorkspaceView.tsx` |
| Reorder original vs. sequence | Organize thumbnails show immutable `Orig #N` badge plus current `Page N` label | `OrganizeWorkspaceView.tsx`, `PageReorganizerModal.tsx` |
| Toolbar styling consistency | Unified disabled-state opacity + `:focus-visible` outlines | `src/styles/app.css` |
| Hidden marketing copy | Product positioning strings (e.g. "100% Client-Side", "zero-cloud") removed from user-facing UI; sample-doc text neutralized | `HomeWorkspace.tsx`, `samplePdf.ts`, `MetadataModal.tsx` |
| Installable offline PWA (TASK-212) | Rewrote `public/sw.js` as valid JS with SPA-navigation + stale-while-revalidate asset caching; neutralized `manifest.json` copy (removed marketing terms); moved SW registration to `main.tsx` (prod-only) | `public/sw.js`, `public/manifest.json`, `src/main.tsx`, `index.html` |
| Tests & build | 65 Vitest tests passing; `tsc` clean; production build green | `tests/ui/settings_and_themes.test.tsx` |

> Status: all committed; `npm run build` and `npm test` green.
