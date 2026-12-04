// Empirical verification: src/engine/geometry.ts display→user mapping vs
// pdf.js getViewport().convertToPdfPoint — all rotations × origin cases.
// Run: bun scripts/check_viewport_mapping.mjs
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, degrees } from 'pdf-lib';
import { displayPointToUser, displayRectToUser } from '../src/engine/geometry';

async function makePdf(viewBox: number[] | null, rotate: number) {
  const d = await PDFDocument.create();
  const p = d.addPage([612, 792]);
  if (viewBox) p.setCropBox(viewBox[0], viewBox[1], viewBox[2], viewBox[3]);
  if (rotate) p.setRotation(degrees(rotate));
  const bytes = await d.save();
  const doc = await pdfjsLib.getDocument({ data: bytes as unknown as ArrayBuffer }).promise;
  return doc.getPage(1);
}

let fail = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

const cases: Array<{ label: string; viewBox: number[] | null; rotate: number; probes: [number, number][] }> = [
  { label: 'origin0 rot0', viewBox: null, rotate: 0, probes: [[100, 200], [50, 50]] },
  { label: 'origin0 rot90', viewBox: null, rotate: 90, probes: [[100, 200], [50, 50]] },
  { label: 'origin0 rot180', viewBox: null, rotate: 180, probes: [[100, 200], [50, 50]] },
  { label: 'origin0 rot270', viewBox: null, rotate: 270, probes: [[100, 200], [50, 50]] },
  { label: 'cropY396 rot0', viewBox: [0, 396, 612, 792], rotate: 0, probes: [[50, 50]] },
  { label: 'cropY396 rot90', viewBox: [0, 396, 612, 792], rotate: 90, probes: [[50, 50]] },
  { label: 'cropY396 rot180', viewBox: [0, 396, 612, 792], rotate: 180, probes: [[50, 50]] },
  { label: 'cropY396 rot270', viewBox: [0, 396, 612, 792], rotate: 270, probes: [[50, 50]] },
  { label: 'offsetXY rot0', viewBox: [30, 20, 642, 812], rotate: 0, probes: [[50, 50]] },
  { label: 'offsetXY rot180', viewBox: [30, 20, 642, 812], rotate: 180, probes: [[50, 50]] },
];

console.log('A3 geometry mapping vs pdf.js ground truth:');
for (const c of cases) {
  const page = await makePdf(c.viewBox, c.rotate);
  const vp = page.getViewport({ scale: 1 });
  const view = page.view;
  const W = Math.ceil(view[2] - view[0]);
  const H = Math.ceil(view[3] - view[1]);
  const rot = (((page.rotate % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const vx = view[0];
  const vy = view[1];
  for (const [xd, yd] of c.probes) {
    const [ux, uy] = vp.convertToPdfPoint(xd, yd);
    const m = displayPointToUser(xd, yd, W, H, rot, vx, vy);
    check(
      `${c.label} point(${xd},${yd})`,
      Math.abs(m.x - ux) < 0.01 && Math.abs(m.y - uy) < 0.01,
      `pdf.js=(${ux.toFixed(2)},${uy.toFixed(2)}) ours=(${m.x.toFixed(2)},${m.y.toFixed(2)})`,
    );
  }
  // rect: display rect 100×50 at (40,60) — verify corners against pdf.js
  const r = displayRectToUser(40, 60, 100, 50, W, H, rot, vx, vy);
  const c1 = vp.convertToPdfPoint(40, 60);
  const c2 = vp.convertToPdfPoint(140, 110);
  const rx = Math.min(c1[0], c2[0]);
  const ry = Math.min(c1[1], c2[1]);
  const rw = Math.abs(c2[0] - c1[0]);
  const rh = Math.abs(c2[1] - c1[1]);
  check(
    `${c.label} rect(40,60,100,50)`,
    Math.abs(r.x - rx) < 0.01 && Math.abs(r.y - ry) < 0.01 && Math.abs(r.width - rw) < 0.01 && Math.abs(r.height - rh) < 0.01,
    `pdf.js=(${rx.toFixed(2)},${ry.toFixed(2)},${rw.toFixed(2)},${rh.toFixed(2)}) ours=(${r.x.toFixed(2)},${r.y.toFixed(2)},${r.width.toFixed(2)},${r.height.toFixed(2)})`,
  );
}
console.log(fail === 0 ? 'ALL MAPPING CHECKS PASSED' : `${fail} CHECKS FAILED`);
process.exit(fail === 0 ? 0 : 1);
