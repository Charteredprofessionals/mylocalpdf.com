## ADR-006: Move OCR to a Web Worker
Context: v2.0 runs tesseract.js in the UI thread on a full-resolution canvas.toDataURL PNG (ocrEngine.ts:48-49); blocks UI and spikes memory on large/HiDPI scans (§4).
Decision: Run OCR in src/engine/ocr.worker.ts; downscale pre-render for HiDPI; add orientation auto-correction; report non-blocking progress.
Alternatives: Keep main-thread (unacceptable UX); WASM OCR lib (future optimization).
Consequences: UI stays responsive; handles large scanned docs like Acrobat.
