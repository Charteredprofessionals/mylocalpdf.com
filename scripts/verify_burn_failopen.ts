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
 */
import { PDFDocument, StandardFonts, PDFName, PDFRawStream, PDFArray, decodePDFRawStream, rgb } from 'pdf-lib';
import { exportModifiedPdf, collectTextEditedPages } from '../src/engine/pdfExporter';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out: string[] = [];
  for (const page of doc.getPages()) {
    // pdf-lib writes text ops as HEX strings (<4544...> = "ED..."). Pull the
    // decoded content stream(s) and decode every <hex> and (literal) string.
    let text = '';
    const contents = doc.context.lookup(page.node.get(PDFName.of('Contents')));
    const members: unknown[] = contents instanceof PDFArray ? contents.asArray() : [contents];
    for (const m of members) {
      const stream = doc.context.lookup(m);
      if (stream instanceof PDFRawStream) {
        text += new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      }
    }
    const decoded = [
      ...[...text.matchAll(/<([0-9A-Fa-f]+)>/g)].map((h) =>
        (h[1].match(/.{2}/g) ?? []).map((b) => String.fromCharCode(parseInt(b, 16))).join(''),
      ),
      ...[...text.matchAll(/\(((?:\\.|[^\\()])*)\)/g)].map((m) => m[1]),
    ].join(' ');
    out.push(decoded);
  }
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
  check('B2b original page-1 text intact (vector fallback)', texts[0]?.includes('EDITME-ORIGINAL-ALPHA-42') === true);
  check('B2c replacement text drawn (vector form)', texts[0]?.includes('EDITED-REPLACEMENT-XYZ') === true);
  check('B2d control page intact', texts[1]?.includes('KEEPME-OMEGA-77') === true);
}

// B3 — unflagged export identical behavior
const bytes3 = await exportModifiedPdf({ fileName: 'fixture.pdf', sourceBytes, pages, annotations: [] });
const texts3 = await pageTexts(bytes3);
check('B3 no-flag export: both texts extractable', texts3[0]?.includes('EDITME-ORIGINAL-ALPHA-42') === true && texts3[1]?.includes('KEEPME-OMEGA-77') === true);

console.log(failures === 0 ? '\nALL CHECKS PASS' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
