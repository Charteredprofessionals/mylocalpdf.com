# PdfEditor v2.0 — Competitive Gap Analysis vs Adobe Acrobat Pro

**Purpose:** Assess PdfEditor's readiness to compete directly with Adobe Acrobat Pro and identify every blocker to competitive parity, plus the unique differentiators to leverage once gaps are closed.
**Baseline:** Audit findings + direct code review of `src/App.tsx`, `src/engine/historyManager.ts`, `src/engine/ocrEngine.ts`, `src/engine/pdfExporter.ts`, `SecurityModal.tsx`, `BatesNumberModal.tsx`, `package.json`, `public/manifest.json`.
**Date:** 2026-08-18
**Foundation rating:** 8/10 (strong feature breadth, weak reliability/compliance/depth)

---

## 1. Competitive Baseline Alignment

The table below maps Acrobat Pro's core user-facing capabilities to PdfEditor's current coverage, grouped by the four buyer personas that constitute Acrobat's revenue base.

### 1.1 General Productivity (office workers, SMBs)

| Acrobat Pro capability | PdfEditor coverage | Gap severity |
|---|---|---|
| **In-line paragraph/text editing** (edit actual content, font matching) | ❌ Overlay text *annotations* only (`pdfExporter.ts` re-draws text as annotation; no mutation of underlying content stream) | **Critical** |
| Add/remove/rotate/reorder/crop/extract pages | ✅ Merge, Split, Crop, Organize workspaces | None |
| Combine multiple files into one PDF | ✅ Merge workspace | None |
| Export PDF→Word/Excel/PPT/EPUB/Image/Text | ✅ `docx`/`pptxgenjs`/`xlsx`/`epub` converters + Doc→PDF, Image→PDF | Low (fidelity lower than Acrobat) |
| Compress / optimize | ✅ Compress workspace | Low |
| Annotate (comments, markup, stamps, drawing, sticky notes, shapes) | ✅ Broad annotation set (text, shapes, drawing, stamps, symbols, stickies, links) | Low (no comment threads/replies/status) |
| Flatten / print production | ❌ No flatten, preflight, color, transparency | Medium |
| Scan & OCR to editable+searchable | ⚠️ Client OCR via Tesseract, main-thread, no orientation auto-fix (see §4) | High |

**Verdict:** PdfEditor covers ~70% of the *task surface* for general productivity, but the single most-used Acrobat action — **editing existing text** — is not truly supported. Users cannot fix a typo in body copy; they can only drop a text box on top.

### 1.2 Legal & Compliance

| Acrobat Pro capability | PdfEditor coverage | Gap severity |
|---|---|---|
| **Permanent redaction** (content removed + metadata sanitized) | ❌ Paints black rectangles over `copyPages` content; original text/graphics **remain in the file and are recoverable** (`pdfExporter.ts:128-153`) | **Disqualifying** |
| **Certified digital signatures (PAdES, timestamp, LTV, smart-card/CAC)** | ❌ Signatures are PNG images (`imgAnn.dataUrl`, `pdfExporter.ts:331-357`); no PKCS#7/CMS, no certificate, no timestamp | **Disqualifying** |
| Bates numbering (rotation-aware, continuous across docs) | ⚠️ Present but **ignores page rotation** — mixes `pageInfo.width` (un-rotated) with rotated `pageHeight` (`pdfExporter.ts:637-677`); no cross-document continuity | **High** |
| Sanitize/hidden-data removal | ❌ Metadata can be *set* but no "remove all hidden info" | **High** |
| PDF/A archival | ❌ None | Medium |
| Action Wizard / batch legal workflows | ⚠️ `BatchModal` exists, scope limited | Medium |

**Verdict:** For the legal segment — Acrobat's highest-margin persona — PdfEditor is currently **unusable for production**. Cosmetic redaction and image-only signatures create real legal liability (producing a "redacted" PDF that still contains the secret; a "signed" PDF with no cryptographic proof).

### 1.3 Enterprise (IT/Procurement)

