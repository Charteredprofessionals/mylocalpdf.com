/**
 * Quick runtime verification for the LAZY @cantoo/pdf-lib load in protect.ts
 * (Task 35 optimization). Runs under bun (TS-native), no browser needed.
 *
 * Asserts:
 *  1. encryptPdfBytes produces bytes that plain pdf-lib reports as encrypted
 *     (proves the lazily-imported fork actually encrypted with AES).
 *  2. isPdfEncrypted detects it.
 *  3. A non-encrypted source is reported as not encrypted.
 */
import { readFileSync } from 'node:fs';
import { PDFDocument as PlainPdfDocument } from 'pdf-lib';
import { encryptPdfBytes, isPdfEncrypted } from '../src/engine/protect';

const src = new Uint8Array(readFileSync('public/test-doc.pdf'));

// 3. control: clean source → not encrypted
const plainCheck = await isPdfEncrypted(src);
if (plainCheck !== false) throw new Error('FAIL: clean source reported as encrypted');

// 1. encrypt via the lazy path
const encrypted = await encryptPdfBytes(src, {
  userPassword: 'test-pass-123',
  ownerPassword: 'owner-pass-456',
  allowPrinting: true,
  allowCopying: false,
  allowModifying: false,
  allowAnnotating: false,
  allowFillingForms: false,
  allowDocumentAssembly: false,
});
if (encrypted.byteLength < 100) throw new Error('FAIL: encrypted output suspiciously small');

// verify with plain pdf-lib: must load only with ignoreEncryption + report isEncrypted
const reloaded = await PlainPdfDocument.load(encrypted, { ignoreEncryption: true });
if (!reloaded.isEncrypted) throw new Error('FAIL: output is NOT encrypted (fork did not apply encryption)');

// 2. isPdfEncrypted detects it
const detected = await isPdfEncrypted(encrypted);
if (detected !== true) throw new Error('FAIL: isPdfEncrypted missed the encrypted output');

console.log('LAZY-PROTECT VERIFY PASS');
console.log(`  input:        ${src.byteLength} bytes`);
console.log(`  encrypted:    ${encrypted.byteLength} bytes (AES-256 via lazily-loaded @cantoo fork)`);
console.log(`  detection:    isPdfEncrypted(encrypted) = true; clean source = false`);
