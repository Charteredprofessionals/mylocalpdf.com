// End-to-end PDF signing test (Task 74): sign a test PDF with the openssl
// test identity and verify the result with pdfsig (ByteRange + CMS check).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { signPdfWithDsc } from '/tmp/signtest/pdfsign.js';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

(async () => {
  // 1. build a small test PDF
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Test page ${i + 1}`, { x: 50, y: 780, size: 18, font });
  }
  const pdfBytes = new Uint8Array(await doc.save());
  fs.writeFileSync('/tmp/test-input.pdf', pdfBytes);

  // 2. sign it with the test DSC (visible stamp on last page)
  const p12 = new Uint8Array(fs.readFileSync('/tmp/signtest/test-chain.p12'));
  const result = await signPdfWithDsc(pdfBytes, p12, 'secret123', {
    page: 3,
    reason: 'Approval',
    location: 'Hyderabad',
  });
  fs.writeFileSync('/tmp/test-signed.pdf', result.bytes);
  console.log('signed OK:', result.bytes.length, 'bytes, signer:', result.signerCN);

  // 3. verify with pdfsig (ByteRange coverage + CMS signature validation)
  let pdfsigOut = '';
  try {
    pdfsigOut = execSync('pdfsig /tmp/test-signed.pdf', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    pdfsigOut = (e.stdout || '') + (e.stderr || '');
  }
  console.log('--- pdfsig ---');
  console.log(pdfsigOut.trim());
})();
