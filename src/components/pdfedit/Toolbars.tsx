'use client';

// Context-sensitive section toolbars. Spec: docs/WORKFLOW.md (ribbon layout).
// Split into per-tab modules under ./toolbar/ (tech-debt #4) — this file is a
// thin re-export facade so PdfEditorApp's `from './Toolbars'` keeps working.

import type { ToolType } from '@/state/types';

export { ViewToolbar } from './toolbar/ViewToolbar';
export { EditToolbar } from './toolbar/EditToolbar';
export { AnnotateToolbar } from './toolbar/AnnotateToolbar';
export { ProtectToolbar } from './toolbar/ProtectToolbar';
export { OrganizeToolbar } from './toolbar/OrganizeToolbar';
export { ExportToolbar } from './toolbar/ExportToolbar';

export type { ToolType };
