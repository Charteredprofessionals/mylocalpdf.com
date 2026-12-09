---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---

# API Contracts — PdfEditor

**There is no backend API.** `[FACT]` The app is 100% client-side (ADR-0001); the former `/api` template route was deleted 2026-10-27 (open-questions #3); grep shows zero `fetch`/`XMLHttpRequest`/`FormData`/`WebSocket`/`sendBeacon` calls that send document data (2026-12-05). This doc lists the contracts that actually exist and that something depends on.

## 1. HTTP surface (static)

`[FACT]` Auth: none. No sessions, cookies, or server state. All routes GET-only static content.

| Route | Behavior | Consumers |
|---|---|---|
| `/` | App shell (`src/app/page.tsx:1-5` → `PdfEditorApp`) | users; all E2E suites |
| `/about`, `/help`, `/privacy` | SeoShell content pages | users; AdSense review; `sitemap.ts:14-20` |
| `/sitemap.xml`, `/robots.txt` | generated (`dynamic = 'force-static'`, `sitemap.ts:12`) | crawlers |
| `/_next/static/*` | immutable cache (`gen_cloudflare_headers.mjs:174-175`) | app runtime |
| `/pdfjs/*`, `/ocr/*`, `/fonts/*` | vendored runtime assets (sha256 manifest `docs/asset-integrity.json`) | pdf.js, Tesseract, font embedding |
| `/workers/*.worker.js` | generated worker artifacts | `exportOpsClient.ts:24`, `imageOpsClient.ts` |
| `/favicon.ico`, `/icon.png` | app icons via the App Router metadata-file convention (`src/app/`) — auto-injected `<link rel="icon">` tags (v3.22.1) | browsers |
| `out/_headers` | CSP + security headers per route | Cloudflare Pages edge; also parsed (with mtime re-read) by `scripts/serve_static.mjs` for the local production-serve path |

Error format: n/a server-side. `[FACT]` Engine errors carry codes from `ERROR_CODES` (`src/engine/errors.ts:4-17`): `PDF_LOAD_FAILED … STORAGE_FAILED, MERGE_FAILED, SPLIT_FAILED, INVALID_RANGE, UNKNOWN` + `DECOMPRESSION_LIMIT_EXCEEDED` (`limits.ts:31-40`) + `ExportWorkerTimeoutError` (`exportOpsClient.ts:72-79`).

## 2. Internal contract 1 — export worker op/frame protocol

`[FACT]` Client `exportOpsClient.ts` ↔ `public/workers/export.worker.js` (compiled from `src/engine/exportWorker.ts`).

| Op (`ExportOpName`, `exportOpsClient.ts:49-59`) | Timeout | Implemented by |
|---|---|---|
| `export` | 180000 ms (`exportOps.ts:166`) | `pdfExporter.exportModifiedPdfCore` |
| `merge` | 120000 (`:203`) | `pdfExporter.mergePdfBytes` |
| `extract` | 120000 (`:226`) | `pdfExporter.extractPagesBytes` |
| `images` | 120000 (`:243`) | `pdfExporter.imagesToPdfBytes` |
| `blank` | 30000 (`:256`) | `createBlankPdf` |
| `lines` | 120000 (`:280`) | `textLayout.linesToPdfBytesCore` |
| `docxpdf` | 180000 (`:298`) | `office/docxToPdf` |
| `docxpack` | 120000 (`:312`) | `office/pdfToDocx` |
| `epubpack` | 120000 (`:329`) | `office/pdfToEpub` |

`[FACT]` Request/response: frames matched by `id`; success frame carries `bytes` + side-channels `audit`, `attachmentApply`, `redactStats`, `stats`, and `pendingBurn` for the Edit-Text two-phase finish (`exportWorker.ts:27-60,183-192`; `exportOps.ts:34-52`). Error frame carries its own audit rows (E-02, `exportWorker.ts:105-127`). Buffers are transferred, not cloned ("a structured clone would DOUBLE the peak heap", `exportOps.ts:159-165`). `[FACT]` Failure semantics: any fatal error or timeout latches the worker permanently disabled for the session — "every current and future caller takes the synchronous fallback" (`exportOpsClient.ts:13-20,148-161`); fallback is the IDENTICAL sync pipeline ("a broken worker costs latency, never correctness", `exportOps.ts:4-8`).

## 3. Internal contract 2 — `window.__pdfedit` debug hook

`[FACT]` Installed by `src/components/pdfedit/debugHook.ts`, **dev-only** (`debugHook.ts:19` NODE_ENV gate). **Consumers: all `scripts/e2e_*.sh` suites via agent-browser.** The 18-member contract is statically asserted by `scripts/verify.sh:14-36` — removing/renaming a member fails the gate.

| Member | Purpose |
|---|---|
| `store` (+ `setTool`, `select`) | drive state in suites |
| `audit` / `exportLogsJson` | verify `logAction` rows |
| `debugExport` / `debugExportFull` | export; Full returns valid base64 |
| `debugVerifyExport` | pdf.js round-trip of exported bytes |
| `debugPageText` / `debugTextLines` / `debugTextBlocks` | text/line/paragraph probes |
| `debugAdvancedOcr` | full searchable-OCR run |
| `debugConvertDocx` / `debugConvertEpub` / `debugDocxToPdf` | office converters |
| `debugPreflight` | PDF/A report → `window.__pdfeditPreflight` |
| `debugRedactVerify` | redaction stats replay |

## 4. Internal contract 3 — browser storage schema

`[FACT]` Full inventory in `docs/data-model.md` §5. Contract-critical keys: persist name `pdfedito-session` v1 (`storeCore.ts:50-51`); legacy IDB `pdfedito`/`workingState`/`session` (`storage.ts:9-11`); OCR lang cache `pdfedit-ocr-langs` (`ocrLangs.ts:34`); localStorage `pdfedito_recent_files` (validated JSON, cap 10), `pdfedito_theme`, `pdfedito_prefs` (schema-validated `storage.ts:203-235`), `pdfedit.scanNotice.dismissed`. Breaking a key shape without running `normalizeAnnotations`/`hydrateMerge` breaks restore — see migration rules (`docs/data-model.md` §6).

## 5. Internal contract 4 — module seams

| Seam | Rule | Evidence |
|---|---|---|
| `imageReplaceShared.ts` | pdf-lib-free seam — must NOT import pdf-lib ("keep first-load small") | `imageReplaceShared.ts:1-22` |
| `textLayout.ts` | pure core used by both main thread and worker | `textLayout.ts:1-31` |
| `imageOpsCore.ts` | ONE algorithm source for main thread + worker ("Generated imageops worker must match its TS source", `verify.sh:47-48`) | `imageOpsCore.ts` |
| `exportWorker.ts` → artifact | source of truth is the TS file; artifact regenerated via `bun scripts/gen_export_worker.ts`; drift check fails verify | `gen_export_worker.ts:22-33`; `verify.sh:48-50` |
| `getExportedStateBytes` gate | every derived-format export MUST start from exported bytes; fail-closed, no raw/live fallback | `exportActions.ts:313-370` |
| `commit()` | one commit = one undo step; never mutate `annotations`/`pages` outside it | `storeCore.ts:300-315` |
| `src/engine/sign/*` | pure-TS DSC crypto seam (ADR-0011): `pkcs12/ciphers/cert/asn1/cms/rsa/incremental` are pdf-lib-free; only `pdfsign.ts` touches pdf-lib (ByteRange + widget embedding); no DOM/network — signing runs synchronously on the main thread, NOT via the export worker | `src/engine/sign/*`; consumed by `DscModal.tsx` |
