// Arbiter contract smoke test (Bug-Hunt C5): build a tiny searchable-style PDF
// with pdf-lib — invisible render-mode-3 words at KNOWN user-space baselines —
// and feed it to scripts/verify_deskew_burn.py with a synthetic manifest.
// Pins the pypdf visitor extraction contract (tm[4]/tm[5] = user-space word
// origin) BEFORE the browser E2E spends minutes on real OCR.
//
// Run: bun scripts/check_deskew_arbiter.ts && python3 scripts/verify_deskew_burn.py /tmp/deskew-arbiter-smoke/out.pdf /tmp/deskew-arbiter-smoke/manifest.json

import { PDFDocument, PDFOperator, PDFOperatorNames, PDFNumber, StandardFonts, degrees } from 'pdf-lib';
import { writeFileSync, mkdirSync } from 'node:fs';

const OUT_DIR = '/tmp/deskew-arbiter-smoke';

const doc = await PDFDocument.create();
const page = doc.addPage([612, 792]);
const font = await doc.embedFont(StandardFonts.Helvetica);
const OP_INV = PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(3)]);
page.pushOperators(OP_INV);
// user-space baselines (pdf-lib drawText y = baseline, y-up)
const WORDS: Array<[string, number, number]> = [
  ['alpha12', 100, 400],
  ['bravo12', 300, 200],
  ['charlie12', 450, 650],
];
for (const [w, x, y] of WORDS) {
  page.drawText(w, { x, y, size: 14, font, rotate: degrees(0) });
}
const bytes = await doc.save();
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/out.pdf`, bytes);

// synthetic manifest — one entry per drawn word, baseline == drawn baseline
const manifest = {
  fixture: 'smoke',
  pages: [{ index: 0, widthPt: 612, heightPt: 792, skewApplied: false }],
  words: WORDS.map(([word, x, y]) => ({
    word,
    page: 0,
    baselinePt: [x, y],
    bboxPt: [x, y - 10, x + 40, y + 2],
  })),
};
writeFileSync(`${OUT_DIR}/manifest.json`, JSON.stringify(manifest, null, 1));
console.log(`wrote ${OUT_DIR}/out.pdf (${bytes.length} B) + manifest.json`);
console.log('now run: python3 scripts/verify_deskew_burn.py /tmp/deskew-arbiter-smoke/out.pdf /tmp/deskew-arbiter-smoke/manifest.json');
