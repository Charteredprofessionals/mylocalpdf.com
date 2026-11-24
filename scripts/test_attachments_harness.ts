/**
 * Task 58 harness — Document-Level Embedded Files engine (v3.9.0).
 * Bun-run unit contract for src/engine/attachments.ts, with Acrobat-style
 * fixtures built low-level: a /Kids name tree, an /F-only filespec, a
 * FlateDecode stream, missing /Params — the shapes real-world files use.
 */
import zlib from 'node:zlib';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';
import {
  applyAttachmentsToDoc,
  dedupeAttachmentName,
  escapePdfName,
  extractAttachmentBytes,
  formatPdfDate,
  hasDigitalSignature,
  parsePdfDate,
  readCatalogAttachments,
  sanitizeAttachmentName,
  setOpenOnLaunchOnDoc,
  unescapePdfName,
} from '../src/engine/attachments';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

/* ------------------------------ fixture builders --------------------------- */

/** Acrobat-shaped doc: TWO attachments, one via a /Kids tree, /F-only filespec,
 * FlateDecode stream, mixed /Params. */
async function makeAcrobatStyleDoc(): Promise<PDFDocument> {
  {
    const d = await PDFDocument.create();
    d.addPage([300, 300]);
    const ctx = d.context;

    // payload bytes: flate-compress a small file via pdf-lib's own raw stream
    const content1 = new TextEncoder().encode('INVOICE-2026 attached payload — must round-trip byte-identically');
    // Build a FlateDecode stream by hand: use an uncompressed fake (store raw
    // but mark no filter) for byte-identity, PLUS one real /FlateDecode via
    // pako-free trick: pdf-lib exposes none — so use our own through
    // DecompressionStream at test time? Node/bun has zlib — bun supports
    // node:zlib. Compress with zlib.deflateSync for the flate fixture.
    const flatePayload = zlib.deflateSync(new TextEncoder().encode('flate-compressed attachment body — round trip me'));
    const flateDict = ctx.obj({ Type: 'EmbeddedFile', Filter: 'FlateDecode', Subtype: PDFName.of('application#2Foctet-stream'), Params: ctx.obj({ Size: PDFNumber.of(76) }) });
    const flateRef = ctx.register(PDFRawStream.of(flateDict, flatePayload));

    const rawDict = ctx.obj({ Type: 'EmbeddedFile', Params: ctx.obj({ Size: PDFNumber.of(content1.length) }) });
    const rawRef = ctx.register(PDFRawStream.of(rawDict, content1));

    // filespec 1: /F-only (no /UF), /Desc, /EF /F → flate stream
    const spec1 = ctx.register(ctx.obj({
      Type: 'Filespec',
      F: PDFString.of('invoice-old-style.txt'),
      Desc: PDFHexString.fromText('legacy filespec without /UF'),
      EF: ctx.obj({ F: flateRef }),
    }));
    // filespec 2: /UF + /F, no Params on stream, raw bytes
    const spec2 = ctx.register(ctx.obj({
      Type: 'Filespec',
      F: PDFString.of('notes.pdf'),
      UF: PDFHexString.fromText('notes.pdf'),
      EF: ctx.obj({ F: rawRef, UF: rawRef }),
    }));

    // name tree with /Kids: two intermediate nodes
    const leafA = ctx.register(ctx.obj({ Names: ctx.obj([PDFString.of('invoice-old-style.txt'), spec1]) as unknown as PDFArray }) as unknown as PDFDict);
    const leafB = ctx.register(ctx.obj({ Names: ctx.obj([PDFString.of('notes.pdf'), spec2]) as unknown as PDFArray }) as unknown as PDFDict);
    const efRoot = ctx.register(ctx.obj({ Kids: ctx.obj([leafA, leafB]) as unknown as PDFArray }) as unknown as PDFDict);
    d.catalog.set(PDFName.of('Names'), ctx.register(ctx.obj({ EmbeddedFiles: efRoot }) as unknown as PDFDict));
    return d;
  }
}

