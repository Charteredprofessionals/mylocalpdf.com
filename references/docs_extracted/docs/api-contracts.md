# API Contracts & Worker Interfaces

PdfEditor is a client-side SPA. There are no remote backend REST or GraphQL APIs [FACT: `README.md`]. Communication is handled via local Web Workers and internal React store actions.

## Local Worker Interfaces [FACT: `src/engine/`]

- **Export Worker (`export.worker.ts`):** Offloads heavy PDF generation and modification tasks.
- **OCR Worker (`ocr.worker.ts`):** Wraps Tesseract.js recognition tasks locally.
- **Operations Worker (`operations.worker.ts`):** Handles batch sequence and compression routines.

## Storage Contract [FACT: `src/engine/storageEngine.ts`]

- **IndexedDB (`PdfEditorStorage`):** Stores transient session history and recent file references locally.
- **LocalStorage:** Stores user preferences (theme, dark mode, density settings).
