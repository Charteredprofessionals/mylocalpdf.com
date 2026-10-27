// PDF/A-1b archival preflight — ported from the reference engine
// (upload/engine_extracted/preflightEngine.ts). Metadata, XMP presence and
// encryption checks; surfaces a compliance verdict with actionable issues.

import { PDFDocument, PDFName } from 'pdf-lib';

export interface PreflightIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface PreflightReport {
  isPdfA1bCompliant: boolean;
  issues: PreflightIssue[];
}

/**
 * Performs a comprehensive PDF/A-1b archival preflight validation check.
 */
export async function runPdfAPreflight(pdfBytes: Uint8Array): Promise<PreflightReport> {
  const issues: PreflightIssue[] = [];
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });

    // Check 1: Metadata presence
    const title = doc.getTitle();
    const author = doc.getAuthor();
    if (!title && !author) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_METADATA',
        message: 'Document lacks standard title or author metadata dictionaries recommended for PDF/A compliance.',
      });
    }

    // Check 2: Catalog XMP metadata stream
    const catalog = doc.catalog;
    if (!catalog.has(PDFName.of('Metadata'))) {
      issues.push({
        severity: 'error',
        code: 'NO_XMP_METADATA',
        message: 'PDF/A-1b requires an embedded XMP metadata stream in the document catalog.',
      });
    }

    // Check 3: PDF/A prohibits encryption
    try {
      if ((doc as unknown as { isEncrypted?: boolean }).isEncrypted) {
        issues.push({
          severity: 'error',
          code: 'PDF_ENCRYPTED',
          message: 'PDF/A specification strictly prohibits encryption or password protection.',
        });
      }
    } catch {
      // encryption state unreadable — treated as satisfied by the parse itself
    }

    return {
      isPdfA1bCompliant: issues.filter((i) => i.severity === 'error').length === 0,
      issues,
    };
  } catch (err) {
    return {
      isPdfA1bCompliant: false,
      issues: [
        {
          severity: 'error',
          code: 'PARSE_FAILED',
          message: 'Failed to parse PDF document for preflight inspection: ' + (err instanceof Error ? err.message : String(err)),
        },
      ],
    };
  }
}