| Acrobat Pro capability | PdfEditor coverage | Gap severity |
|---|---|---|
| **Document encryption (AES-256, user/owner passwords, permissions)** | ⚠️ UI collects passwords (`SecurityModal.tsx`) but **exporter never applies them** — only `compressionLevel` is consumed (`pdfExporter.ts:680-683`); output is unencrypted | **Disqualifying** |
| **Real fillable forms (AcroForm)** with save, calculate, JavaScript | ❌ Forms drawn as rectangles+text; exported PDF has **no interactive fields** (`pdfExporter.ts:447-513`) | **High** |
| Cloud collaboration / shared review | ❌ None (purely local) | High |
| E-sign workflow (Adobe Sign) | ❌ None | High |
| Admin console / volume licensing / policy | ❌ None | Medium |
| Accessibility compliance (PDF/UA, tags, checker) | ❌ None | High (procurement blocker) |
| Audit logging of document actions | ❌ None | Medium |

**Verdict:** Encryption being non-functional is the most damaging enterprise finding: the product *appears* to secure documents but does not. This is a trust-destroying defect against a competitor whose entire enterprise value proposition is trusted document handling.

### 1.4 Creative / Print Production

| Acrobat Pro capability | PdfEditor coverage | Gap severity |
|---|---|---|
| Preflight (PDF/X, PDF/A, color sep) | ❌ None | Medium |
| Transparency flatten, color management | ❌ None | Low (niche) |
| Rich media, 3D, multimedia | ❌ None | Low |

**Verdict:** Not a primary Acrobat market; PdfEditor can safely de-prioritize, but loss of preflight means it cannot serve print/graphics buyers.

### 1.5 Coverage Summary Scorecard

| Persona | Coverage | Switch-ready? |
|---|---|---|
| General Productivity | 70% surface / 40% depth | No (no real text edit) |
| Legal & Compliance | 20% | **No (disqualifying gaps)** |
| Enterprise | 35% | **No (fake encryption, no forms/sign)** |
| Creative/Print | 10% | No |

---

## 2. Critical Competitive Blockers

These are gaps that prevent a current Acrobat user from switching. Each is prioritized by the *cost of the gap to a switching decision*.

### BLOCKER B1 — Encryption is non-functional (Enterprise/Legal, Critical)
- **Evidence:** `SecurityModal.tsx` captures `userPassword`/`ownerPassword`/permissions, but `pdfExporter.ts` uses `securityOptions` **only** for `useObjectStreams` gating (`pdfExporter.ts:680-683`). No `encrypt`/`setPassword` call exists anywhere in `src`.
- **Fix:** Apply `outputDoc.encrypt({ userPassword, ownerPassword, permissions })` (pdf-lib supports RC4/AES; upgrade to AES-256 equivalent) before `save()`. Add a unit test asserting the output PDF requires a password.
- **Adoption impact:** A buyer who selects "password protect" and shares a file that anyone can open will never trust the product again. This is a credibility-ending defect, not a feature gap.

### BLOCKER B2 — Redaction is cosmetic, not permanent (Legal/Government, Critical)
- **Evidence:** Exporter copies the original page via `copyPages` then draws a black rectangle on top (`pdfExporter.ts:128-153`). The underlying text and vectors are never deleted; they remain in the content stream and are recoverable by any PDF tool.
- **Fix:** Implement true redaction — strip matched text-showing operators and images within the region from the page content stream, then burn the black box; follow with metadata sanitization (remove embedded files, scripts, hidden objects).
- **Adoption impact:** In legal discovery and FOIA/government release, cosmetic redaction is a **professional-misconduct risk**. No law firm or agency can adopt PdfEditor until this is fixed.

### BLOCKER B3 — No real digital signatures (Legal/Enterprise, Critical)
- **Evidence:** `SignatureAnnotation` is serialized as a PNG image (`pdfExporter.ts:331-357`). There is no certificate, no PKCS#7/CMS signature, no timestamp, no PAdES compliance.
- **Fix:** Add PAdES (ETSI EN 319 142) signing using WebCrypto/`crypto.subtle` or a WASM crypto lib; support PKCS#12 key import and hardware tokens via WebAuthn/PCSC where available; embed `/Sig` annotation with `/Contents` CMS and `/M` time.
- **Adoption impact:** "Sign" without cryptographic proof is worthless to enterprises bound by eIDAS/ESIGN/UETA. This alone blocks the legal and enterprise personas.

