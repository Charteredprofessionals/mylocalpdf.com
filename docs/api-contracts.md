# API Contracts — PdfEditor

**There is no backend API.** The app is 100% client-side (ADR-0001). The only HTTP surface is Next's static/asset serving. This doc lists the contracts that actually exist and that something depends on.

## HTTP surface (FACT)

| Route | Method | Behavior | Consumers |
|---|---|---|---|
| `/` | GET | App shell (`src/app/page.tsx` → `PdfEditorApp`) | users; E2E suites |
| `/api` | GET | `{ message: "Hello, world!" }` — vestigial template (`src/app/api/route.ts`); **not used by app code** (grep: no fetch to `/api` in `src/`) | nothing — scheduled for removal (tech-debt) |
| `/_next/static/*`, `/pdfjs/*`, `/ocr/*`, `/fonts/*`, `favicon.ico`, `robots.txt`, `logo.svg`, fixtures | GET | Static files; excluded from proxy matcher (`src/proxy.ts` config.matcher) | app runtime, OCR worker |

Auth: **none** (no sessions, no cookies, no server state). Error format: n/a server-side; engine errors use codes from `src/engine/errors.ts` (see troubleshooting.md).

## Internal contract 1 — `window.__pdfedit` debug hook

Installed by `src/components/pdfedit/debugHook.ts` in `PdfEditorApp.tsx`. **Consumers: all `scripts/e2e_*.sh` suites via agent-browser.** Breaking any member breaks 6 suites (invariants §9).

| Member | Signature (observed) | Used by |
|---|---|---|
| `store` | store instance; `getState()`, `setTool(t)`, `select(id)`, state fields | all suites |
| `setTool` | `(tool: ToolType) => void` | tool-driving suites |
| `audit` | `() => AuditEntry[]` (from `src/engine/audit.ts logAction`) | action-verification |
| `debugExport` / `debugExportFull` | export current doc; Full returns `{ b64 }` — **must be valid base64** (past bug: latin1 raw) | export verification |
| `debugVerifyExport` | pdf.js round-trip of exported bytes → e.g. `page1View` (/CropBox check) | `e2e_crop_margins.sh` |
| `debugPageText` | `(n) => Promise<string>` — text of page n | OCR round-trip proof |
| `debugTextLines` | `(n) => Promise<{ count, lines: [{ text, rect, fontFamily, fontSize, bold, italic }] }>` | markup snap, font-detection E2E |
| `debugTextBlocks` | `(n) => Promise<{ lineCount, count, blocks: [{ kind, lines, rect, first }] }>` — OpenAcro paragraph clustering (Task 42) | `e2e_textedit_blocks.sh` |
| `debugAdvancedOcr` | runs `buildSearchableOcrPdf` end-to-end | `e2e_task13_ocr_engines.sh` C-suite |
| `debugConvertDocx` / `debugConvertEpub` / `debugDocxToPdf` | office converters → Blob/bytes | D1/E1/G1 |
| `debugPreflight` | PDF/A report → `window.__pdfeditPreflight` | F1 |

## Internal contract 2 — browser storage

| Mechanism | Key/Name | Shape | Consumers |
|---|---|---|---|
| IndexedDB | db `pdfedito`, store `workingState` | autosave blob (session recovery) | `store.ts:274,493` |
| localStorage | `pdfedito_recent_files` | validated JSON array, cap 10 | recents UI |
| localStorage | `pdfedit.scanNotice.dismissed` | `'1'` | `ScannedNotice.tsx:20` |
| localStorage | prefs/theme keys | JSON | settings/theme |

## Internal contract 3 — export byte shapes (outputs others depend on)

| Artifact | Producer | Contract |
|---|---|---|
| Edited PDF | `pdfExporter.ts` | pdf-lib save with object streams (`useObjectStreams`) — **do not byte-grep outputs**; verify via pdf.js round-trip |
| Searchable PDF | `ocrLayer.ts buildSearchableOcrPdf` | invisible text (TextRenderingMode 3), words ≥ minConfidence 25, rotation-aware placement |
| DOCX | `office/pdfToDocx.ts` (+ `docx` npm) | valid OOXML zip (starts `PK`) |
| EPUB | `office/pdfToEpub.ts` (+ jszip) | `mimetype` FIRST entry, STORE (uncompressed); container.xml; per-page XHTML |
| Preflight report | `office/preflight.ts` | `PreflightReport` shape rendered by PreflightModal |

## Breaking-change rule

These contracts have exactly one consumer class (in-repo E2E + the app itself). If you change a member/key/shape, update `debugHook.ts`, the affected `scripts/e2e_*.sh`, and this doc in the same commit — and say so in `worklog.md`.
