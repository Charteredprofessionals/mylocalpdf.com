// Create an AES-256-encrypted test PDF for the Unlock flow E2E test
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { writeFileSync } from 'node:fs';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
for (let i = 1; i <= 3; i++) {
  const page = doc.addPage([612, 792]);
  page.drawText(`Secret page ${i} of 3 — classified content`, {
    x: 72, y: 700, size: 18, font,
  });
}
doc.encrypt({ userPassword: 'test123', ownerPassword: 'test123', algorithm: 'AES-256' });
const bytes = await doc.save();
writeFileSync('/home/z/my-project/upload/test-encrypted.pdf', bytes);
console.log('created test-encrypted.pdf', bytes.length, 'bytes');
