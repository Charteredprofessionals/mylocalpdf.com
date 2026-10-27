# Tech Debt & Scaling Boundaries

- **Client-Side RAM Limits [FACT: `docs/reports/COMPETITIVE_GAP_ANALYSIS.md`]:**
  - Very large PDFs (hundreds of pages) loaded entirely into browser memory may approach browser heap limits. Multi-page windowed virtualization mitigates viewport rendering overhead, but raw byte buffers remain in memory.
- **Worker Script Resolution in Node/Vitest [RESOLVED]:**
  - Worker script resolution is now robustly managed via `src/engine/workerLoader.ts`, providing seamless environment detection and fake worker fallbacks in Node/Vitest.
