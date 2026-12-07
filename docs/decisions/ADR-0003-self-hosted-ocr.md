---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---
# ADR-0003: Self-hosted OCR assets (offline Tesseract)

**Status**: Accepted (audit R8, referenced as "audit §9.1" in code comments)
**Context**: Tesseract.js by default loads worker core + language data from CDN. CDN loading violates the no-external-origin CSP/invariant (ADR-0001) and the offline promise.
**Decision**: Worker, WASM core, and `eng` traineddata are vendored under `public/ocr/` (`worker.min.js`, `core/`, `lang/eng.traineddata.gz`, ~46 MB) and wired explicitly: `workerPath '/ocr/worker.min.js'`, `corePath '/ocr/core'`, `langPath '/ocr/lang'`, LSTM_ONLY (`src/engine/ocrRecognize.ts:49-54`). Workers are per-language singletons with explicit termination (`terminateOcrWorker`).
**Alternatives** (evidenced): CDN runtime loading — rejected (CSP + offline); WASM-free JS fallback — not evidenced as viable for v7 LSTM.
**Consequences**: `public/ocr/` must ship atomically (worker/core/lang versions must match — invariant §7); OCR works offline; adding a language = vendoring data only; asset weight dominates repo size (tech-debt #9).
**Do not change unless**: replacing the OCR engine wholesale (then re-run the C-suite in `scripts/e2e_task13_ocr_engines.sh` and re-baseline accuracy numbers).
**Evidence**: `src/engine/ocrRecognize.ts:49` comment "R8 (audit §9.1): worker core + language data are self-hosted under /ocr/"; E2E C1-C3 pass counts.
