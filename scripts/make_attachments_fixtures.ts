// Task 56 E2E fixtures — run: bun run scripts/make_attachments_fixtures.ts
// 1. public/att-fixture.pdf   — flat /EmbeddedFiles tree with 2 files
//    (notes.txt with /Desc + data.json), exercised for hydration/delete/rename.
// 2. public/sig-fixture.pdf   — AcroForm /FT /Sig field whose /V carries a
//    /ByteRange (the digital-signature gate trigger).
import { PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from 'pdf-lib';

const enc = new TextEncoder();

async function makeAttachmentFixture(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]);
  const ctx = doc.context;

  const embed = (name: string, data: Uint8Array, desc?: string) => {
    const streamRef = ctx.nextRef();
    ctx.assign(
      streamRef,
      PDFRawStream.of(
        ctx.obj({ Type: 'EmbeddedFile', Params: ctx.obj({ Size: data.length }) }),
        data,
      ),
    );
    const specRef = ctx.nextRef();
    ctx.assign(
      specRef,
      ctx.obj({
        Type: 'Filespec',
        F: PDFString.of(name),
        UF: PDFHexString.fromText(name),
        ...(desc ? { Desc: PDFString.of(desc) } : {}),
        EF: ctx.obj({ F: streamRef, UF: streamRef }),
      }),
    );
    return specRef;
  };

  const sp1 = embed('notes.txt', enc.encode('attachment fixture notes\nline two'), 'Fixture notes file');
  const sp2 = embed('data.json', enc.encode('{"fixture":true,"n":2}'));
  const namesDict = ctx.obj({});
  namesDict.set(
    PDFName.of('EmbeddedFiles'),
    ctx.obj({ Names: ctx.obj([PDFString.of('data.json'), sp2, PDFString.of('notes.txt'), sp1]) }),
  );
  doc.catalog.set(PDFName.of('Names'), namesDict);
  return doc.save();
}

async function makeSignatureFixture(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]);
  const ctx = doc.context;
  // Unsigned-but-structured signature field: /FT /Sig, /V with /ByteRange —
  // exactly the structure hasDigitalSignatures() gates on.
  const sigFieldRef = ctx.nextRef();
  ctx.assign(
    sigFieldRef,
    ctx.obj({
      FT: PDFName.of('Sig'),
      T: PDFString.of('Signature1'),
      V: ctx.obj({ ByteRange: ctx.obj([0, 100, 200, 100]) }),
    }),
  );
  doc.catalog.set(
    PDFName.of('AcroForm'),
    ctx.obj({ Fields: ctx.obj([sigFieldRef]), SigFlags: ctx.obj(3) }),
  );
  return doc.save();
}

const a = await makeAttachmentFixture();
const s = await makeSignatureFixture();
await Bun.write('public/att-fixture.pdf', a);
await Bun.write('public/sig-fixture.pdf', s);
console.log('att-fixture:', a.length, 'bytes | sig-fixture:', s.length, 'bytes');
