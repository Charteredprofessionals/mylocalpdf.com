// PdfEditor v3.0 — exporter entry point.
// TASK-200 refactor: implementation moved into src/engine/export/* modules.
// Public API preserved so existing imports (tests, workspaces) keep working.
export { exportModifiedPdf } from './export/index';
