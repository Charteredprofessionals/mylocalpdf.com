// Generates a 150-page synthetic PDF for the large-doc latency probe (Task 58,
// tech-debt #15: "large-doc performance untested (>100 pages) — measure before
// optimizing"). Regenerable: the e2e writes it under public/, probes the app,
// then deletes it — it is NEVER committed (gitignore guard included).
//
// Usage: node scripts/make-large-fixture.mjs [output-path]
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const PAGES = 150;

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
for (let i = 0; i < PAGES; i++) {
  const page = doc.addPage([612, 792]);
  page.drawText(`Large-bench fixture — page ${i + 1} / ${PAGES}`, {
    x: 48,
    y: 752,
    size: 14,
    font: bold,
    color: rgb(0.1, 0.1, 0.3),
  });
  for (let l = 0; l < 40; l++) {
    page.drawText(
      `Lorem ipsum dolor sit amet ${i + 1}-${l + 1} — the quick brown fox jumps over the lazy dog while 12345 more words follow.`,
      { x: 48, y: 724 - l * 16, size: 9, font, color: rgb(0.15, 0.15, 0.15) },
    );
  }
  page.drawRectangle({
    x: 48,
    y: 56,
    width: 516,
    height: 44,
    color: rgb(0.9, 0.93, 1),
    borderColor: rgb(0.4, 0.5, 0.8),
    borderWidth: 1,
  });
  page.drawCircle({ x: 540, y: 720, size: 18, borderColor: rgb(0.8, 0.3, 0.2), borderWidth: 1.5 });
}
const bytes = await doc.save({ useObjectStreams: true });
const out = process.argv[2] ?? 'public/large-bench-150.pdf';
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, bytes);
console.log(`wrote ${out} (${(bytes.length / 1024).toFixed(0)} KB, ${PAGES} pages)`);
