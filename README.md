# PdfEditor v3.22.4

**Offline-first, 100% client-side PDF editor** — Sejda/Acrobat-grade editing that runs entirely in your browser. No uploads, no server processing, no telemetry: your documents never leave the tab.

```
bun run dev        # → http://localhost:3000  (or: npm run dev)
```

## What it does

| Section (toolbar) | Highlights |
|---|---|
| **Edit** | Text boxes, **in-place Edit Text on existing documents** (pdf.js text-geometry detection), shapes (rectangle/ellipse/line/arrow), whiteout, images, digital signatures (draw/type/upload), interactive links, form fields (text/checkbox/dropdown) |
| **Annotate** | Highlighter, underline, strikethrough, freehand pen with progressive live ink |
| **Fonts** | 7 named fonts with true PDF embedding — Calibri, Arial, Helvetica, Verdana · Times New Roman, Georgia — plus Inter/Serif/Mono/Cursive |
| **Organize** | Rotate/insert/delete/reorder, merge, extract, split, compress, interactive crop, **Crop margins** (All/Odd/Even), thumbnail sidebar |
| **Protect** | Password encrypt (AES) / decrypt, watermark, Bates numbering, header/footer, redact, flatten forms, **Advanced OCR** |
| **Advanced OCR** | Real offline Tesseract.js LSTM pipeline → **searchable PDF** (invisible text layer, rotation-aware, confidence-filtered) → reopen and edit |
| **Convert** | PDF→DOCX, PDF→EPUB, DOCX→PDF, PDF/A preflight, TXT/Markdown/RTF extraction, page images, image→PDF — all in-browser |
| **View** | Single/continuous modes, zoom, 5 themes (light/sepia/nordic/dark/OLED), transactional undo/redo, audit log |

## Architecture (60-second tour)

```
src/
  state/          store.ts (single store + modal/undo state), types.ts (data model)
  engine/         pdfRenderer (pdf.js), pdfExporter (pdf-lib + fontkit subset embedding),
                  textEdit, geometry, historyManager, protect, audit,
                  imageOpsCore (pure pixel math) + imageOpsWorker (generated worker) + imageOpsClient,
                  ocrEngine (preprocess) · ocrRecognize (Tesseract) · ocrLayer (searchable PDF) · ocrPrefetch (warm-up),
                  office/ (pdfToDocx · pdfToEpub · docxToPdf · preflight · winAnsi · render)
  components/pdfedit/  PdfEditorApp, Viewport, PageCanvas, ThumbnailSidebar,
                  Toolbars, PropertiesPanel, modals, debugHook, exportActions
public/fonts/     18 metric-clone TTFs (Carlito/Liberation/Tinos/DejaVu)
public/ocr/       self-hosted Tesseract worker + eng.traineddata (offline OCR)
public/workers/   generated imageops + export workers (drift-checked — ADR-0010)
docs/             full documentation — start at docs/README.md
scripts/          E2E suites (agent-browser)
```

- **Render**: pdf.js rasterizes pages; annotations live in a DOM/SVG overlay (display space, 72 dpi).
- **Export**: pdf-lib rewrites bytes — annotations burned into content streams, fonts subset-embedded, crops as `/CropBox`, one commit = one undo step.
- **OCR**: render → preprocess (grayscale → contrast stretch → Otsu → denoise → de-skew, off-thread via the imageops worker) → recognize → burn invisible text layer. Opening a scanned document warms the engine on idle so the first OCR click is instant (bundled languages only — never an implicit download).

## Documentation

Full docs live in [`docs/`](docs/README.md):

- [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) — feature-by-feature status vs. PRD **with E2E evidence for every claim** (and an honest known-limits list)
- [`docs/ENGINES.md`](docs/ENGINES.md) — OCR + office conversion engine internals and APIs
- [`docs/CHANGELOG.md`](docs/CHANGELOG.md) — what landed, newest first
- `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/adr/` — original specification package (historical)

## Testing

```bash
bash scripts/e2e_task13_ocr_engines.sh   # nav, fonts, OCR, converters (17 checks)
bash scripts/e2e_task12_scanned.sh       # scanned notice + locate mode (20 checks)
bash scripts/e2e_task58_perf_workerization.sh  # worker ops, OCR auto-fetch, 150-page probes (21 checks)
npx tsc --noEmit && npm run lint         # type + lint gates
```

E2E drives the real UI via agent-browser and inspects state through `window.__pdfedit.store` / `window.__pdfedit.debug*` hooks.

## Vendored binary assets (fresh checkout → working tree)

This repository intentionally does NOT carry the ~59 MB of vendored binaries under `public/pdfjs`, `public/ocr` and `public/fonts` in git — they are all lockfile- or URL-pinned and byte-verified against the committed sha256 manifest (`docs/asset-integrity.json`, enforced by `verify.sh`). After `bun install` / `npm install`:

```bash
bash scripts/restore-vendored-assets.sh   # rebuilds public/ byte-exact, verifies 219/219 hashes
```

Sources: pdf.js runtime + cmaps + standard fonts and the Tesseract wasm cores/worker come from node_modules (no network); `eng.traineddata.gz` from the same jsDelivr package the app itself pins; Carlito/Tinos from pinned google/fonts raw URLs (byte-identical upstreams); Liberation/DejaVu restore from system font packages (`fonts-liberation`, `fonts-dejavu-core`). A wrong or drifted download fails the run — nothing unverified can ship.

## Privacy

Every byte stays in the tab: rendering, editing, OCR (self-hosted worker + traineddata), and conversions are local. "Opt-in cloud" is **off** by design — see `docs/adr/ADR-008-opt-in-cloud.md`.
