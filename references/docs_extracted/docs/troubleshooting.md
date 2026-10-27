# Troubleshooting Guide

| Symptom | Likely Cause | Where to Look | Fix |
| :--- | :--- | :--- | :--- |
| **`pdfjs-dist` worker load failure** | Incorrect worker path resolution in Node/Vitest or browser bundle | `src/engine/pdfRenderer.ts`, `vite.config.ts` | Ensure legacy build or proper worker URL mapping is configured. |
| **OCR worker initialization error** | Missing Tesseract core/wasm files in public directory | `public/tesseract/`, `src/engine/ocrEngine.ts` | Verify traineddata and worker files exist in `public/tesseract/` or enable `allowCdnFallback`. |
| **Undo/Redo button disabled incorrectly** | `HistoryManager` stack depth or `canUndo` condition mismatch | `src/engine/historyManager.ts`, `src/state/store.ts` | Verify `undoStack.length > 1` or expected stack depth logic. |
| **Build or typecheck failure** | TypeScript type mismatch in annotation models or store slices | `src/types/pdf.ts`, `src/state/types.ts` | Run `npm run build` to inspect strict TypeScript compilation errors. |
