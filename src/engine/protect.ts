// protect engine — REAL document encryption (BLOCKER B1 closed).
// Uses the @cantoo/pdf-lib fork which implements standard security handlers
// (AES-256 default, ISO 32000-2 recommended). Output is a downloadable copy;
// the editor session stays unencrypted (pdf-lib cannot re-save encrypted
// sources losslessly — the Unlock flow rasterizes instead, honestly labeled).

import { PDFDocument } from '@cantoo/pdf-lib';
import { ERROR_CODES, PdfEditError, wrapError } from './errors';
import { logAction } from './audit';

export interface EncryptOptions {
  userPassword: string;
  ownerPassword: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowModifying: boolean;
  allowAnnotating: boolean;
  allowFillingForms: boolean;
  allowDocumentAssembly: boolean;
}

export async function encryptPdfBytes(
  sourceBytes: Uint8Array,
  options: EncryptOptions,
): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.load(sourceBytes.slice(), { ignoreEncryption: true });
    // pdf-lib cannot decrypt+re-encrypt: encrypting an already-encrypted source
    // would double-wrap corrupted streams. Fail loudly instead.
    if (doc.isEncrypted) {
      throw new PdfEditError(
        ERROR_CODES.EXPORT_FAILED,
        'Source PDF is already encrypted — use Protect → “Rebuild decrypted copy” first, then protect the unlocked copy',
      );
    }
    doc.encrypt({
      userPassword: options.userPassword,
      ownerPassword: options.ownerPassword || options.userPassword,
      algorithm: 'AES-256',
      permissions: {
        printing: options.allowPrinting ? 'highResolution' : undefined,
        copying: options.allowCopying,
        modifying: options.allowModifying,
        annotating: options.allowAnnotating,
        fillingForms: options.allowFillingForms,
        contentAccessibility: true, // accessibility stays enabled (WCAG-safe default)
        documentAssembly: options.allowDocumentAssembly,
      },
    });
    const bytes = await doc.save({ useObjectStreams: false });
    logAction('encrypt', 'document', 'AES-256');
    return bytes;
  } catch (error) {
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'encryptPdfBytes');
  }
}

/** True when the source bytes are encrypted (standard security handler). */
export async function isPdfEncrypted(sourceBytes: Uint8Array): Promise<boolean> {
  try {
    const doc = await PDFDocument.load(sourceBytes.slice(), { ignoreEncryption: true });
    return doc.isEncrypted;
  } catch {
    return false;
  }
}
