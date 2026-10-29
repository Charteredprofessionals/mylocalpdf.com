// Generate the Task 37 burn-textedit E2E fixture: two text-only pages with
// KNOWN strings at KNOWN positions, so the browser E2E can place a text-edit
// pair (whiteout cover + replacement) over page 1 and assert on the saved
// bytes. Run: node scripts/make-textedit-fixture.mjs
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'fs';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);

// ---- page 1: the line the E2E "edits" (baseline at y=700, size 18) ----
const p1 = doc.addPage([612, 792]);
p1.drawText('Text-edit burn fixture', { x: 72, y: 740, size: 20, font: bold, color: rgb(0.1, 0.1, 0.2) });
p1.drawText('EDITME-ORIGINAL-ALPHA-42', { x: 72, y: 700, size: 18, font, color: rgb(0, 0, 0) });
p1.drawText('Second line stays rasterized too (same page).', { x: 72, y: 660, size: 12, font });

// ---- page 2: untouched control — must survive as vector text ----
const p2 = doc.addPage([612, 792]);
p2.drawText('KEEPME-OMEGA-77 control page', { x: 72, y: 700, size: 16, font, color: rgb(0, 0, 0) });

const bytes = await doc.save();
writeFileSync(new URL('../public/test-textedit.pdf', import.meta.url), bytes);
console.log('Created public/test-textedit.pdf', bytes.length, 'bytes');
