// Empirical calibration of PDF text-advance semantics against pdf.js.
// Builds minimal PDFs with known operators, measures via getTextContent,
// and prints the numbers from which the exact formulas are derived.
import { PDFDocument, StandardFonts, PDFName, PDFRawStream, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

async function extract(bytes) {
  const doc = await getDocument({ data: bytes.slice(), useSystemFonts: false, isEvalSupported: false }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  return tc.items.map((it) => ({ str: it.str, width: Math.round((it.width || 0) * 1000) / 1000, height: Math.round((it.height || 0) * 1000) / 1000, transform: (it.transform || []).map((v) => Math.round(v * 10000) / 10000) }));
}

// Build a one-page PDF with the given extra content appended after a BT block,
// using Standard Helvetica (no /Widths in the font dict — metrics come from the app).
async function build(extra) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 200]);
  page.drawText('x', { x: 10, y: 10, size: 8, font }); // ensure a content stream exists
  const base = `BT /${font.name} 24 Tf 1 0 0 1 50 100 Td ${extra} ET`;
  const bytes = await doc.save();
  // splice: replace page content stream with `base`
  const loaded = await PDFDocument.load(bytes);
  const node = loaded.getPage(0).node;
  const contents = node.Contents();
  const ref = contents instanceof PDFArray ? contents.get(0) : contents;
  const stream = loaded.context.lookup(ref);
  const dec = decodePDFRawStream(stream).decode();
  const text = new TextDecoder('latin1').decode(dec);
  const replaced = text.replace(/BT[\s\S]*?ET/, base);
  const newStream = PDFRawStream.of(
    loaded.context.obj({ Length: replaced.length }),
    new Uint8Array([...replaced].map((c) => c.charCodeAt(0))),
  );
  node.set(PDFName.of('Contents'), loaded.context.register(newStream));
  return { bytes: await loaded.save(), base };
}

async function run(label, extra) {
  const { bytes, base } = await build(extra);
  try {
    const items = await extract(bytes);
    console.log(`\n== ${label}\n   ops: ${extra}\n   out: ${JSON.stringify(items)}`);
  } catch (e) {
    console.log(`\n== ${label}\n   ERROR ${e.message}`);
  }
}

// Expected glyph widths (Helvetica): A=667, B=667, space=278, W=944, i=222
await run('plain Tj', `(AB) Tj`);
await run('Tz 50 then Tj', `50 Tz (AB) Tj`);
await run('Tc 10 then Tj', `10 Tc (AB) Tj`);
await run('Tw 20 + (A B) Tj', `20 Tw (A B) Tj`);
await run('TJ with kern', `[(A) -300 (B)] TJ`);
await run('TJ pos kern', `[(A) 500 (B)] TJ`);
await run('Tz 50 + TJ kern', `50 Tz [(A) -300 (B)] TJ`);
await run('rotated Tm 90deg', `0 1 -1 0 50 100 Tm (AB) Tj`);
await run('Tc with Tz', `50 Tz 10 Tc (AB) Tj`);
await run('fullkill flow', `(X) Tj (AB) Tj (Y) Tj`);
await run('fontsize via two Tf', `12 Tf (AB) Tj 24 Tf (CD) Tj`);
await run('Td relative', `(A) Tj 30 0 Td (B) Tj`);
await run('Ts rise', `5 Ts (A) Tj`);
await run('quote op', `(A) Tj 10 TL (B) '`);
await run('cm scale then text', `q 2 0 0 1 0 0 cm (AB) Tj Q`);
console.log('\nExpected widths: A=16.008? (0.667*24) — see raw numbers above');
