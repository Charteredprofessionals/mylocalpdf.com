/**
 * Task 56 fixtures — Acrobat-grade embedded-file documents built with pdf-lib
 * low-level primitives. Output: /tmp/task56-fixtures/*.pdf
 *
 *   attachments-kids.pdf   — name tree with TWO /Kids levels (root has NO
 *                            /Names of its own): 'B-report.txt' + 'A-notes.txt'
 *                            in leaf 1, 'C-image.png' in leaf 2
 *   attachments-fonly.pdf  — one Filespec carrying ONLY /F (no /UF):
 *                            'fonly-notes.txt' — the PDFDocEncoding read path
 *   signed-byterange.pdf   — a /Sig dict with /ByteRange + /Contents (no real
 *                            PKCS#7 — enough for the signature guard)
 *   plain.pdf              — no attachments, no signature (control)
 *   twopages.pdf           — two pages (export-rebuild carry-through probe)
 */
import { PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = '/tmp/task56-fixtures';
mkdirSync(OUT, { recursive: true });

function txtBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

async function build(
  name: string,
  decorate: (doc: PDFDocument) => void,
  pages = 1,
): Promise<void> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([220, 220]);
  decorate(doc);
  const bytes = await doc.save({ useObjectStreams: false }); // fixtures stay plain
  writeFileSync(`${OUT}/${name}`, bytes);
  console.log(`built ${OUT}/${name} (${bytes.byteLength} bytes)`);
}

/** One EmbeddedFile + Filespec pair registered into the doc context. */
function addFilespec(
  doc: PDFDocument,
  opts: { name: string; text: string; withUf?: boolean; subtype?: string },
) {
  const ctx = doc.context;
  const params = ctx.obj({
    Size: opts.text.length,
    CreationDate: PDFString.of('D:20261105102233+08\'00\''),
    ModDate: PDFString.of('D:20261108184510+08\'00\''),
  });
  const streamDict: Record<string, unknown> = {
    Type: 'EmbeddedFile',
    Params: params,
  };
  if (opts.subtype) streamDict.Subtype = PDFName.of(opts.subtype);
  const streamRef = ctx.register(PDFRawStream.of(ctx.obj(streamDict), txtBytes(opts.text)));
  const specDict: Record<string, unknown> = {
    Type: 'Filespec',
    F: PDFString.of(opts.name),
    ...(opts.withUf === false ? {} : { UF: PDFHexString.fromText(opts.name) }),
    EF: { F: streamRef, UF: streamRef },
  };
  return { specRef: ctx.register(ctx.obj(specDict)) };
}

function setEmbeddedFilesTree(doc: PDFDocument, tree: unknown): void {
  doc.catalog.set(PDFName.of('Names'), doc.context.obj({ EmbeddedFiles: tree }));
}

await build('attachments-kids.pdf', (doc) => {
  const ctx = doc.context;
  const b = addFilespec(doc, { name: 'B-report.txt', text: 'B file payload', subtype: 'text#2Fplain' });
  const a = addFilespec(doc, { name: 'A-notes.txt', text: 'A file payload' });
  const c = addFilespec(doc, { name: 'C-image.png', text: 'fakepng', subtype: 'application#2Fpdf' });
  const leaf1Ref = ctx.register(ctx.obj({
    Names: ctx.obj([
      PDFHexString.fromText('B-report.txt'), b.specRef,
      PDFHexString.fromText('A-notes.txt'), a.specRef,
    ]),
  }));
  const leaf2Ref = ctx.register(ctx.obj({
    Names: ctx.obj([PDFHexString.fromText('C-image.png'), c.specRef]),
  }));
  setEmbeddedFilesTree(doc, ctx.obj({ Kids: ctx.obj([leaf1Ref, leaf2Ref]) }));
});

await build('attachments-fonly.pdf', (doc) => {
  const f = addFilespec(doc, { name: 'fonly-notes.txt', text: 'F-only payload', withUf: false });
  setEmbeddedFilesTree(doc, doc.context.obj({
    Names: doc.context.obj([PDFHexString.fromText('fonly-notes.txt'), f.specRef]),
  }));
});

await build('signed-byterange.pdf', (doc) => {
  doc.context.register(doc.context.obj({
    Type: 'Sig',
    ByteRange: doc.context.obj([0, 120, 240, 120]),
    Contents: PDFHexString.of('31323334'),
    Reason: PDFString.of('fixture'),
  }));
});

await build('plain.pdf', () => {});

await build('twopages.pdf', () => {}, 2);

console.log('fixtures ready');
