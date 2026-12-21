/**
 * Task 37 regression harness — text-edit BURN pass, fail-open contract.
 * Run: bun scripts/verify_burn_failopen.ts
 *
 * The browser E2E (e2e_burn_textedit.sh) verifies the burn itself (needs a
 * real canvas). This harness verifies what bun CAN reach deterministically:
 *
 *   B1  collectTextEditedPages detects flagged pairs (both halves) and
 *       ignores unflagged annotations / erase-only covers included
 *   B2  exportModifiedPdf with flagged annotations in a NON-BROWSER env
 *       (no canvas → pdf.js render fails) FAILS OPEN: export still succeeds
 *       and falls back to the full-vector form — both original texts AND the
 *       replacement text extractable, page count preserved
 *   B3  the same export with NO flagged annotations produces identical
 *       extractable text (no behavioral change for regular saves)
 *   B4  burn dpi/quality clamp guardrails (Task 38 settings plumbing)
 *   B5  custom burn options ride the same fail-open path (no new failure modes)
 */
import { PDFDocument, StandardFonts, PDFName, PDFRawStream, PDFArray, decodePDFRawStream, rgb } from 'pdf-lib';
import { exportModifiedPdf } from '../src/engine/exportOps';
import { collectTextEditedPages, resolveBurnDpi, resolveBurnQuality } from '../src/engine/pdfExporter';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

// Task 89 — text annotations now fetch metric-compatible TTFs from /fonts/;
// serve them from disk so the export path runs headlessly (the harness could
// not even load before this batch — see the repaired exportModifiedPdf import).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const realFetch = globalThis.fetch.bind(globalThis);
(globalThis as unknown as { fetch: typeof fetch }).fetch = (async (url: unknown, init?: unknown) => {
  const s = String(url);
  if (s.startsWith('/fonts/')) {
    const p = join('public', s);
    if (!existsSync(p)) return new Response('not found', { status: 404 });
    return new Response(readFileSync(p), { status: 200 });
  }
  return realFetch(s as string, init as RequestInit | undefined);
}) as typeof fetch;

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  // Task 89 — replacement text now draws through embedded CID-keyed Type0
  // subsets (fontkit), so naive latin1 <hex> stream scanning cannot decode it
  // (glyphs map to CIDs via the ToUnicode CMap). Extract with the SAME engine
  // the app's search uses: pdf.js getTextContent.
  const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  const out: string[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const tc = await page.getTextContent();
    out.push(tc.items.map((it) => ('str' in it ? it.str : '')).join(''));
  }
  await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.(); // bun interop: not always exposed
  return out;
}

async function buildFixture(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  p1.drawText('EDITME-ORIGINAL-ALPHA-42', { x: 72, y: 700, size: 18, font, color: rgb(0, 0, 0) });
  const p2 = doc.addPage([612, 792]);
  p2.drawText('KEEPME-OMEGA-77 control page', { x: 72, y: 700, size: 16, font, color: rgb(0, 0, 0) });
  return doc.save();
}

const sourceBytes = await buildFixture();
const pages = [
  { index: 0, originalIndex: 0, width: 612, height: 792, baseRotation: 0 as const, rotation: 0 as const, isBlank: false },
  { index: 1, originalIndex: 1, width: 612, height: 792, baseRotation: 0 as const, rotation: 0 as const, isBlank: false },
];

console.log('BURN TEXT-EDIT FAIL-OPEN HARNESS (bun, no canvas)');

// B1 — detection
const flagged = collectTextEditedPages([
  { id: 'a', type: 'whiteout', origin: 'textedit', pageIndex: 0, x: 0, y: 0, width: 10, height: 10 } as never,
  { id: 'b', type: 'text', origin: 'textedit', pageIndex: 0, x: 0, y: 0, width: 10, height: 10, text: 'x', fontSize: 10, fontFamily: 'inter', color: '#000', bold: false, italic: false, align: 'left' } as never,
  { id: 'c', type: 'whiteout', pageIndex: 1, x: 0, y: 0, width: 10, height: 10 } as never,
] as never);
check('B1 flags the edited page (either half suffices)', flagged.size === 1 && flagged.has(0), JSON.stringify([...flagged]));

