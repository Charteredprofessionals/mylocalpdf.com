// Task 90 fixtures — qa-table-line.pdf: ONE baseline, two text runs separated
// by a wide column gap (~25em), the exact balance-sheet geometry that used to
// merge into a single wide Edit-Text box. Run: node scripts/make_task90_fixtures.js
// (dynamic import() only — the repo lint forbids require() style imports)
(async () => {
  const { writeFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const y = 700;
  // Column-gap row: label cell, wide gutter, number cell (right-aligned look)
  page.drawText('Total liabilities', { x: 50, y, size: 12, font, color: rgb(0, 0, 0) });
  page.drawText('4,57,334.33', { x: 350, y, size: 12, font, color: rgb(0, 0, 0) });
  // A normal prose line for the no-split regression (gaps < 1em)
  page.drawText('Notes to the financial statements for the year ended March 31', {
    x: 50, y: y - 40, size: 12, font, color: rgb(0, 0, 0),
  });
  const bytes = await doc.save();
  const out = path.join(__dirname, '..', 'public', 'qa-table-line.pdf');
  writeFileSync(out, bytes);
  console.log('wrote', out, bytes.length, 'bytes');
})();
