---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---
# ADR-0010 — Workerization pattern (generated imageops worker) + OCR engine warm-up

**Status**: Accepted (2026-11-23, Task 58, v3.11.0)
**Supersedes**: the aspirational `docs/adr/ADR-006-ocr-worker.md` worker plan (its `ocr.worker.ts` promise is now realized via this ADR's generated-worker pattern)
**Constraints honored**: ADR-0001 (no new deps, no build-config changes), ADR-0002 (dual pdf-lib forks untouched), ADR-0003 (self-hosted OCR, "nothing implicit"), ADR-0004 (nonce CSP, do-not-rename proxy)

## Context

The owner directive for Task 58: optimize latency, workerize heavy work, auto-fetch OCR when required. Discovery (Task 58 subagent audit) found:

- Only two workers existed: pdf.js (`public/pdfjs/pdf.worker.min.mjs`, spawned by URL string) and Tesseract (`public/ocr/worker.min.js`, spawned by tesseract.js via `workerPath`). Zero app-code workers.
- The heaviest main-thread stalls: the OCR pixel-enhance pipeline (grayscale → percentile stretch → skew sweep → Otsu → denoise, up to 16 MP per page, synchronous), the Compress/Unlock rasterize pixel math (gray/Otsu/1-bit packing per page), and — measured later in this task — none of these block the export path itself.
- Turbopack emits `new Worker(new URL('./x.ts', import.meta.url))` as a raw `.ts` asset the browser cannot execute (verified Task 56 — the parked draft died on this). A bundled TS worker is NOT viable under ADR-0001 (no build-config changes allowed to fix it).

## Decision 1 — generated plain-JS worker under `public/workers/`

The app's established worker pattern (public-asset URL string) is the only ADR-0001-safe shape. Therefore:

- **Source of truth**: `src/engine/imageOpsWorker.ts` (typed, tsc-checked, imports the pure core).
- **Artifact**: `public/workers/imageops.worker.js`, produced by `bun scripts/gen_imageops_worker.ts` (`bun build --target browser --format iife --minify`), committed, and **drift-checked in `verify.sh`** (`--check` mode fails the gate on staleness).
- **Placement**: `public/workers/` — deliberately OUTSIDE the integrity-manifest dirs (`public/{pdfjs,ocr,fonts}`), so `check_vendored_assets.ts` is unaffected; the drift gate covers the artifact instead.
- **Spawn**: `new Worker('/workers/imageops.worker.js')` from `src/engine/imageOpsClient.ts` — same-origin, covered by the existing CSP `worker-src 'self'`; the proxy matcher (`src/proxy.ts`) now excludes `workers/` like `pdfjs/` and `ocr/` so asset responses carry no document CSP.
- **ONE algorithm source**: all pixel math lives in `src/engine/imageOpsCore.ts` (pure, DOM-free). Both the main thread (`ocrEngine.ts`, `pdfExporter.ts`) and the worker import it. The generated artifact is byte-proven faithful: `scripts/test_imageops_worker.ts` (15 checks) asserts worker outputs are BYTE-IDENTICAL to the synchronous core.

Worker protocol: `{type: 'preprocess'|'gray'|'bwpack', id, buf, width, height, opts?}` → result or `{id, error}` — input buffer transferred in, result buffer transferred back (zero-copy). Any worker failure (spawn/404/script/timeout) permanently latches the client off for the session and callers fall back to the IDENTICAL synchronous pipeline: a broken worker costs latency, never correctness.

What moved off the main thread (Task 58): the OCR enhance pipeline (`preprocessImageForOcrAsync` — used by `performPageOcr` and the text-extract OCR), and the rasterize gray/1-bit packing (`rgbaToGrayOffThread`/`grayToBitPackOffThread` in `pdfExporter.ts`). Deferred deliberately (recorded in tech-debt): workerizing `exportModifiedPdf` end-to-end (the largest single stall) — it needs the pdf-lib fork, the pdf.js burn pass and audit threading redesigned together and gets its own task.

## Decision 2 — OCR engine warm-up ("auto-fetch OCR if required") with a strict consent boundary

`src/engine/ocrPrefetch.ts` + a hook in the `PdfEditorApp.tsx` scan-detection effect:

- When `isDocumentScanned` resolves true, `scheduleOcrPrefetch(['eng', persistedLang?])` boots the engine ON IDLE (`requestIdleCallback`, 8 s cap), so the first OCR click skips ~10 MB of fetches + worker boot + WASM compile.
- **Bundled `eng` may warm freely** (ADR-0003: fully offline, zero third-party). A non-bundled persisted language joins ONLY when `getOcrLangStatus` reports `'ready'` — a pure IndexedDB read. A never-downloaded language is NEVER fetched implicitly (the `ocrLangs.ts` "nothing implicit" policy; `e2e_ocr_langs.sh` A7/E pin it).
- Guards: offline (`navigator.onLine === false`) and Save-Data skip; once per language per session; failures are silent (audit row only) — the first explicit OCR run retries cleanly via the existing boot watchdog.
- The warmed worker is the SAME per-language singleton the OCR paths reuse (`getOcrWorker` cache) — no duplicate workers, first run costs zero boot.
- Not covered by the "no auto-download" gates: those (task53-era) govern RESULT-file downloads (anchor clicks); warm-up never runs recognition, never opens a modal, never downloads. `ocr-prefetch` audit rows are output-only and sit in the Recent Operations denylist.

## Consequences

- New invariant: the worker artifact must be regenerated after any `imageOpsWorker.ts`/`imageOpsCore.ts` change (`bun scripts/gen_imageops_worker.ts`); verify.sh fails on drift.
- New invariant: buffers handed to the imageops worker must be OWNED copies — never views over `state.fileBytes` or canvas-read buffers reused on a fallback path.
- The parked `references/parked-2026-11-19/ocr-extras/` drafts are superseded by this ADR (their intended design is now landed properly, with the algorithm kept in ONE source instead of a drifted compiled copy).
- Large-doc behavior measured (see tech-debt #15): 150-page synthetic — open→first paint 219 ms, jump-to-page 173 ms, crop 1 ms, undo 1 ms, full export 190-244 ms (dev server, text-only fixture; image-heavy docs remain unbenchmarked).

## Do not change unless

Never hand-edit either generated artifact, never re-fan page/thumb renders per-card, never prefetch a not-downloaded OCR language — unless the constraints that forced this pattern are re-evaluated: (1) Turbopack still emits `new Worker(new URL('./x.ts'))` as a raw `.ts` asset, AND (2) ADR-0001's no-build-config-change rule is explicitly revised. Any alternative (bundled TS workers, build-plugin compilation) must regenerate BOTH artifacts, keep the `verify.sh` drift gates, preserve the `test_imageops_worker.ts` byte-parity proof, and keep the permanent sync-fallback latch semantics.