// B2 — flagged export in a canvas-less env must fail OPEN to vector
let bytes2: Uint8Array | null = null;
let burnFellBack = false;
try {
  bytes2 = await exportModifiedPdf({
    fileName: 'fixture.pdf',
    sourceBytes,
    pages,
    annotations: [
      { id: 'cov', type: 'whiteout', origin: 'textedit', pageIndex: 0, x: 60, y: 74, width: 300, height: 26, fill: '#ffffff' },
      { id: 'rep', type: 'text', origin: 'textedit', pageIndex: 0, x: 72, y: 77, width: 300, height: 29, text: 'EDITED-REPLACEMENT-XYZ', fontSize: 18, fontFamily: 'inter', color: '#111111', bold: false, italic: false, align: 'left' },
    ] as never,
  });
  burnFellBack = true;
} catch (error) {
  console.log(`  (export threw: ${error instanceof Error ? error.message : error})`);
}
check('B2 export succeeds without canvas (fail-open)', burnFellBack && !!bytes2);
if (bytes2) {
  const texts = await pageTexts(bytes2);
  check('B2a page count preserved', texts.length === 2, `pages=${texts.length}`);
  // Task 42 anti-ghost contract (this harness predated it): PHASE A excises
  // the ORIGINAL show-text operators under every Edit-Text cover BEFORE the
  // replacement is drawn — including on the vector fail-open path — so the
  // original glyphs are NOT extractable anymore (verify_textedit_excision
  // 26/26 owns the excision contract; this harness only asserts the outcome).
  check('B2b original text excised under cover (anti-ghost, Task 42)', texts[0]?.includes('EDITME-ORIGINAL-ALPHA-42') === false);
  check('B2c replacement text drawn (vector form)', texts[0]?.includes('EDITED-REPLACEMENT-XYZ') === true);
  check('B2d control page intact', texts[1]?.includes('KEEPME-OMEGA-77') === true);
}

// B3 — unflagged export identical behavior
const bytes3 = await exportModifiedPdf({ fileName: 'fixture.pdf', sourceBytes, pages, annotations: [] });
const texts3 = await pageTexts(bytes3);
check('B3 no-flag export: both texts extractable', texts3[0]?.includes('EDITME-ORIGINAL-ALPHA-42') === true && texts3[1]?.includes('KEEPME-OMEGA-77') === true);

// B4 — burn dpi/quality clamps (Task 38: settings plumbing guardrails)
check('B4a dpi default on absent/invalid', resolveBurnDpi(undefined) === 200 && resolveBurnDpi(Number.NaN) === 200 && resolveBurnDpi(Number.POSITIVE_INFINITY) === 200);
check('B4b dpi clamped 96..400 (rounded)', resolveBurnDpi(30) === 96 && resolveBurnDpi(9999) === 400 && resolveBurnDpi(299.6) === 300);
check('B4c quality default on absent/invalid', resolveBurnQuality(undefined) === 0.92 && resolveBurnQuality(Number.NaN) === 0.92);
check('B4d quality clamped 0.4..1', resolveBurnQuality(0.1) === 0.4 && resolveBurnQuality(1.5) === 1 && resolveBurnQuality(0.6) === 0.6);

// B5 — flagged export HONORS custom burn options in its input contract: the
// options must not break/redirect the fail-open path (canvas-less env → same
// vector fallback as B2, proving option handling sits inside the try block).
const bytes5 = await exportModifiedPdf({
  fileName: 'fixture.pdf',
  sourceBytes,
  pages,
  annotations: [
    { id: 'cov', type: 'whiteout', origin: 'textedit', pageIndex: 0, x: 60, y: 74, width: 300, height: 26, fill: '#ffffff' },
    { id: 'rep', type: 'text', origin: 'textedit', pageIndex: 0, x: 72, y: 77, width: 300, height: 29, text: 'EDITED-REPLACEMENT-XYZ', fontSize: 18, fontFamily: 'inter', color: '#111111', bold: false, italic: false, align: 'left' },
  ] as never,
  burnDpi: 9999,
  burnJpegQuality: 0.1,
});
const texts5 = await pageTexts(bytes5);
// Task 42 contract: same excision outcome as B2 (custom options change nothing).
check('B5 custom burn options fail open identically', texts5.length === 2 && texts5[0]?.includes('EDITME-ORIGINAL-ALPHA-42') === false && texts5[0]?.includes('EDITED-REPLACEMENT-XYZ') === true);

console.log(failures === 0 ? '\nALL CHECKS PASS' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