### BLOCKER B4 — Text editing is annotation-only, not content editing (General, Critical)
- **Evidence:** All "edit" operations are annotations overlayed on a copied page; `pdfExporter` re-emits them as drawings (`pdfExporter.ts:359-401`). The source content stream is never mutated.
- **Fix:** Use pdfjs-dist's text content + pdf-lib text editing to modify the actual content stream for text replacement; for true paragraph reflow, adopt a content-editing layer (e.g., PDFTron-style or a targeted pdf-lib text-operator rewrite). Short-term: clearly label the feature "Add text overlay" to set correct expectations and avoid a deceptive-parity claim.
- **Adoption impact:** Editing existing text is the #1 reason office users open Acrobat. Without it, PdfEditor is a "markup tool," not a "PDF editor," and cannot be positioned as a replacement.

### BLOCKER B5 — Forms are not interactive AcroForms (Enterprise, High)
- **Evidence:** Exporter draws checkboxes/radios/text boxes as shapes+text (`pdfExporter.ts:447-513`); no `/AcroForm` dictionary, no field names, no fillable widgets.
- **Fix:** Emit real AcroForm fields (Widget annotations + `/AcroForm` + field tree) so exported PDFs are fillable and savable in any reader; add calculation/validation later.
- **Adoption impact:** Enterprises that distribute forms (HR, finance, government) need fillable, returnable PDFs. Visual-only forms force a fallback to Acrobat.

### BLOCKER B6 — Undo/Redo covers only ~60% of actions (All, High)
- **Evidence:** `HistoryManager` snapshots only `{ annotations, pages }` (`historyManager.ts:3-6`). Text edits, signature/image insertions, and form edits are not recorded; `canUndo`/`canRedo` are not reactive to programmatic history changes.
- **Fix:** Route every mutating action (text, image, signature, form, page ops) through `recordHistory()`; derive toolbar `disabled` state directly from `historyManager.canUndo/canRedo` via a store subscription.
- **Adoption impact:** Silent unrecoverable actions erode trust fast; users compare directly to Acrobat's complete history and will judge PdfEditor "unreliable."

### BLOCKER B7 — No accessibility compliance (Public sector/Enterprise, High)
- **Evidence:** Modals use `onClick={onClose}` backdrop dismissal with no focus trap; no `role="dialog"`/`aria-modal`, no high-contrast theme, no full keyboard map, no PDF/UA tagging.
- **Fix:** Focus-trap all 22 modals, add `aria-modal`, high-contrast theme, complete keyboard coverage, and a built-in accessibility checker producing PDF/UA-tagged output.
- **Adoption impact:** WCAG 2.1 AA is a *procurement requirement* for government and many enterprises. PdfEditor is currently ineligible for those RFPs regardless of other strengths.

### BLOCKER B8 — No cloud, collaboration, or e-sign ecosystem (Enterprise, High)
- **Evidence:** Fully local SPA; no sync, shared review, or Adobe-Sign-style workflow.
- **Fix (medium-term):** Offer an *optional* self-hosted sync/e-sign backend (or local-keys e-sign) so air-gapped buyers keep offline, cloud buyers get collaboration. Do **not** make cloud mandatory — that would forfeit the differentiator in §7.
- **Adoption impact:** Mid-market/enterprise buyers expect "send for signature." Without at least a credible e-sign path, deals stall at procurement.

### BLOCKER B9 — Bates numbering breaks on rotated pages (Legal, High)
- **Evidence:** `pdfExporter.ts:637-677` positions Bates using `pageInfo.width` (un-rotated) against `pageHeight` (rotated result of `getSize()`), so on 90°/270° pages the number is misplaced; no continuity across a multi-file production set.
- **Fix:** Compute effective width/height from the final rotation; support a running counter across a batch of files; add a "continuous across documents" mode.
- **Adoption impact:** Mis-stamped exhibits in litigation are unacceptable; legal buyers will not adopt until fixed.

### BLOCKER B10 — Reliability & data-handling gaps (All, High)
- **Evidence:** `App.tsx:52-59` wraps recent-files *read* in try/catch, but `addRecentFile` (`App.tsx:71-74`) swallows write errors silently, `handleOpenRecent` is a stub that only toasts, no LRU/size guard, no crash recovery for in-progress edits, all pages held in memory (no progressive load for 50+ page docs).
- **Fix:** Persist document working state with autosave + recovery; implement LRU recent-files with quota; add progressive/on-demand page rendering; add global error boundary.
- **Adoption impact:** Acrobat's reputation is built on "it never loses my document." Any data-loss incident is a switch-killer.

