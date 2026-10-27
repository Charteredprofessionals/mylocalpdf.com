# PdfEditor Studio — AI Maintenance & Architecture Companion

Welcome, AI maintainer. This document serves as the canonical technical blueprint and architecture reference for **PdfEditor Studio**. It is designed to allow any future AI agent or developer to understand the codebase structure, design principles, test suites, and maintenance protocols instantly without external context.

---

## 1. Project Overview & Core Identity

- **Project Name:** `PdfEditor` (formerly `PdfEdito`)
- **Architecture:** 100% Client-Side, Zero-Cloud, Offline-First Single Page Application (SPA).
- **Primary Tech Stack:** React 19, TypeScript, Vite, Vitest, Playwright, pdf-lib, pdfjs-dist, Tesseract.js (local WASM).
- **Key Guarantee:** No documents, metadata, or telemetry ever leave the user's local browser memory. Air-gap and privacy compliance by design.

---

## 2. Directory Structure & Workspace Organization

```
D:\sdlc_studio\projects\PdfEditor/
├── docs/                      # Architecture, ADRs, PRD, and compliance runbooks
│   ├── adr/                   # Architectural Decision Records (ADR-001 to ADR-008)
│   └── reports/               # Audit reports and gap analysis
├── exports/                   # Build artifacts, SBOMs, manifests, and Windows MSI/MSIX packages
├── public/                    # Static assets, Tesseract WASM/trained data, manifest.json, sw.js
├── src/
│   ├── components/
│   │   ├── ActivityRail/      # Left vertical navigation (7 workflow sections)
│   │   ├── Banner/            # Terms & privacy compliance banners
│   │   ├── ContextMenu/       # Right-click context actions
│   │   ├── Modals/            # 22+ professional dialog modals (Security, Redact, Bates, etc.)
│   │   ├── PageControls/      # Page bar and navigation controls
│   │   ├── PropertiesPanel/   # Inspector properties panel
│   │   ├── SampleDocument/    # Default demo user guide PDF generator
│   │   ├── Sidebar/           # Outline, attachments, and thumbnails sidebar
│   │   ├── Sidecar/           # Slide-out workspaces (Crop, Watermark, Security, etc.)
│   │   ├── Viewport/          # Core canvas, multi-page layout, and windowed virtualization
│   │   └── Workspaces/        # Standalone tool workspaces & workspace shell
│   ├── engine/                # Core PDF processing and mutation engines
│   │   ├── export/            # Modular exporter submodules (annotations, bates, forms, etc.)
│   │   ├── compressEngine.ts  # High-performance PDF downsampling & stream compression
│   │   ├── dscEngine.ts       # Digital Signature Certificate (DSC) & PAdES verification
│   │   ├── historyManager.ts  # Deep-clone undo/redo stack manager
│   │   ├── ocrEngine.ts       # Tesseract OCR worker integration
│   │   ├── pdfExporter.ts     # Main export entry point
│   │   ├── pdfRenderer.ts     # PDF.js document loading and rendering
│   │   └── sanitize.ts        # Security sanitizer (catalog & dangerous action stripping)
│   └── state/                 # Zustand-backed application store & slices
│       ├── documentSlice.ts   # Document state management
│       ├── historySlice.ts    # Undo/redo snapshot integration
│       ├── store.ts           # Central AppStore & React integration
│       └── types.ts           # Strict type models
└── tests/                     # Vitest unit/integration tests and Playwright E2E specs
```

---

## 3. Core Architectural Principles & Decisions

1. **Centralized History Management (`HistoryManager`):**
   - Located in `src/engine/historyManager.ts`.
   - Deep-clones snapshots (`annotations`, `pages`, `textEdits`, `formValues`, `insertedAssets`) on push and pop to prevent reference mutation bugs.
   - Reactive subscriptions notify UI toolbars instantly upon stack changes.

2. **Modular PDF Exporting (`src/engine/export/`):**
   - The export pipeline is cleanly split into composable modules (`annotations.ts`, `bates.ts`, `fonts.ts`, `forms.ts`, `redaction.ts`, `sanitize.ts`, `security.ts`, etc.).
   - `pdfExporter.ts` re-exports `exportModifiedPdf` for backward compatibility while delegating rendering to the modular pipeline.

3. **Robust Security Sanitizer (`src/engine/export/sanitize.ts`):**
   - Strips dangerous catalog trees (`/JavaScript`, `/OpenAction`, `/AA`, `/Names`, `/Metadata`).
   - Recursively neutralizes executable actions (`/Launch`, `/SubmitForm`, etc.) across annotations and AcroForm hierarchies.

4. **Fault-Tolerant Error Propagation (`src/engine/errors.ts`):**
   - Custom `PdfEditError` class with standardized error codes (`COMPRESS_FAILED`, `OCR_FAILED`, `SIGNATURE_FAILED`, etc.).
   - Errors are never silently swallowed; they wrap inner causes cleanly.

---

## 4. Maintenance & Testing Runbook

- **Run Unit Tests:**
  ```bash
  npm run test
  ```
- **Run E2E Tests:**
  ```bash
  npm run test:e2e
  ```
- **Production Build:**
  ```bash
  npm run build
  ```

When adding new tools or workspaces, always register them in `toolRegistry.ts`, add corresponding tests in `tests/engine/`, and ensure state mutations flow through `AppStore` and `HistoryManager`.
