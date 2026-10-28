# Security Audit — Dynamic Execution, Risky Patterns & Injection Vectors

**Date:** 2026-10-28 · **Scope:** full project audit (Task 29, batch workstream) · **Method:** two independent read-only audit passes (AUD-A: dynamic code execution & risky execution patterns; AUD-B: injection & sanitization), followed by engineering review and remediation of the actionable findings. Every file under `src/` was swept by pattern; engine/state/parsing hot spots were read in full.

**Overall posture: LOW risk.** Zero dynamic code execution primitives, zero HTML injection sinks, a strict nonce-based CSP, allowlisted URL handling at every sink, and pdf-lib-mediated text drawing with no manual content-stream string building. One architectural gap (source-PDF annotation actions surviving export) was found and **fixed** in this pass; the remainder are hardening items, fixed or documented below.

---

## Dispositions at a glance

| ID | Severity | Finding | Disposition |
|----|----------|---------|-------------|
| SEC-B1 | **High** | Source-PDF annotation `/A` actions (`/JavaScript`, `/Launch`, any-scheme `/URI`), `/AA` triggers and media/file-attachment annots survive lossless export / merge / extract verbatim via `copyPages` | **FIXED** — new `src/engine/exportSanitize.ts`; every copied page sanitized in `exportModifiedPdf`, `mergePdfBytes`, `extractPagesBytes` (before flatten/annotation drawing); logged via `sanitize-actions` audit entries |
| SEC-B2 | Medium | Quadratic backward rescan of the operand buffer per token in the redaction executor; unbounded growth inside an open `[` array (hostile content stream → main-thread hang / OOM) | **FIXED** — O(1) `arrayDepth` tracking + hard 60 000-token cap inside open arrays that fails closed (redaction aborts, nothing is silently skipped) |
| SEC-A1 | Low | `ocrLangCdnUrl()` interpolated the persisted `ocrLanguage` into the jsDelivr URL without runtime allowlist (tampered IndexedDB state could redirect the one opt-in egress to attacker-chosen npm paths) | **FIXED** — code is allowlisted against `OCR_LANGS` before interpolation; unknown codes degrade to bundled `eng` |
| SEC-B3b | Low | `stripInlineMd` (convert.ts) backreference + lazy quantifiers are superlinear on pathological single lines (e.g. MBs of `*`) | **FIXED** — lines > 8 192 chars skip the pass (real markdown lines are far below the bound) |
| SEC-A5 / SEC-B5 | Low | Restored-session annotations normalized but not enum/URL-validated (unknown `fontFamily` threw at export font lookup; tampered `link.url` relied on sink-side checks only) | **FIXED** — `normalizeAnnotations` now coerces `fontFamily` against the font registry (junk → `inter`), `draw.style` against the ink-style union (junk → `solid`), and re-validates `link.url` through `isSafeLinkUrl` at the trust boundary |
| SEC-B6 | Info | EPUB chapter template interpolated `bookLanguage` into `xml:lang` unescaped (currently only ever the default `'en'`; latent for future UI) | **FIXED** — `escapeXml(bookLanguage)` |
| SEC-A8 | Info | pdf.js bootstrapped without `isEvalSupported: false` — relied on CSP to disable its `new Function` fast path | **N/A upstream** — pdfjs-dist 6 contains **zero** `new Function` call sites (eval path removed upstream; the option no longer exists). Noted in `pdfRenderer.ts` so nobody re-adds the assumption |
| SEC-B4 | Low | No uncompressed-size ceilings for PDFs / Office containers (decompression bomb → tab OOM, self-DoS only) | **RESOLVED (Task 30)** — `src/engine/limits.ts`: 512 MB ceiling; zip central-directory declared sizes checked BEFORE allocation (`assertZipTotal` + per-entry `assertDeclaredSize` in convert/docxToPdf); streaming `inflateWithCeiling()` (native DecompressionStream, mid-inflate abort) for redaction's async content streams; post-decode `assertActualSize` at sync decode sites (redact CMap/form-XObjects, imageReplace); user-facing `DecompressionLimitError`. Evidence: `scripts/test_decompression_limits.ts` 37/37 (lying-central-dir zip, 600 MB flate bomb, end-to-end redact refusal) — verify 5/16; tech-debt #18 closed |
| SEC-B3a | Low | CMap range regex (`redact.ts`) reviewed — `/g` exec semantics make total scan cost amortized-linear over the 262 144-char-capped input; no exponential nesting | **ACCEPTED** — no change; revisit only if the cap is lifted |
| SEC-B7a | Info | `document.body.classList.add('theme-' + theme)` from unvalidated localStorage (inert CSS-class injection at worst) | **ACCEPTED** — whitespace tokens throw safely; validated prefs elsewhere |
| SEC-A3 | Info | `window.__pdfedit` diagnostics hook exposes the store — verified dev-gated (`NODE_ENV !== 'production'`) | **ACCEPTED** — add a lint guard against ungated installs (tech-debt #19) |
| SEC-A4 | Info | Vendored tesseract worker contains `new Function`/`importScripts` (upstream bundle, same-origin, dedicated worker scope); no integrity hash on vendored assets | **ACCEPTED** — pin stays; SRI/lockfile-verified copy step tracked in tech-debt #19 |
| SEC-A2 | Info | Single third-party egress = opt-in OCR traineddata from `cdn.jsdelivr.net`, CSP-pinned; dev-only `ws:`/`wss:` correctly gated | **ACCEPTED** — documented ADR-0003/ADR-008 exception |
| SEC-A6 | Info | Headers: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, nonce CSP with `strict-dynamic` + `wasm-unsafe-eval`, dev-only `unsafe-eval`; no HSTS | **ACCEPTED** — HSTS noted (Caddy-level, environment-specific; low value for a local-first tool) |
| SEC-A7 | Info | E2E scripts `eval` into the local test browser via the dev-only hook | **ACCEPTED** — test tooling only; keep out of production images |
| SEC-B6b | Info | `pdfExporter.ts` stale comment claimed "mutate in place — preserves everything untouched" (false; contributed to the SEC-B1 blind spot) | **FIXED** — comment corrected |

---

## The High finding in detail (SEC-B1) and its fix

`PDFDocument.load` + `copyPages` deep-copies every object reachable from each page dictionary. That includes the source document's annotation `/A` action dicts — of **any** type — plus annotation/page `/AA` triggers and media-carrying annotation subtypes. The URI allowlist (`isSafeLinkUrl`, applied to editor-created annotations only) never saw source annotations.

**Exploit scenario (before fix):** a crafted PDF carries a page-1 link annot with `/A << /S /JavaScript /JS (app.launchURL("https://phish.example")) >>` (or `/Launch`, or a `javascript:` /URI). A victim opens it, edits anything, saves — the exported "edited" PDF retains the live action. `mergePdfBytes` propagates an appended file's actions identically. Catalog-level trees (`/OpenAction`, `/Names` JS tree, `/AcroForm` + `/XFA`, `/EmbeddedFiles`) were already dropped by the fresh-target rebuild — the exposure was page-annotation-reachable content.

**Fix (`src/engine/exportSanitize.ts` — `sanitizePageActiveContent(doc, pageNode)`):**
- page-level `/AA` → deleted
- annot `/AA` → deleted
- `/A` kept **only** when it is a `/URI` action whose URI passes the existing `isSafeLinkUrl` allowlist (http(s)/mailto), and its `/Next` chain is stripped so a safe URI cannot trampoline into a `/JavaScript` action
- every other `/A` (`/JavaScript`, `/Launch`, `/GoToR`, `/SubmitForm`, unsafe `/URI`) → deleted
- `/FileAttachment` `/Movie` `/RichMedia` `/Screen` `/Sound` annots → removed from `/Annots`
- fail-closed by construction: malformed entries/actions are stripped, never preserved; internal `/Dest` links (no action) are kept

Applied in `exportModifiedPdf` (per copied page, before flatten + editor drawing), `mergePdfBytes`, and `extractPagesBytes`; each site logs `sanitize-actions … defused:N` to the audit log when it strips anything.

---

## Verified-clean areas (coverage evidence)

**Dynamic execution (AUD-A):** no `eval`/`new Function`/string-timers anywhere in `src`; no `dangerouslySetInnerHTML`/`innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`/`srcdoc`; no `new Worker`/`SharedWorker` constructions (pdf.js + tesseract workers are static same-origin paths); no direct `WebAssembly` compilation of user bytes (wasm confined to vendored decoders under CSP `wasm-unsafe-eval`); all ~40 dynamic `import()` specifiers are string literals; zero `postMessage` listeners; persist path uses idb-keyval structured clone (no JSON) + spread merges — no prototype-pollution sinks (`Object.assign` sites all operate on internally-constructed fixed-key objects); zero node/child_process imports in client bundles; the sole API route is a static GET.

**Injection (AUD-B):** both `window.open` sinks route through `sanitizeLinkUrl` + `noopener`; export re-checks `isSafeLinkUrl` for editor links; **`isSafeLinkUrl` verdict: PASS** — anchored `^(https?://|mailto:)` allowlist on a trimmed string defeats mixed-case schemes, control-char padding, percent/entity encodings, `java\0script:`, `data:`/`vbscript:`, and protocol-relative forms; all user text reaches pdf-lib `drawText`/`setText` (internal escaping) after `sanitizeForStandardFont`/`sanitizeForWinAnsi` — the only hand-built operator strings use numeric formatters and generated names; redact.ts `escapeLiteralString` octal-escapes properly; all Office XML via browser `DOMParser` (no external entity resolution, billion-laughs capped by the browser); JSZip entries read by exact path (zip-slip N/A); no SVG `<text>`/`foreignObject` rendering of user data; no CSS string interpolation (React style objects only); text/OCR content never becomes HTML.

---

## Follow-ups

Tracked in `docs/tech-debt.md`: #19 vendored-asset SRI + lint guard for the debug hook (SEC-A3/A4) is the remaining audit follow-up (#18 decompression ceilings / SEC-B4 closed in Task 30), plus the standing note that `pdf-lib` and `@cantoo/pdf-lib` are both dependencies (consolidate for bundle size). Re-run this audit after any new parser, network touchpoint, or content-stream rewrite.