---

## 3. UX Competitive Gap Deep Dive

Benchmark against Acrobat Pro's modernized (2023+) UI and established UX standards.

| UX metric | PdfEditor current | Acrobat Pro | Gap | Actionable fix |
|---|---|---|---|---|
| Feature discoverability | ⭐⭐ (7 sections, 22 modals, no command palette) | ⭐⭐⭐⭐ (searchable tools, right-click, guided actions) | 40% improvement needed | Ship **command palette (Ctrl+K)** + **Alt+1-7 section nav**; add hover tooltips/cards on all ActivityRail items; first-run guided tour |
| Task completion time | ~3s section→toolbar | ~1.5s | 50% reduction | Pre-load context toolbars; reduce modal hops for common flows (export preview with thumbnails); "Save" vs "Export" clarity |
| Accessibility | Basic ARIA only | PDF/UA + full keyboard + checker | Major | Focus-trap 22 modals, high-contrast theme, aria-modal, keyboard completeness (B7) |
| Mobile experience | PWA `standalone` only (`manifest.json:6`), no native app | Native iOS/Android with camera-scan & fill&sign | Major | Add installable PWA with offline cache + touch targets ≥48px; roadmap a wrapped native app |
| Animation polish | Smooth 60fps | Enhanced micro-feedback | Subtle | Add undo/redo, save-state, and long-task progress feedback |
| Error prevention | Limited validation | Comprehensive + preview | High | Validate header/footer overflow (§4), font substitution warnings, pre-export "issues" checklist |

**Top UX fixes to close the competitive gap:**
1. **Command palette (Ctrl+K)** — Acrobat's searchable tool bar is a primary reason power users stay; PdfEditor's 22 modals are a maze without it.
2. **Keyboard section nav (Alt+1-7)** + complete shortcut map (the shortcut reference now lives in **Settings → Keyboard Shortcuts** tab and must stay exhaustive and discoverable).
3. **Modal focus management** — trap focus, restore on close, `aria-modal`, ESC-to-close consistency; this is both a WCAG and a perceived-quality issue.
4. **High-contrast theme + theme persistence** — now ships **five** themes (Light, Sepia, Nordic, Dark, OLED) with persistence to `localStorage`; OLED provides a true-black high-contrast option for OLED displays.
5. **Export preview with page thumbnails + "Save vs Export" distinction** — reduce the 50% task-time gap and prevent wrong-output confusion.

---

## 4. Performance & Reliability Benchmarking

| Dimension | PdfEditor | Acrobat Pro | Required fix to meet/exceed |
|---|---|---|---|
| Large docs (50+ pages) | All pages loaded in memory; no progressive load | Streamed rendering, on-demand | On-demand page load/unload; virtualized thumbnail + viewport; cap decoded pages in RAM |
| Load time | Full decode on open (`loadPdfDocument` in `App.tsx:87-107`) | Incremental | Render first visible page first; lazy-decode rest |
| OCR speed/UX | Tesseract in **main thread**; `canvas.toDataURL('image/png')` then `worker.recognize(dataUrl)` (`ocrEngine.ts:48-49`); blocks UI; high memory on large/HiDPI | Off-thread, orientation auto-detect, 50+ langs, editable+searchable layer | Move OCR to a **Web Worker**; downscale pre-render for HiDPI; add orientation auto-correction; show non-blocking progress |
| Crash rate / recovery | No error boundary; no autosave; silent localStorage failures | Auto-recover, document recovery pane | Global React error boundary; autosave working copy; recovery on launch |
| Export fidelity | Standard fonts only; custom fonts remapped (`pdfExporter.ts:83-87`); header/footer overflow unhandled (`:584-635` no truncation) | Full font embedding, overflow-aware layout | Track + embed custom/imported fonts; measure text width and shrink/truncate header/footer; Bates rotation-aware (B9) |
| Memory | Tesseract + full PNG data URLs + all pages in RAM | Managed streaming | Worker-based OCR, progressive pages, release decoded bitmaps |

