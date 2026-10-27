// Engine error wrapping — spec: docs/invariants-and-gotchas.md invariant #2
// All engine functions catching raw errors must rethrow as PdfEditError.

export const ERROR_CODES = {
  PDF_LOAD_FAILED: 'PDF_LOAD_FAILED',
  PAGE_RENDER_FAILED: 'PAGE_RENDER_FAILED',
  EXPORT_FAILED: 'EXPORT_FAILED',
  FONT_EMBED_FAILED: 'FONT_EMBED_FAILED',
  IMAGE_EMBED_FAILED: 'IMAGE_EMBED_FAILED',
  FORM_FIELD_FAILED: 'FORM_FIELD_FAILED',
  OCR_FAILED: 'OCR_FAILED',
  STORAGE_FAILED: 'STORAGE_FAILED',
  MERGE_FAILED: 'MERGE_FAILED',
  SPLIT_FAILED: 'SPLIT_FAILED',
  INVALID_RANGE: 'INVALID_RANGE',
  UNKNOWN: 'UNKNOWN',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class PdfEditError extends Error {
  readonly code: ErrorCode;
  readonly cause?: unknown;

  constructor(code: ErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'PdfEditError';
    this.code = code;
    this.cause = cause;
  }
}

export function wrapError(code: ErrorCode, error: unknown, context?: string): PdfEditError {
  if (error instanceof PdfEditError) return error;
  const raw = error instanceof Error ? error.message : String(error);
  return new PdfEditError(code, context ? `${context}: ${raw}` : raw, error);
}
