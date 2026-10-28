// Fixture generator for Tasks 25/26 (run: bun scripts/make_fixtures_task24_26.ts)
// public/test-annot.pdf  — page text + Square /Annot (AP stream) + FreeText /Annot
//                          (AP stream with Helvetica text) + Link annot (must survive)
//                          + an AcroForm text field
// public/test-image.pdf  — page text + embedded red JPEG drawn via cm placement
import { PDFDocument, StandardFonts, PDFName, PDFString, PDFRawStream, PDFArray } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'fs';

const A = (n: number) => Math.round(n * 100) / 100;

async function makeAnnotFixture(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Flatten fixture page', { x: 72, y: 770, size: 16, font });

  const helvRef = doc.context.register(
    doc.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }),
  );

  const mkAp = (w: number, h: number, content: string, withFont = false) =>
    doc.context.register(
      PDFRawStream.of(
        doc.context.obj({
          Type: 'XObject',
          Subtype: 'Form',
          BBox: doc.context.obj([0, 0, w, h]),
          ...(withFont ? { Resources: doc.context.obj({ Font: doc.context.obj({ Helv: helvRef }) }) } : {}),
          Length: content.length,
        }),
        new TextEncoder().encode(content),
      ),
    );

  // Square annotation — yellow-filled appearance
  const squareAp = mkAp(200, 100, '1 0.85 0 rg\n0 0 200 100 re f\n0 0 0 RG 2 w 0 0 200 100 re S\n');
  const square = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Square',
    Rect: doc.context.obj([100, 500, 300, 600]),
    F: 4,
    Border: doc.context.obj([0, 0, 1]),
    AP: doc.context.obj({ N: squareAp }),
  });
  page.node.addAnnot(doc.context.register(square));

  // FreeText annotation — Helvetica text inside the appearance
  const ftAp = mkAp(300, 50, 'BT\n/Helv 18 Tf\n0 g\n10 20 Td\n(FLATTENED FREETEXT) Tj\nET\n', true);
  const freetext = doc.context.obj({
    Type: 'Annot',
    Subtype: 'FreeText',
    Rect: doc.context.obj([100, 650, 400, 700]),
    F: 4,
    AP: doc.context.obj({ N: ftAp }),
  });
  page.node.addAnnot(doc.context.register(freetext));

  // Link annotation — must STAY interactive after flattening
  const link = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: doc.context.obj([72, 90, 220, 110]),
    Border: doc.context.obj([0, 0, 0]),
    F: 4,
    A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/') },
  });
  page.node.addAnnot(doc.context.register(link));

  // AcroForm text field — burned by form.flatten()
  const form = doc.getForm();
  const field = form.createTextField('sig1');
  field.setText('FIELDVALUE42');
  field.addToPage(page, { x: 72, y: 400, width: 220, height: 30 });

  return doc.save({ useObjectStreams: false });
}

async function makeImageFixture(redJpg: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Image replacement fixture', { x: 72, y: 720, size: 16, font });
  const img = await doc.embedJpg(redJpg);
  // cm placement: 240x180 at (100, 300) in user space (pdf-lib maps y for us)
  page.drawImage(img, { x: 100, y: 300, width: 240, height: 180 });
  void A; void PDFArray; void PDFName;
  return doc.save({ useObjectStreams: false });
}

const red = readFileSync('scripts/fixtures/red.jpg');
writeFileSync('public/test-annot.pdf', await makeAnnotFixture());
writeFileSync('public/test-image.pdf', await makeImageFixture(new Uint8Array(red)));
console.log('fixtures written: public/test-annot.pdf, public/test-image.pdf');