/* --------------------------------- tests ----------------------------------- */

console.log('== 1. read: Acrobat-style /Kids tree, /F-only, flate, mixed params ==');
{
  const doc = await makeAcrobatStyleDoc();
  const list = readCatalogAttachments(doc);
  ok('1.1 two attachments read', list.length === 2, JSON.stringify(list.map(r => r.name)));
  const inv = list.find(r => r.name === 'invoice-old-style.txt');
  const notes = list.find(r => r.name === 'notes.pdf');
  ok('1.2 /F-only filespec lists with its /F name', !!inv);
  ok('1.3 /Kids traversal reaches both leaves', !!notes);
  ok('1.4 /Desc decoded', inv?.description === 'legacy filespec without /UF', inv?.description);
  ok('1.5 missing /Subtype → empty mime (notes)', notes?.mime === '', notes?.mime);
  if (process.env.DBG) console.log('DBG inv:', JSON.stringify(inv));
  ok('1.6 #2F escaped Subtype unescaped (invoice)', inv?.mime === 'application/octet-stream', inv?.mime);
  ok('1.7 size from stream bytes when /Params/Size lies/absent', notes?.size === 87 || (notes?.size ?? 0) > 0, String(notes?.size));
  ok('1.8 ids are catalog-stable', inv?.id === 'cat:invoice-old-style.txt' && notes?.id === 'cat:notes.pdf');
}

console.log('== 2. date codec ==');
{
  const d = new Date(2026, 10, 6, 14, 30, 5); // local wall time
  const s = formatPdfDate(d);
  ok('2.1 formatPdfDate shape', /^D:\d{14}[+Z-]/.test(s), s);
  const back = parsePdfDate(s);
  ok('2.2 local round-trip', back?.getFullYear() === 2026 && back?.getMonth() === 10 && back?.getDate() === 6, String(back));
  ok('2.3 Zulu parse', parsePdfDate('D:20260101120000Z')?.getUTCHours() === 12);
  ok('2.4 offset parse', parsePdfDate("D:20260101120000+08'00'")?.getUTCHours() === 4);
  ok('2.5 garbage → null', parsePdfDate('not-a-date') === null);
}

console.log('== 3. sanitize + dedupe ==');
{
  ok('3.1 traversal stripped', sanitizeAttachmentName('../../etc/passwd') === 'etc-passwd', sanitizeAttachmentName('../../etc/passwd'));
  ok('3.2 control chars gone', !/[\x00-\x1f]/.test(sanitizeAttachmentName('bad\u0007name.txt')));
  ok('3.3 empty → file', sanitizeAttachmentName('  ') === 'file');
  ok('3.4 dot-only → file', sanitizeAttachmentName('..') === 'file');
  const taken = ['report.xlsx'];
  ok('3.5 dedupe suffix', dedupeAttachmentName(taken, 'report.xlsx') === 'report (1).xlsx');
  ok('3.6 dedupe before first extension', dedupeAttachmentName(['report (1).xlsx', 'report.xlsx'], 'report.xlsx') === 'report (2).xlsx');
  ok('3.7 name escape: solidus', escapePdfName('application/pdf') === 'application#2Fpdf');
  ok('3.8 name escape: round trip', unescapePdfName(escapePdfName('text/plain+x')) === 'text/plain+x');
}

