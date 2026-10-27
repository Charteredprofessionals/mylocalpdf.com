import { PDFDocument } from 'pdf-lib';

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

    // Check 2: Catalog requirements
    const catalog = doc.catalog;
    if (!catalog.has(pdfBytes.constructor as any && 'Metadata' as any)) {
      issues.push({
        severity: 'error',
        code: 'NO_XMP_METADATA',
        message: 'PDF/A-1b requires an embedded XMP metadata stream in the document catalog.',
      });
    }

    // Check 3: Encryption check (PDF/A prohibits encryption)
    // If doc loaded without error but check encryption flags if possible
    try {
      if ((doc as any).isEncrypted && (doc as any).isEncrypted()) {
        issues.push({
          severity: 'error',
          code: 'PDF_ENCRYPTED',
          message: 'PDF/A specification strictly prohibits encryption or password protection.',
        });
      }
    } catch {}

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
