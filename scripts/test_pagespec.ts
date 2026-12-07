// Unit tests for the online2pdf-parity page-spec parser + blank-page extract.
// Run: bun scripts/test_pagespec.ts  (no build-config change — one-off harness)
import { parsePageSpec, applyPageSelection } from '../src/engine/pageSpec';
import { PDFDocument } from 'pdf-lib';
import { extractPagesBytes } from '../src/engine/pdfExporter';
import type { PageInfo } from '../src/state/types';

let pass = 0;
let fail = 0;
function eq(name: string, got: unknown, want: unknown): void {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) {
    pass++;
    console.log('PASS', name);
  } else {
    fail++;
    console.log('FAIL', name, 'got', g, 'want', w);
  }
}

const N = 10;

// basic lists & ranges
eq('plain list', parsePageSpec('1,2,3,4', N), [0, 1, 2, 3]);
eq('range', parsePageSpec('1-4', N), [0, 1, 2, 3]);
eq('mixed (site example)', parsePageSpec('1-3, 6, 8-10', N), [0, 1, 2, 5, 7, 8, 9]);
eq('spaces tolerated', parsePageSpec(' 2 , 5 ', N), [1, 4]);

// open-ended / # / reverse
eq('open-ended 3-', parsePageSpec('3-', N), [2, 3, 4, 5, 6, 7, 8, 9]);
eq('3-# same as 3-', parsePageSpec('3-#', N), [2, 3, 4, 5, 6, 7, 8, 9]);
eq('reversed range 5-1', parsePageSpec('5-1', N), [4, 3, 2, 1, 0]);
eq('# = last page', parsePageSpec('#', N), [9]);
eq('#-1 = all reversed', parsePageSpec('#-1', N), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
eq('#-3', parsePageSpec('#-3', N), [9, 8, 7, 6, 5, 4, 3, 2]);
eq('5-# ascending to last', parsePageSpec('5-#', N), [4, 5, 6, 7, 8, 9]);

// step continuation
eq('odd 1,3...', parsePageSpec('1,3...', N), [0, 2, 4, 6, 8]);
eq('even 2,4...', parsePageSpec('2,4...', N), [1, 3, 5, 7, 9]);
eq('cycle 5,6,8...', parsePageSpec('5,6,8...', N), [4, 5, 7, 8]);
eq('range+... continues +1', parsePageSpec('1-3...', N), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
eq('even 2,4... n=9', parsePageSpec('2,4...', 9), [1, 3, 5, 7]);
eq('bare dots after list', parsePageSpec('1,3, ...', N), [0, 2, 4, 6, 8]);

// blanks
eq('blank 0', parsePageSpec('1,0,3', N), [0, -1, 2]);
eq('only blank', parsePageSpec('0', N), [-1]);
eq('blanks+dots', parsePageSpec('1,0,2,4...', N), [0, -1, 1, 3, 5, 7, 9]);

// edge cases
eq('out of range ignored', parsePageSpec('11,2', N), [1]);
eq('garbage ignored', parsePageSpec('abc,2,x-3', N), [1]);
eq('empty input', parsePageSpec('', N), []);
eq('empty doc', parsePageSpec('1-3', 0), []);
eq('single 5-5', parsePageSpec('5-5', N), [4]);
eq('duplicates kept in order', parsePageSpec('2,2', N), [1, 1]);
eq('order preserved not sorted', parsePageSpec('3,1', N), [2, 0]);
eq('n=1 basics', parsePageSpec('1', 1), [0]);
eq('n=1 reverse all', parsePageSpec('#-1', 1), [0]);
eq('clamped range 8-99', parsePageSpec('8-99', N), [7, 8, 9]);

// applyPageSelection
const infos: PageInfo[] = [
  { index: 0, originalIndex: 0, width: 612, height: 792, rotation: 0, baseRotation: 0, isBlank: false },
  { index: 1, originalIndex: 1, width: 500, height: 500, rotation: 0, baseRotation: 0, isBlank: false },
  { index: 2, originalIndex: 2, width: 400, height: 400, rotation: 0, baseRotation: 0, isBlank: false },
];
const sel = applyPageSelection(infos, [2, 0, -1]);
eq('selection reorder', sel.map((p) => p.originalIndex), [2, 0, -1]);
eq('blank sized from previous real', sel[2].width, 612);
eq('blank flagged', sel[2].isBlank, true);
eq('blank before any real → next real size', applyPageSelection(infos, [-1, 1])[0].width, 500);
eq('blank-only → first real page of doc', applyPageSelection(infos, [-1])[0].height, 792);
eq('blank-only, empty list → A4', applyPageSelection([], [-1])[0].height, 842);

// extractPagesBytes core: blanks + reverse + duplicates
const doc = await PDFDocument.create();
doc.addPage([612, 792]);
doc.addPage([500, 500]);
doc.addPage([400, 400]);
const bytes = await doc.save();

const out1 = await extractPagesBytes(bytes, [0, -1, 2]);
const d1 = await PDFDocument.load(out1);
eq('extract 1,blank,3 → 3 pages', d1.getPageCount(), 3);
eq('blank inherits previous size', [d1.getPage(1).getWidth(), d1.getPage(1).getHeight()], [612, 792]);

const out2 = await extractPagesBytes(bytes, [2, 1, 0]);
const d2 = await PDFDocument.load(out2);
eq('reversed extract order', [d2.getPage(0).getWidth(), d2.getPage(1).getWidth(), d2.getPage(2).getWidth()], [400, 500, 612]);

const out3 = await extractPagesBytes(bytes, [-1, 0]);
const d3 = await PDFDocument.load(out3);
eq('leading blank uses next real size', [d3.getPage(0).getWidth(), d3.getPage(0).getHeight()], [612, 792]);
eq('blank+page count', d3.getPageCount(), 2);

const out4 = await extractPagesBytes(bytes, [1, 1, 2]);
const d4 = await PDFDocument.load(out4);
eq('duplicate page = independent dicts', d4.getPageCount(), 3);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
