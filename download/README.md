# download/ — deliverables

| Item | Size | What |
|---|---|---|
| `pdf-editor-source.zip` | ~14 MB | **Start here.** Runnable project: source, docs, scripts, fixtures, fonts, pdf.js assets, OCR lang data. Excludes only the 43 MB `public/ocr/core` wasm binaries — restore with `bash scripts/restore-ocr-assets.sh` after `bun install` (copies them from `node_modules/tesseract.js-core`, offline). |
| `pdf-editor-workspace.zip` | ~35 MB | Full workspace snapshot incl. prebuilt OCR wasm cores — only needed if you want the app to run OCR without running the restore script. |
| `PdfEditor-Security-Audit-Report.pdf` (+ cover HTML) | — | v3 security audit report |
| `DEPLOYMENT.md` | — | Cloudflare Pages deployment runbook + SEO content-pages checklist |
| `screenshots/` | — | Feature screenshots (E2E evidence): fonts, OCR, crop margins, themes, locate mode, true redaction, etc. |

> Note: screenshots referenced by `worklog.md` live in `download/screenshots/` only —
> the root-level duplicate copies were consolidated there (2026-10-29 workspace pass).

## After extracting `pdf-editor-source.zip`

```bash
bun install                       # or npm install
bash scripts/restore-ocr-assets.sh  # rebuild public/ocr/core from node_modules
bun run dev                       # http://localhost:3000
```

OCR works fully offline once `public/ocr/core/` is restored (`eng.traineddata.gz` ships inside the zip).
Other OCR languages (28 more in the Advanced-OCR dropdown) are downloaded ONCE from the jsDelivr CDN
only when the user explicitly picks them, then cached in the browser's IndexedDB and work offline forever.
