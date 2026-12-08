// Generate the browser-E2E fixture for the DSC modal (Task 75):
// a 2-page MCA-style form with exactly ONE pre-placed unsigned signature
// field on page 2 (tests the modal's single-field preselection path), plus
// the openssl test identity served locally for the modal's .p12 input.
// Output: public/qa-dsc-form.pdf, public/qa-dsc-identity.p12
// (qa fixtures are never tracked — push allowlist drops them).
import { PDFDocument, PDFName, PDFArray, PDFNumber, PDFString } from 'pdf-lib';
import fs from 'node:fs';

(async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont('Helvetica');
  const pages = [];
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([595, 842]);
    pages.push(page);
    page.drawText(i === 0 ? 'ADT-1 style form — page 1 (particulars)' : 'Declaration — to be digitally signed by', {
      x: 50,
      y: i === 0 ? 780 : 700,
      size: 12,
      font,
    });
  }
  pages[1].drawText('I am authorised by the Board of Directors of the Company', { x: 50, y: 660, size: 9, font });

  const context = doc.context;
  const acro = context.obj({ Fields: context.obj([]) });
  doc.catalog.set(PDFName.of('AcroForm'), context.register(acro));
  const dict = context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Widget'),
    FT: PDFName.of('Sig'),
    T: PDFString.of('sigfield2_07838737'),
    Rect: context.obj([PDFNumber.of(340), PDFNumber.of(700), PDFNumber.of(545), PDFNumber.of(764)]),
    P: pages[1].ref,
    F: PDFNumber.of(132),
  });
  const ref = context.register(dict);
  const annots = pages[1].node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (annots) annots.push(ref);
  else pages[1].node.set(PDFName.of('Annots'), context.obj([ref]));
  acro.lookup(PDFName.of('Fields'), PDFArray).push(ref);

  const bytes = await doc.save({ useObjectStreams: false });
  fs.writeFileSync('public/qa-dsc-form.pdf', bytes);
  fs.copyFileSync('/tmp/signtest/test-3des.p12', 'public/qa-dsc-identity.p12');
  console.log('fixtures written:', bytes.length, 'bytes form');
})();
