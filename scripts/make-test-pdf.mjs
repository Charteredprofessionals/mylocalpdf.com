// Generate a multi-page test PDF for browser verification.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'fs';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);

for (let i = 1; i <= 3; i++) {
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 0, y: 0, width: 612, height: 792, color: rgb(0.98, 0.98, 0.96) });
  page.drawText(`PdfEditor Test Document`, { x: 72, y: 720, size: 24, font: bold, color: rgb(0.1, 0.1, 0.2) });
  page.drawText(`Page ${i} of 3`, { x: 72, y: 690, size: 14, font, color: rgb(0.3, 0.3, 0.3) });
  page.drawText('Lorem ipsum dolor sit amet, consectetur adipiscing elit.', { x: 72, y: 640, size: 12, font });
  page.drawText('This text is embedded and extractable via the text layer.', { x: 72, y: 620, size: 12, font });
  page.drawText('Sensitive: SSN 123-45-6789 (use whiteout to redact)', { x: 72, y: 600, size: 12, font, color: rgb(0.7, 0.1, 0.1) });
  page.drawRectangle({ x: 72, y: 480, width: 200, height: 100, borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 1.5 });
  page.drawText('Form area below', { x: 72, y: 455, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
}

const bytes = await doc.save();
writeFileSync('/home/z/my-project/upload/test-doc.pdf', bytes);
console.log('Created test-doc.pdf', bytes.length, 'bytes');
