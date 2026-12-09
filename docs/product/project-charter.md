---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Human
---

# Project Charter — PdfEditor

Derive only what repo artifacts support. Business unknowns are skeletons for humans.

## Problem statement

`[INFERRED]` Desktop PDF suites are heavyweight and paid; web PDF tools typically require uploading documents to a server, which is unacceptable for confidential documents (legal, medical, financial). Evidence: "Offline-first client-side PDF editor — Sejda/Acrobat-grade" (`package.json:5`); "no upload step, no processing queue on a distant server" (`src/app/about/page.tsx:21-23`); "fast, private, entirely in your browser" (`WelcomeScreen.tsx:80`); privacy page's client-side promise (`privacy/page.tsx:19-24`).

## Business objectives

`[INFERRED]` From code + copy: (1) browser-only full editing parity with desktop tools (Sejda/Acrobat-grade claim); (2) privacy as the differentiator (ADR-0001, ADR-0008); (3) monetization via env-gated AdSense on the public surface only (`AdsBanner.tsx:29-30`, ADR-0009). `[UNKNOWN]` Formal business goals, success metrics, budget, revenue targets — no artifacts in repo (open-questions #11).

## Target audience

`[INFERRED]` Privacy-conscious individuals and professionals needing redaction/Bates/encryption (`ProtectToolbar.tsx` surface), document conversion (12 Quick Tools + convert dropdown). `[UNKNOWN]` Explicit personas, market research, geographies.

## Success metrics

`[UNKNOWN]` No analytics exist by design (`privacy/page.tsx:80`) — usage cannot be measured from the product; external metrics (if any) are unrecorded in-repo.

## Scope

`[FACT]` In scope (implemented): full editing surface — see `prd.md` feature matrix. `[FACT]` Explicitly out of scope (honest capability list, `FormatsModal.tsx:26-53`): legacy binary formats (doc/xls/ppt/ps/xps/oxps "explicitly unsupported, never faked", `convert.ts:12-13`); tif/heic image opens "NOT decodable… fail loudly" (`convert.ts:4-7`); server-side processing of any kind.

## Constraints

1. `[FACT]` ADR-0001: pure client-side; no new third-party dependencies; no build-config changes.
2. `[FACT]` ADR-0003: OCR fully self-hosted; jsDelivr only via explicit user opt-in.
3. `[FACT]` ADR-0009: single ad surface, Welcome only, never the editing workspace.
4. `[FACT]` No build-time telemetry — usage analytics impossible by design.
5. `[FACT]` tsconfig strict + tsc-0 + eslint-clean gates on every change (`verify.sh:8-12`).

## Assumptions

`[INFERRED]` Evergreen Chromium-first browser targets (Safari/Firefox untested — open-questions #4); single-user single-tab document model (last-writer-wins autosave — open-questions #7).

## Stakeholders

`[UNKNOWN]` Product owner, engineering owner, sponsor identities are not recorded in-repo (see `ownership.md` §2).

## Timeline / budget

`[UNKNOWN]` No artifacts. Release cadence observed in CHANGELOG (v3.7.7 → v3.19.0 within Oct–Dec 2026 dates `[INFERRED]`), otherwise unrecorded.