**Performance priorities:**
1. Web-Worker OCR (eliminates UI freeze — the most visible "feels slow/broken" complaint).
2. Progressive 50+ page loading (addresses the explicit audit gap and matches Acrobat's perceived snappiness).
3. Autosave + recovery (reliability parity).
4. Font embedding + layout overflow handling (export-quality parity).

---

## 5. Security & Compliance Gap Analysis

Gaps that prevent serving Acrobat's core **enterprise, legal, and government** segments.

| Domain | Gap | Required fix | Compliance milestone |
|---|---|---|---|
| **Encryption** | Passwords collected but never applied (B1) | Implement AES encryption in exporter; verify with negative test | FIPS 140-2/3 alignment claim once validated |
| **Redaction** | Cosmetic only (B2) | Permanent content removal + metadata sanitize | Meets legal "reasonable steps" standard |
| **Digital signature** | Image only, no PAdES (B3) | PAdES-LT (timestamp + LTV) signing | eIDAS/ESIGN/UETA qualified e-sign |
| **Forms** | No AcroForm (B5) | Real fillable fields + save | Usable in regulated intake flows |
| **Audit logging** | None | Append-only action log (open/edit/export/sign) with hashes | SOX/ISO 27001 evidence |
| **Data handling** | LocalStorage parse failures, no corruption recovery (B10) | Defensive persistence + recovery | GDPR-style data-minimization (helps air-gap story) |
| **Hidden data** | No sanitize | "Remove hidden info" pre-export | Prevents accidental PII leakage |
| **Accessibility** | No PDF/UA (B7) | Tagged-output + checker | WCAG 2.1 AA, Section 508, EN 301 549 |

**Compliance milestones (gating for enterprise/legal sales):**
- **M1 (0-2 wks):** Fix encryption to actually encrypt; fix redaction to actually remove content. (Without these, no enterprise/legal conversation is credible.)
- **M2 (1-3 mo):** PAdES signatures + audit log + AcroForm forms + PDF/UA tagging.
- **M3 (3-6 mo):** Sanitize-hidden-data, WCAG 2.1 AA certification, optional self-hosted e-sign.

---

## 6. Prioritized Competitive Roadmap

Success metrics are framed as *switch-readiness*: "Can a defined Acrobat persona adopt PdfEditor without a blocking compromise?"

### Immediate (0–2 weeks) — Restore credibility (blockers B1, B2, B6, B9 + quick UX)
1. **Encrypt for real** (B1) — exporter applies AES; test that output requires password. *Metric: 100% of "protected" exports actually encrypted (automated test).*
2. **Permanent redaction** (B2) — strip underlying content + sanitize. *Metric: redacted text unrecoverable by `pdftotext`/inspector.*
3. **Undo/redo full coverage** (B6) — route text/signature/image/form through history; reactive toolbar state. *Metric: 100% of mutating actions undoable; canUndo/canRedo always correct.*
4. **Bates rotation fix** (B9). *Metric: stamped position correct on 0/90/180/270° pages in test corpus.*
5. **Command palette (Ctrl+K) + Alt+1-7 nav + modal focus traps** (UX/§3). *Metric: common task time ↓50%; all 22 modals focus-trapped.*
6. **Recent-files error handling hardening** (`App.tsx`). *Metric: corrupt localStorage recovered; no crash.*
**Phase gate:** General-productivity persona can adopt for annotation/convert/organize; legal/enterprise still blocked.

### Short-term (1–3 months) — Close legal/enterprise parity (B3, B5, B7, §4 perf, mobile)
1. **PAdES digital signatures** (B3) with timestamp; PKCS#12 import. *Metric: signature validates in Acrobat/reader; passes ETSI conformance sample.*
2. **Real AcroForm forms** (B5) fillable + savable. *Metric: exported form opens fillable in Adobe Reader.*
3. **WCAG 2.1 AA** (B7): high-contrast, full keyboard, PDF/UA tagging, accessibility checker. *Metric: passes automated axe + manual audit; tagged PDF output.*
4. **Web-Worker OCR + progressive 50+ page loading + autosave/recovery** (§4). *Metric: UI never blocks during OCR; 200-page doc opens < Acrobat; zero data loss on crash.*
5. **Font embedding + header/footer overflow handling** (§4). *Metric: exported doc font fidelity ≈ Acrobat on test set; no off-page text.*
6. **Installable PWA offline + touch targets** (mobile). *Metric: installable, usable on tablet.*
**Phase gate:** Legal persona can adopt for redaction+sign+bates; enterprise can adopt for forms+encrypt+accessibility.

### Medium-term (3–6 months) — Full competitive parity + differentiation (B4, B8, print, ecosystem)
1. **True in-line text/content editing** (B4) or honest "overlay" labeling + roadmap to content editing. *Metric: edit body text and re-export with correct content stream.*
2. **Optional self-hosted e-sign/collaboration** (B8) — cloud *opt-in*, never required. *Metric: send-for-sign loop completes; air-gap buyers unaffected.*
3. **Batch/Action-Wizard parity** (expand `BatchModal`): multi-file sequences, scripting. *Metric: common legal batch (watermark+bates+encrypt+redact) runs unattended.*
4. **Preflight/print-production lite** (PDF/A export, basic checks). *Metric: valid PDF/A output.*
5. **Audit logging + sanitize-hidden-data** (§5). *Metric: action log present; hidden-data removed on export.*
**Phase gate:** All four personas switch-ready; differentiation (§7) becomes the deciding factor vs Acrobat's price/subscription.

---

## 7. Unique Competitive Differentiation

Once the blockers above are closed, PdfEditor's inherent architecture becomes a decisive edge against Acrobat Pro — *if* marketed correctly.

### 7.1 Differentiators (offline-first strengths)
1. **100% client-side, zero telemetry, zero accounts.** No document or metadata leaves the device. Acrobat routes through Adobe Document Cloud and requires an account for many features. PdfEditor is inherently **air-gap capable** — a hard requirement for defense, classified legal, healthcare (HIPAA), and procurement-restricted orgs that *cannot* use cloud e-sign.
2. **No subscription / no licensing server.** Perpetual or one-time pricing is possible; Acrobat's recurring subscription is a top churn driver. Position as **"Acrobat capability, no Acrobat lock-in."**
3. **Self-hostable.** As a pure web SPA it deploys behind an organization's own network or as a desktop wrapper (Tauri/Electron) with no external calls — trivial for security-reviewed environments.
4. **Modern, fast React UI.** Acrobat's interface, while improved, still carries legacy weight. PdfEditor can win on perceived speed and cleanliness.
5. **Transparent, auditable code path for security features.** Because encryption/redaction/signing are local and inspectable, security teams can verify behavior — the opposite of a black-box cloud service.

### 7.2 How to leverage in marketing & onboarding
- **Lead with the trust narrative:** "Your PDFs never leave your machine." Make the offline/air-gap story the hero of the landing page and the first-run onboarding screen.
- **Position against subscription fatigue:** A clear TCO comparison (PdfEditor perpetual vs Acrobat ~$240/yr) for SMB and legal buyers.
- **Target the regulated verticals first** (law firms, clinics, defense contractors, gov) where cloud e-sign is a *liability*, not a convenience — these segments are underserved by Acrobat's cloud-centric model.
- **Onboarding:** First-run tour should *demonstrate* the privacy model (local processing indicator), the command palette, and the "what we do differently from Acrobat" one-pager.
- **Honest parity messaging:** Until B4 (real text editing) ships, market as "the secure PDF toolkit" (annotate/convert/organize/redact/sign) rather than claiming full Acrobat replacement — overclaiming here is the fastest way to lose the trust the differentiator earns.

### 7.3 Risk to the differentiation
Do **not** "fix" the offline advantage by bolting on mandatory cloud features (B8 must stay opt-in). The moment PdfEditor requires an account or uploads documents, it forfeits the exact wedge that lets it beat a 30-year-incumbent on trust.

---

## 8. Bottom Line

PdfEditor v2.0 has impressive **breadth** (7 sections, 22 modals, full convert/organize/annotate surface) and a clean foundation (8/10), but is **not yet a credible Acrobat Pro replacement** because of four disqualifying defects in the exact domains Acrobat owns:

1. Encryption UI that does not encrypt (B1)
2. Redaction that does not remove content (B2)
3. Signatures that are not cryptographic (B3)
4. Text editing that is overlay-only, not content editing (B4)

Plus high-severity gaps in forms (B5), undo coverage (B6), accessibility (B7), Bates rotation (B9), and reliability (B10). The 0–2 week plan must close B1/B2/B6/B9 and ship the command palette + focus management; the 1–3 month plan must close B3/B5/B7 and the performance gaps; only then does the offline-first differentiator (§7) become a winning, defensible position against Adobe's subscription model.
