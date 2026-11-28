# Parked 2026-11-19 — superseded draft cluster (NOT part of the build)

Files moved out of `src/`, `scripts/`, `public/` on 2026-11-23 to restore
`tsc --noEmit` = 0 errors before the Task 56 (v3.9.0) commit. All of them are
unreferenced by any tracked/importable module (verified by grep sweep) and all
predate the Task 56 implementation (mtimes 2026-11-04 .. 2026-11-12).

## attachments-panel-draft/ — earlier attachments design ("Task 58" era)
- `AttachmentsPanel.tsx`, `attachmentsCore.ts`, `attachmentStore.ts`,
  `modals/SigWarnModal.tsx` — panel-in-Protect-rail design (AttachmentDraft
  with `mime`, `attachmentsPanelOpen`, `extractAttachmentBytes`, …).
  SUPERSEDED by the shipped drawer implementation:
  - live engine: `src/engine/attachments.ts`
  - live state:  `src/state/actions/attachmentActions.ts`
  - live UI:     `src/components/pdfedit/AttachmentsDrawer.tsx`
                 (+ ActivityRail paperclip, DocumentModals SigWarningModal)
  - live tests:  `scripts/verify_attachments.ts` (49/49),
                 `scripts/e2e_task56_attachments.sh` (37/37)
- `e2e_task58_attachments.sh` — e2e for the parked panel (244 checks, never green here).
- `make_fixtures_task56.ts` — /tmp fixture generator for the parked harness.
- `test_attachments_harness.ts` — earlier harness draft (superseded by verify_attachments.ts).

## ocr-extras/ — OCR sessions that never landed (context lost to recycles)
- `ocrConsentGate.ts` — consent gate with no wiring (convertRoute/fileAccept
  carry zero diffs for it). Companion e2e parked at the top level.
- `ocrPreprocessWorker.ts` + `gen_preprocess_worker.ts` +
  `preprocess-worker.js` — worker draft importing members `makeRotateRgba` /
  `preprocessRgbaCore` that do not exist in the shipped `ocrEngine.ts`
  (tsc blockers). No runtime reference to `/ocr/preprocess-worker.js` exists
  in any tracked module.

## ads-rail/ — AdsRail component draft (Task 54 era)
- `AdsRail.tsx` — unreferenced; the shipped ads surface is `AdsBanner.tsx`.
  app.css keeps its (harmless) class styles; layout contract honored by the
  attachments drawer (zero displacement).

## e2e scripts parked at this level
- `e2e_task54_ads_rails.sh`, `e2e_task57_ocr_consent_loop.sh` — test features
  that are not in this tree (see above); would fail if run here.

Nothing in this directory is compiled, linted (tsconfig excludes
`references/`), or shipped in the zips after the 2026-11-23 rebuild.

## 2026-11-23 addition (Task 58)

- `e2e_task53_ocr_no_autodl.sh` moved here from `scripts/`: a lost-session gate
  for the consent-bridge UI (advocr-run/advocr-download/scannedocr testids) that
  never shipped in this tree — it would fail against current code and was never
  wired into verify.sh or the regression battery. Kept as the design spec for
  the "OCR results never auto-download" rule; the LIVE enforcement of that rule
  is the engine-side design documented in ADR-0010 §Decision 2.
- The `ocr-extras/` drafts (preprocess worker) are SUPERSEDED by the landed
  implementation: `src/engine/imageOpsCore.ts` + generated
  `public/workers/imageops.worker.js` (ADR-0010) — kept for provenance only.