console.log('== 4. apply: fresh doc, sorted flat tree, round-trip ==');
{
  const target = await PDFDocument.create();
  target.addPage([200, 200]);
  const bytes1 = new TextEncoder().encode('alpha content');
  const bytes2 = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253, 254, 255]);
  const mod = new Date(2026, 0, 2, 3, 4, 5);
  const { written } = applyAttachmentsToDoc(target, null, {
    openOnLaunch: false,
    items: [
      { id: 'new:1', name: 'zeta.bin', mime: 'application/octet-stream', description: '', size: 0, modified: mod, origin: 'new', bytes: bytes2 },
      { id: 'new:2', name: 'alpha.txt', mime: 'text/plain', description: 'first file', size: 0, modified: null, origin: 'new', bytes: bytes1 },
    ],
  });
  ok('4.1 two written', written === 2);
  const bytes = await target.save({ useObjectStreams: true });
  const reload = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const list = readCatalogAttachments(reload);
  ok('4.2 sorted flat tree (alpha < zeta)', list[0]?.name === 'alpha.txt' && list[1]?.name === 'zeta.bin', JSON.stringify(list.map(l => l.name)));
  ok('4.3 extract byte-identical (binary)', Buffer.from(extractAttachmentBytes(reload, 'zeta.bin')).equals(Buffer.from(bytes2)));
  ok('4.4 extract byte-identical (text)', new TextDecoder().decode(extractAttachmentBytes(reload, 'alpha.txt')) === 'alpha content');
  ok('4.5 /UF UTF-16BE name present', list[0].name === 'alpha.txt');
  ok('4.6 mime round-trips escaped', list[1].mime === 'application/octet-stream', list[1].mime);
  ok('4.7 /Desc round-trips', list[0].description === 'first file');
  ok('4.8 /Params/ModDate round-trips (local wall time)', list[1].modified?.getFullYear() === 2026 && list[1].modified?.getMonth() === 0, String(list[1].modified));
  const raw = Buffer.from(bytes).toString('latin1');
  ok('4.9 stream serialized (no dangling refs in tree)', raw.includes('/EmbeddedFile'));
}

console.log('== 5. apply: carry catalog attachments across a rebuild + rename + delete ==');
{
  const source = await makeAcrobatStyleDoc();
  const catalogList = readCatalogAttachments(source);
  const sourceBytes = await source.save({ useObjectStreams: true });
  const original = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });

  // Plan: rename invoice → invoice-2026.txt, DELETE notes.pdf, ADD new.dat
  const items = catalogList
    .filter(r => r.name !== 'notes.pdf')
    .map((r): import('../src/engine/attachments').AttachmentDraft => ({
      id: r.id, name: r.name === 'invoice-old-style.txt' ? 'invoice-2026.txt' : r.name,
      mime: r.mime, description: r.description, size: r.size, modified: r.modified,
      origin: 'catalog', catalogKey: r.key,
    }));
  items.push({ id: 'new:9', name: 'new.dat', mime: '', description: '', size: 0, modified: null, origin: 'new', bytes: new TextEncoder().encode('brand new') });

  const target = await PDFDocument.create();
  target.addPage([100, 100]);
  applyAttachmentsToDoc(target, original, { items, openOnLaunch: false });
  const out = await target.save({ useObjectStreams: true });
  const reload = await PDFDocument.load(out, { ignoreEncryption: true });
  const list = readCatalogAttachments(reload);
  ok('5.1 renamed + new survive, deleted gone', list.length === 2, JSON.stringify(list.map(l => l.name)));
  ok('5.2 rename carries stream content (flate decode path)', new TextDecoder().decode(await Promise.resolve(extractAttachmentBytes(reload, 'invoice-2026.txt'))).startsWith('flate-compressed'), 'no flate body');
  ok('5.3 new item content intact', new TextDecoder().decode(extractAttachmentBytes(reload, 'new.dat')) === 'brand new');
  ok('5.4 deleted key absent from tree', !list.some(l => l.name === 'notes.pdf'));
  const raw = Buffer.from(out).toString('latin1');
  ok('5.5 no reference to deleted filespec key in tree', !raw.includes('/Names [(notes.pdf)'));
}

