# Unified PDF Processing Workflow — Gap Analysis (Task 57)

Analysis of the mandatory architectural spec — **ONE SESSION → MULTIPLE OPS → ONE CUMULATIVE STATE → ONE FINAL SAVE** — against the shipped pipeline (baseline v3.9.0, Task 56). FACT unless tagged. Every claim below points at code.

**UPDATE 2026-11-23 (Task 57, v3.10.0): G1, G2 and G4 are CLOSED** — see the ✅ marks below. Remaining open: G3 (documented as intended) and G5 (optional preflight surface).

## 1. What the pipeline ALREADY satisfies (no work needed)

| Spec requirement | Status | Where |
|---|---|---|
| ONE PDF session — all tools operate on the latest modified state | **SATISFIED** | Single in-memory document: `state.fileBytes` + `pdfDoc` (`store.ts openBytes` pivot). Every tool reads/writes the same store; no tool owns a private copy. |
| Cumulative execution — each op applies to the previous op's result | **SATISFIED** | Page ops (rotate/delete/reorder/crop), annotations, and document-level configs all mutate the same cumulative state; the export applies ALL pending pieces in one deterministic order (`exportModifiedPdf`: rebuild → sanitize → excise → draw → Bates → watermark → header/footer → flatten → redact → burn → attachments → save). |
| No mandatory intermediate saves | **SATISFIED** (one carve-out, §2 G1) | All tools work in memory. Downloads happen only on explicit user actions (Save, Convert, Protect copy) — none is required between tools. |
| Automatic undo/redo | **SATISFIED for page/annotation ops** | `HistoryManager` (100 steps, 64 MB mass budget, adaptive clone); Ctrl+Z/Y; "one commit = one undo step" invariant. Document-level configs (watermark/bates/attachments) are deliberately NOT in page history (documented class distinction). |
| One central Save/Export — ops applied in order, one consolidated PDF | **SATISFIED** | `savePdfNow` (Ctrl+S / Save PDF) is the single consolidated save; it threads every pending config (prefs, flatten, image replacements, attachments, openOnLaunch — Task 56). |
| Failed op retains last valid document | **SATISFIED** | Store mutations commit only on success paths; export failures toast without corrupting state (`exportActions.ts` catch); the text-edit burn and Edit-Text excision are fail-open by documented design; OCR/conversion failures keep the document (background task + toast). |
| Operation log | **SATISFIED** (visibility gap, §2 G2) | `engine/audit.ts` ring (250 entries) records every mutating op (`attachment-add`, `crop`, `redact`, `export`, …); surfaced in Settings → Bug & Crash Capture. |
| Only successfully committed ops in the final export | **SATISFIED** | The export reads store state, which only ever contains committed ops; in-progress drafts (crop preview, text-edit drafts) are excluded by the flush-then-snapshot order (Task 43). |

**Task 56 slotting**: attachments were built exactly as ONE more tool in this session — records in state, ops through the store, bytes in the session registry, single write at the central save. No per-tool output file was introduced.

## 2. Gaps (ranked, with honest architecture constraints)

- **G1 — Protect / Compress-raster / Unlock bypass the unified save** (medium impact, hard constraint): these three produce a SEPARATE downloaded file and (for merge/unlock) a `replaceDocument` state swap. Acrobat-parity "apply protection to THIS session" is impossible client-side: pdf-lib cannot edit AES-encrypted documents in memory (that is why `@cantoo/pdf-lib` exists and why `assertNotEncrypted` guards every mutation path). **Recommendation**: keep the honest model, but reframe in UI copy — "Protect creates an encrypted COPY (session stays editable)" — and thread `openAttachmentsOnLaunch`/attachments into the @cantoo save path so protected copies do not silently lose attachment data (small, follow-up).
  - **✅ CLOSED 2026-11-23 (Task 57, v3.10.0)**: Protect and lossless-Compress pre-bakes now carry `attachments`/`attachmentsOpenOnLaunch`; the modal copy states the encrypted copy includes the current attachments. Harnessing exposed and fixed a far larger latent defect: the fork wrote ALL strings plaintext while declaring /StrF — `encryptDocumentStrings` (protect.ts) now encrypts them per ISO 32000-2 (proof: `verify_task57_closeout.ts` 30/30 incl. plaintext-leak guard; `e2e_task57_workflow_closeout.sh` W7/W8 real-modal → pypdf). Unlock stays rasterized-by-design (honest labeling).
- **G2 — No user-facing operation history UI** (low impact): the audit ring exists but is framed as diagnostics. The spec's "automatic undo/redo/operation history" is satisfied at the engine level; a user-visible "Recent operations" list (read-only, from the audit ring) would close the visibility gap. **Recommendation**: optional Settings tab rendering `getLogs()` filtered to mutating actions.
  - **✅ CLOSED 2026-11-23 (Task 57, v3.10.0)**: Settings → Recent Operations tab — newest-first rows (cap 100), 'Only document changes' filter (default ON, 12-entry output-only denylist), live updates via the shared `subscribeAudit` tick (`e2e_task57_workflow_closeout.sh` W1–W3).
- **G3 — Undo chain does not span merge/replaceDocument** (low impact): `replaceDocument` resets history (`canUndo:false`), so a merge cannot be undone as a whole. Acrobat behaves the same for structural replaces. **Recommendation**: document as intended; do not fake cross-document undo (snapshot payload would double).
- **G4 — Central save filename/destination is fixed** (low impact, browser-constrained): output is always `<base>-edited.pdf` via auto-download; browsers do not allow a programmatic save-with-picker. **Recommendation**: Settings → Save & Export already holds output prefs; add an optional filename-pattern pref (e.g. `{name}-{date}`) — no file-picker possible offline.
  - **✅ CLOSED 2026-11-23 (Task 57, v3.10.0)**: `EditorPrefs.filenamePattern` ({name}/{date}/{time}), default `{name}-edited` preserves the historical name; trust-boundary validation + format-time sanitization; live preview + Reset in Settings → Save & Export (`e2e_task57_workflow_closeout.sh` W4–W6 proves the real download name changes and restores).
- **G5 — "Validation" before export is partial** (low impact): today: encryption guard, SEC-1 action defusing, crop floors, canvas clamps, attachment ceilings, opt-in PDF/A preflight. There is no single pre-save "document health" gate. **Recommendation**: surface the existing PDF/A preflight as an optional pre-save check rather than building a new validator (ADR-0001: no new deps).

## 3. Conclusion

The shipped architecture realizes the unified principle end-to-end: one session, ops on cumulative state, one central save, failure isolation, and an operation log — Task 56 slotted in without a single structural change (proof: the whole feature is additive — one engine module pair, one action group, one drawer component). The remaining gaps are honest constraint edges (G1 encryption, G4 browser save semantics) or optional UX polish (G2/G5), not architecture violations.

Sequence note: G1's attachment-passthrough and G4's filename pref are the only actionable engineering items; everything else is documentation/UI copy.

**2026-11-23**: both actionable items are delivered (Task 57, v3.10.0) together with the G2 panel; the harness additionally uncovered and fixed the @cantoo plaintext-string defect that made every prior protected export non-conformant (strings decrypted empty by Acrobat/qpdf/pypdf). Old `-protected.pdf` files should be re-exported once.
