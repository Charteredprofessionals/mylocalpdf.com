// Task 41 fixture — dense legal-style page that mirrors the user's SSA
// document (Times ~10pt, justified paragraphs, tight leading). Used to
// reproduce the "edit text tools messed up" artifacts in the REAL UI flow:
// locate outlines → click line → in-place editor → commit (cover + text).
// Run: node scripts/make-textedit-legal-fixture.mjs
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'fs';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.TimesRoman);
const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
const italic = await doc.embedFont(StandardFonts.TimesRomanItalic);

const p1 = doc.addPage([595, 842]); // A4, like the user's agreement
const W = 595, M = 64, RIGHT = W - M;
let y = 780;

const para = (text, size = 10, f = font, indent = 0, justifyWordGap = true) => {
  // crude greedy wrap at ~462pt measure
  const words = text.split(' ');
  let line = '';
  const lines = [];
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (f.widthOfTextAtSize(t, size) > RIGHT - M - indent && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  for (const ln of lines) {
    // justify: stretch word gaps to full measure except last line
    let x = M + indent;
    if (justifyWordGap && ln !== lines[lines.length - 1] && ln.includes(' ')) {
      const wl = ln.split(' ');
      const textW = wl.reduce((s, w) => s + f.widthOfTextAtSize(w, size), 0);
      const gap = (RIGHT - M - indent - textW) / (wl.length - 1);
      for (const w of wl) {
        p1.drawText(w, { x, y, size, font: f, color: rgb(0.05, 0.05, 0.05) });
        x += f.widthOfTextAtSize(w, size) + gap;
      }
    } else {
      p1.drawText(ln, { x, y, size, font: f, color: rgb(0.05, 0.05, 0.05) });
    }
    y -= size * 1.35; // tight leading like the SSA doc
  }
};

p1.drawText('SHARE SUBSCRIPTION AGREEMENT', { x: 222, y, size: 12, font: bold, color: rgb(0.05, 0.05, 0.05) });
y -= 22;
para('This SHARE SUBSCRIPTION AGREEMENT (this "Agreement") is made at Hyderabad, India on 30 October 2026 ("Execution Date") by and between:', 10);
y -= 4;
para('(1) QUCEV TECHNOLOGIES PRIVATE LIMITED, a company incorporated under the provisions of the Companies Act, 2013, having CIN U343001TG2022PTC164663 and having its registered office at #Unit No 801, 8th Floor, Vasilishav Cyambol, Financial District, Hyderabad, Nanakramguda, Telangana, 500032, India (hereinafter referred to as the "Company", which expression shall, unless it be repugnant to the context or meaning thereof, be deemed to include its successors and permitted assigns) of the FIRST PART;', 10);
y -= 10;
p1.drawText('AND', { x: 289, y, size: 10, font: bold, color: rgb(0.05, 0.05, 0.05) });
y -= 14;
para('(2) SHARE SUBSCRIPTION AGREEMENT, a alternative investment fund registered with the SEBI under the provisions of the SEBI (Alternative Investment Funds) Regulations, 2012, acting through its Trustee, Axis Trustee Services Limited and having its office at Axis House, P B Marg, Worli, Mumbai - 400025, Maharashtra, India and registered by its Investment Manager, Stride Fund Advisors LLP, a limited liability partnership registered under the Limited Liability Partnership Act, 2008 and having its registered office at E-1/3/29, 1st Floor, Harsha Bhawan, Connaught Place, New Delhi - 110001 (hereinafter referred to as "Investor", which expression shall, unless it be repugnant to the context or meaning thereof, be deemed to mean and include its Affiliates, successors and assigns) of the SECOND PART.', 10);
y -= 10;
para('The Company and the Investor are hereinafter collectively referred to as the "Parties" and individually as a "Party" and the Paragraphs below set out the terms agreed between them.', 10);

const bytes = await doc.save();
writeFileSync(new URL('../public/test-textedit-legal.pdf', import.meta.url), bytes);
console.log('Created public/test-textedit-legal.pdf', bytes.length, 'bytes');