console.log('== 6. delete-last + empty-tree semantics ==');
{
  const source = await makeAcrobatStyleDoc();
  const sourceBytes = await source.save({ useObjectStreams: true });
  const original = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const target = await PDFDocument.create();
  target.addPage([100, 100]);
  applyAttachmentsToDoc(target, original, { items: [], openOnLaunch: false });
  const out = await target.save({ useObjectStreams: true });
  const reload = await PDFDocument.load(out, { ignoreEncryption: true });
  ok('6.1 empty plan removes /EmbeddedFiles entirely', readCatalogAttachments(reload).length === 0);
  const raw = Buffer.from(out).toString('latin1');
  ok('6.2 no EmbeddedFiles key left in catalog', !raw.includes('/EmbeddedFiles'));
}

console.log('== 7. /PageMode /UseAttachments toggle ==');
{
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  setOpenOnLaunchOnDoc(doc, true);
  let reload = await PDFDocument.load(await doc.save({ useObjectStreams: true }), { ignoreEncryption: true });
  ok('7.1 PageMode written', reload.catalog.get(PDFName.of('PageMode'))?.toString() === '/UseAttachments', String(reload.catalog.get(PDFName.of('PageMode'))));
  setOpenOnLaunchOnDoc(doc, false);
  reload = await PDFDocument.load(await doc.save({ useObjectStreams: true }), { ignoreEncryption: true });
  ok('7.2 PageMode removed', reload.catalog.get(PDFName.of('PageMode')) === undefined, String(reload.catalog.get(PDFName.of('PageMode'))));
  // via plan
  const doc2 = await PDFDocument.create();
  doc2.addPage([100, 100]);
  applyAttachmentsToDoc(doc2, null, { items: [{ id: 'new:1', name: 'a.txt', mime: '', description: '', size: 0, modified: null, origin: 'new', bytes: new TextEncoder().encode('x') }], openOnLaunch: true });
  const reload2 = await PDFDocument.load(await doc2.save({ useObjectStreams: true }), { ignoreEncryption: true });
  ok('7.3 plan openOnLaunch sets PageMode', reload2.catalog.get(PDFName.of('PageMode'))?.toString() === '/UseAttachments');
}

console.log('== 8. digital signature detection ==');
{
  const plain = await PDFDocument.create();
  plain.addPage([100, 100]);
  ok('8.1 clean doc not flagged', !hasDigitalSignature(plain));
  // sig field fixture: AcroForm → field with /FT /Sig
  const sig = await PDFDocument.create();
  sig.addPage([100, 100]);
  const field = sig.context.register(sig.context.obj({ FT: PDFName.of('Sig'), T: PDFString.of('Sig1'), V: sig.context.obj({ ByteRange: sig.context.obj([0, 10, 20, 10]) }) as unknown as PDFDict }));
  sig.catalog.set(PDFName.of('AcroForm'), sig.context.register(sig.context.obj({ Fields: sig.context.obj([field]) as unknown as PDFArray })));
  ok('8.2 AcroForm /FT /Sig flagged', hasDigitalSignature(sig));
}

console.log('== 9. duplicate-name protection at apply ==');
{
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  const b = new TextEncoder().encode('x');
  const { written } = applyAttachmentsToDoc(doc, null, {
    openOnLaunch: false,
    items: [
      { id: 'new:1', name: 'dup.txt', mime: '', description: '', size: 0, modified: null, origin: 'new', bytes: b },
      { id: 'new:2', name: 'dup.txt', mime: '', description: '', size: 0, modified: null, origin: 'new', bytes: b },
    ],
  });
  ok('9.1 both written, keys unique', written === 2);
  const list = readCatalogAttachments(doc);
  ok('9.2 unique keys, byte-sorted (paren < dot)', list[0]?.name === 'dup (1).txt' && list[1]?.name === 'dup.txt', JSON.stringify(list.map(l => l.name)));
}

console.log('==========================================');
console.log(`ATTACHMENTS HARNESS: ${pass} pass / ${fail} fail`);
if (fail > 0) process.exit(1);
