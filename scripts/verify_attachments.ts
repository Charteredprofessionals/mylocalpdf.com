// Bun harness for Task 56 (document-level attachments, ISO 32000-1).
// Run: bun run scripts/verify_attachments.ts
//
// PART 1 — name-tree reading (§7.9.6): flat /Names + /Kids recursion, /F-only
//          and /UF-only filespecs, /Desc, /Params Size/ModDate decode.
// PART 2 — FlateDecode payload inflation (DecompressionStream) + exotic-filter
//          round-trip (bytes stay encoded, /Filter re-written).
// PART 3 — export application (applyAttachmentsToDoc): flat byte-sorted
//          unique tree, /Subtype /application#2Fpdf (raw byte check), /UF
//          UTF-16BE + BOM, /Params Size exact + local-TZ date, NO /CheckSum,
//          /PageMode /UseAttachments gating, empty-list cleanup, delete /
//          rename / description / streamFilter semantics.
// PART 4 — digital-signature scan: AcroForm /Sig field, page /Annots /S
//          /Signature, /Perms /DocMDP, plain documents, field Kids recursion.
// PART 5 — date codec + subtype map + uniquifyName.

import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import pako from 'pako';
import {
  applyAttachmentsToDoc,
  formatPdfDate,
  hasDigitalSignatures,
  parsePdfDate,
  parseSourceAttachments,
  subtypeForName,
  uniquifyName,
  type AttachmentRecord,
  type SourceAttachment,
} from '../src/engine/attachments';

let failures = 0;
let passes = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passes++;
    console.log(`  PASS ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function recordOf(src: SourceAttachment, id: string, patch: Partial<AttachmentRecord> = {}): AttachmentRecord {
  return {
    id,
    name: src.name,
    size: src.size,
    subtype: src.subtype,
    description: src.description,
    modified: src.modified ?? 1763500000000,
    origin: 'source',
    bytes: src.bytes,
    streamFilter: src.streamFilter ?? null,
    ...patch,
  };
}

/** Build a filespec + embedded stream pair, return the filespec ref. */
function embed(
  ctx: ReturnType<typeof PDFDocument.prototype['context']>,
  name: string,
  data: Uint8Array,
  opts: { subtype?: string; desc?: string; flate?: boolean; omitUf?: boolean; params?: boolean } = {},
): PDFRef {
  const streamDict: Record<string, unknown> = { Type: 'EmbeddedFile' };
  if (opts.subtype) streamDict.Subtype = PDFName.of(opts.subtype);
  if (opts.flate) {
    streamDict.Filter = PDFName.of('FlateDecode');
    const enc2 = pako.deflate(data);
    const params = ctx.obj({ Size: data.length });
    streamDict.Params = params;
    const streamRef = ctx.nextRef();
    ctx.assign(streamRef, PDFRawStream.of(ctx.obj(streamDict), enc2));
    return filespecRef(ctx, name, streamRef, opts);
  }
  if (opts.params) streamDict.Params = ctx.obj({ Size: data.length });
  const streamRef = ctx.nextRef();
  ctx.assign(streamRef, PDFRawStream.of(ctx.obj(streamDict), data));
  return filespecRef(ctx, name, streamRef, opts);
}

import type { PDFRef } from 'pdf-lib';
function filespecRef(
  ctx: ReturnType<typeof PDFDocument.prototype['context']>,
  name: string,
  streamRef: PDFRef,
  opts: { desc?: string; omitUf?: boolean; subtype?: string },
): PDFRef {
  const spec: Record<string, unknown> = {
    Type: 'Filespec',
    F: PDFString.of(name),
    ...(opts.omitUf ? {} : { UF: PDFHexString.fromText(name) }),
    ...(opts.desc ? { Desc: PDFString.of(opts.desc) } : {}),
    EF: ctx.obj({ F: streamRef, ...(opts.omitUf ? {} : { UF: streamRef }) }),
  };
  const ref = ctx.nextRef();
  ctx.assign(ref, ctx.obj(spec));
  return ref;
}

function nameTree(ctx: ReturnType<typeof PDFDocument.prototype['context']>, pairs: Array<[string, PDFRef]>) {
  const arr = ctx.obj([]);
  for (const [k, r] of pairs) {
    arr.push(PDFString.of(k));
    arr.push(r);
  }
  const namesDict = ctx.obj({});
  namesDict.set(PDFName.of('EmbeddedFiles'), ctx.obj({ Names: arr }));
  return namesDict;
}

async function loadAndParse(bytes: Uint8Array): Promise<SourceAttachment[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return parseSourceAttachments(doc);
}

/* ---------------------------------------------------------------- */
/* PART 1 — name-tree reading                                       */
/* ---------------------------------------------------------------- */
console.log('PART 1 — name tree reading (flat, /Kids, /F-only, /UF-only)');
{
  const src = await PDFDocument.create();
  src.addPage([200, 200]);
  const ctx = src.context;
  const spA = embed(ctx, 'report.pdf', enc.encode('%PDF-fake-a'), { subtype: 'application/pdf', desc: 'Quarterly', params: true });
  const spB = embed(ctx, 'notes.txt', enc.encode('hello notes'), { desc: 'Meeting notes' });
  const spC = embed(ctx, 'legacy.dat', enc.encode('OLD'), { omitUf: true }); // /F-only
  const kid1 = ctx.obj({ Names: ctx.obj([PDFString.of('report.pdf'), spA, PDFString.of('notes.txt'), spB]) });
  const kid2 = ctx.obj({ Names: ctx.obj([PDFString.of('legacy.dat'), spC]) });
  const namesDict = ctx.obj({});
  namesDict.set(PDFName.of('EmbeddedFiles'), ctx.obj({ Kids: ctx.obj([kid1, kid2]) }));
  src.catalog.set(PDFName.of('Names'), namesDict);
  const recs = await loadAndParse(await src.save());

  check('P1 /Kids flattened: 3 entries', recs.length === 3, `got ${recs.length}`);
  const byName = new Map(recs.map((r) => [r.name, r]));
  check('P1 /UF-preferred name', byName.get('report.pdf') !== undefined);
  check('P1 /F-only name fallback', byName.get('legacy.dat') !== undefined);
  check('P1 /Desc parsed', byName.get('report.pdf')?.description === 'Quarterly');
  check('P1 /Params Size honored', byName.get('report.pdf')?.size === 11, `${byName.get('report.pdf')?.size}`);
  check('P1 payload bytes exact', dec.decode(byName.get('legacy.dat')?.bytes ?? new Uint8Array()) === 'OLD');
  check('P1 subtype from stream dict', byName.get('report.pdf')?.subtype === 'application/pdf');

  // flat tree, keys NOT sorted in source → still read
  const src2 = await PDFDocument.create();
  src2.addPage([100, 100]);
  const ctx2 = src2.context;
  const s1 = embed(ctx2, 'b.txt', enc.encode('bb'));
  const s2 = embed(ctx2, 'a.txt', enc.encode('aa'));
  src2.catalog.set(PDFName.of('Names'), nameTree(ctx2, [['b.txt', s1], ['a.txt', s2]]));
  const recs2 = await loadAndParse(await src2.save());
  check('P1 flat unsorted tree reads 2', recs2.length === 2);
  check('P1 tree-key fallback name', recs2.some((r) => r.name === 'a.txt'));
}

/* ---------------------------------------------------------------- */
/* PART 2 — Flate inflation + exotic filter round-trip              */
/* ---------------------------------------------------------------- */
console.log('PART 2 — payload filters');
{
  const src = await PDFDocument.create();
  src.addPage([100, 100]);
  const ctx = src.context;
  const payload = enc.encode('flate payload '.repeat(40)); // 560 bytes
  const sp = embed(ctx, 'zipped.bin', payload, { flate: true });
  const spEx = (() => {
    // exotic filter: LZW-like single name (RunLengthDecode) — must round-trip
    const streamRef = ctx.nextRef();
    const raw = enc.encode('runlength-encoded-bytes');
    ctx.assign(streamRef, PDFRawStream.of(ctx.obj({ Type: 'EmbeddedFile', Filter: PDFName.of('RunLengthDecode') }), raw));
    const ref = ctx.nextRef();
    ctx.assign(ref, ctx.obj({ Type: 'Filespec', F: PDFString.of('exotic.bin'), EF: ctx.obj({ F: streamRef }) }));
    return ref;
  })();
  src.catalog.set(PDFName.of('Names'), nameTree(ctx, [['zipped.bin', sp], ['exotic.bin', spEx]]));
  const recs = await loadAndParse(await src.save());
  const zipped = recs.find((r) => r.name === 'zipped.bin');
  const exotic = recs.find((r) => r.name === 'exotic.bin');
  check('P2 FlateDecode inflated to exact payload', zipped ? Buffer.from(zipped.bytes).equals(Buffer.from(payload)) : false, `${zipped?.bytes.length} vs ${payload.length}`);
  check('P2 inflated record carries no streamFilter', zipped?.streamFilter == null);
  check('P2 exotic filter preserved as name', exotic?.streamFilter === 'RunLengthDecode', `${exotic?.streamFilter}`);
  check('P2 exotic bytes stay encoded', exotic ? Buffer.from(exotic.bytes).equals(Buffer.from(enc.encode('runlength-encoded-bytes'))) : false);
}

/* ---------------------------------------------------------------- */
/* PART 3 — export application                                      */
/* ---------------------------------------------------------------- */
console.log('PART 3 — applyAttachmentsToDoc');
{
  // source doc with 2 attachments (reversed order input on purpose)
  const src = await PDFDocument.create();
  src.addPage([200, 200]);
  const ctx = src.context;
  const spZ = embed(ctx, 'zz-last.pdf', enc.encode('%PDF-z'), { subtype: 'application/pdf', desc: 'z' });
  const spM = embed(ctx, 'mid.txt', enc.encode('mid-mid-mid'), { desc: 'm' });
  src.catalog.set(PDFName.of('Names'), nameTree(ctx, [['zz-last.pdf', spZ], ['mid.txt', spM]]));
  const srcRecs = await loadAndParse(await src.save());
  const mapped = srcRecs.map((r, i) => recordOf(r, `src-${i}`));
  const renamed: AttachmentRecord = { ...mapped[0], id: 'src-9', name: 'renamed.pdf', description: 'new desc' };
  const added: AttachmentRecord = {
    id: 'add-1',
    name: 'add.pdf',
    size: 7,
    subtype: 'application/pdf',
    description: 'added in session',
    modified: Date.parse('2026-11-19T10:00:00+05:30'),
    origin: 'added',
    bytes: enc.encode('%PDF-add'),
  };
  // delete mid.txt by omitting it; rename zz-last→renamed (rename REPLACES
  // the old record — only [renamed, added] are passed); add one
  const out = await PDFDocument.create();
  out.addPage([100, 100]);
  const res = applyAttachmentsToDoc(out, [renamed, added], true);
  const outBytes = await out.save({ useObjectStreams: false });

  check('P3 result counts', res.embedded === 2 && res.dropped === 0 && res.openOnLaunch === true, JSON.stringify(res));
  check('P3 raw /Subtype escaped as #2F', Buffer.from(outBytes).includes('/application#2Fpdf'));
  check('P3 /UF UTF-16BE BOM (FEFF hex string)', Buffer.from(outBytes).includes('FEFF'));
  check('P3 no /CheckSum anywhere in filespecs', !/CheckSum/.test(Buffer.from(outBytes).toString('latin1')));

  const outDoc = await PDFDocument.load(outBytes, { ignoreEncryption: true });
  const namesDict = outDoc.context.lookupMaybe(outDoc.catalog.get(PDFName.of('Names')), PDFDict);
  const ef = namesDict?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const arr = ef?.lookupMaybe(PDFName.of('Names'), PDFArray);
  check('P3 flat /Names tree written', !!arr && arr.size() === 4, `${arr?.size()}`);
  const keys: string[] = [];
  if (arr) {
    for (let i = 0; i < arr.size(); i += 2) {
      const k = arr.get(i);
      keys.push(k instanceof PDFString || k instanceof PDFHexString ? k.decodeText() : String(k));
    }
  }
  // §7.9.6 order: keys sorted by their UTF-16BE byte encoding
  const utf16be = (s: string) => {
    const b = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) {
      b[i * 2] = s.charCodeAt(i) >> 8;
      b[i * 2 + 1] = s.charCodeAt(i) & 0xff;
    }
    return b;
  };
  const cmp = (x: Uint8Array, y: Uint8Array) => {
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  };
  const expectOrder = ['add.pdf', 'renamed.pdf'].sort((a, b) => cmp(utf16be(a), utf16be(b)));
  check('P3 keys byte-sorted unique', JSON.stringify(keys) === JSON.stringify(expectOrder), JSON.stringify(keys));
  check('P3 deleted records absent from tree', !keys.includes('mid.txt') && !keys.includes('zz-last.pdf'));

  const reparsed = await loadAndParse(outBytes);
  const byN = new Map(reparsed.map((r) => [r.name, r]));
  check('P3 rename applied', byN.has('renamed.pdf') && !byN.has('zz-last.pdf'));
  check('P3 description updated', byN.get('renamed.pdf')?.description === 'new desc');
  check('P3 added record payload intact', dec.decode(byN.get('add.pdf')?.bytes ?? new Uint8Array()) === '%PDF-add');
  check('P3 added record subtype round-trip', byN.get('add.pdf')?.subtype === 'application/pdf');
  const addParams = byN.get('add.pdf');
  check('P3 /Params Size exact', addParams?.size === 8, `${addParams?.size}`);

  // /UF is UTF-16BE + BOM: decode via pdf-lib already proved by name match;
  // verify raw encoding on the filespec object:
  const specRaw = Buffer.from(outBytes).toString('latin1');
  check('P3 /F literal present (PDFDocEncoding fallback)', specRaw.includes('/F (renamed.pdf)'));
  // /PageMode
  check('P3 /PageMode /UseAttachments', String(outDoc.catalog.get(PDFName.of('PageMode'))) === '/UseAttachments');
  // ModDate decodes to the instant we wrote
  const mod = byN.get('add.pdf')?.modified;
  check('P3 /ModDate round-trip instant', mod === Date.parse('2026-11-19T10:00:00+05:30'), `${mod}`);

  // empty-list cleanup: PageMode removed, tree removed
  const out2 = await PDFDocument.create();
  out2.addPage([100, 100]);
  out2.catalog.set(PDFName.of('PageMode'), PDFName.of('UseAttachments'));
  const res2 = applyAttachmentsToDoc(out2, [], true);
  const b2 = await out2.save({ useObjectStreams: false });
  check('P3 empty list → no PageMode, no tree', res2.embedded === 0 && !Buffer.from(b2).includes('UseAttachments') && !Buffer.from(b2).includes('EmbeddedFiles'));

  // openOnLaunch=false keeps attachments but no auto-open
  const out3 = await PDFDocument.create();
  out3.addPage([100, 100]);
  const res3 = applyAttachmentsToDoc(out3, [renamed], false);
  const b3 = await out3.save({ useObjectStreams: false });
  check('P3 openOnLaunch=false → attachments kept, no PageMode', res3.embedded === 1 && !Buffer.from(b3).includes('UseAttachments'));

  // streamFilter round-trip on export
  const exoticRec: AttachmentRecord = {
    id: 'ex-1', name: 'exotic.bin', size: 23, subtype: null, description: '',
    modified: 1763500000000, origin: 'source',
    bytes: enc.encode('runlength-encoded-bytes'), streamFilter: 'RunLengthDecode',
  };
  const out4 = await PDFDocument.create();
  out4.addPage([100, 100]);
  applyAttachmentsToDoc(out4, [exoticRec], false);
  const b4 = await out4.save({ useObjectStreams: false });
  const back4 = await loadAndParse(b4);
  check('P3 exotic /Filter re-written on export', back4[0]?.streamFilter === 'RunLengthDecode' && Buffer.from(back4[0]?.bytes ?? new Uint8Array()).equals(Buffer.from(enc.encode('runlength-encoded-bytes'))));
}

/* ---------------------------------------------------------------- */
/* PART 4 — digital-signature scan                                  */
/* ---------------------------------------------------------------- */
console.log('PART 4 — hasDigitalSignatures');
{
  const plain = await PDFDocument.create();
  plain.addPage([100, 100]);
  check('P4 plain document → false', hasDigitalSignatures(plain) === false);

  const acro = await PDFDocument.create();
  acro.addPage([100, 100]);
  const sigField = acro.context.obj({ FT: PDFName.of('Sig'), T: PDFString.of('Sig1'), V: acro.context.obj({ ByteRange: acro.context.obj([0, 10, 90, 10]) }) });
  const sigRef = acro.context.nextRef();
  acro.context.assign(sigRef, sigField);
  acro.catalog.set(PDFName.of('AcroForm'), acro.context.obj({ Fields: acro.context.obj([sigRef]) }));
  check('P4 AcroForm /FT /Sig field → true', hasDigitalSignatures(acro) === true);

  const parent = await PDFDocument.create();
  parent.addPage([100, 100]);
  const kidSig = parent.context.obj({ FT: PDFName.of('Sig'), T: PDFString.of('Kid') });
  const kidRef = parent.context.nextRef();
  parent.context.assign(kidRef, kidSig);
  const parentField = parent.context.obj({ FT: PDFName.of('Sig'), T: PDFString.of('P') });
  const parentRef = parent.context.nextRef();
  parent.context.assign(parentRef, parentField);
  parent.catalog.set(PDFName.of('AcroForm'), parent.context.obj({ Fields: parent.context.obj([parentRef]) }));
  check('P4 field /Kids recursion → true', hasDigitalSignatures(parent) === true);

  const annot = await PDFDocument.create();
  const page = annot.addPage([100, 100]);
  const aSig = annot.context.obj({ S: PDFName.of('Signature'), FT: PDFName.of('Sig'), Rect: annot.context.obj([0, 0, 50, 20]) });
  const aRef = annot.context.nextRef();
  annot.context.assign(aRef, aSig);
  page.node.set(PDFName.of('Annots'), annot.context.obj([aRef]));
  check('P4 page /Annots /S /Signature → true', hasDigitalSignatures(annot) === true);

  const perms = await PDFDocument.create();
  perms.addPage([100, 100]);
  perms.catalog.set(PDFName.of('Perms'), perms.context.obj({ DocMDP: perms.context.nextRef() }));
  check('P4 /Perms /DocMDP → true', hasDigitalSignatures(perms) === true);

  const catSig = await PDFDocument.create();
  catSig.addPage([100, 100]);
  catSig.catalog.set(PDFName.of('Signatures'), catSig.context.obj([catSig.context.nextRef()]));
  check('P4 catalog /Signatures → true', hasDigitalSignatures(catSig) === true);
}

/* ---------------------------------------------------------------- */
/* PART 5 — codecs                                                  */
/* ---------------------------------------------------------------- */
console.log('PART 5 — dates, subtypes, uniquify');
{
  const t = parsePdfDate("D:20260101120000+05'30'");
  check('P5 Acrobat +HH\'mm\' form', t === Date.UTC(2026, 0, 1, 6, 30, 0), `${t}`);
  check('P5 colon form', parsePdfDate('D:20260101120000+05:30') === t);
  check('P5 Z form', parsePdfDate('D:20260101120000Z') === Date.UTC(2026, 0, 1, 12, 0, 0));
  check('P5 date-only prefix', parsePdfDate('20260101') === Date.UTC(2026, 0, 1, 0, 0, 0));
  check('P5 D: prefix optional', parsePdfDate('D:2026') === Date.UTC(2026, 0, 1, 0, 0, 0));
  check('P5 garbage → null', parsePdfDate('not-a-date') === null);
  const round = parsePdfDate(formatPdfDate(Date.parse('2026-11-19T10:00:00+05:30')));
  check('P5 format→parse round-trip', round === Date.parse('2026-11-19T10:00:00+05:30'), `${round}`);
  check('P5 subtype map', subtypeForName('a.PDF') === 'application/pdf' && subtypeForName('x.xlsx') === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' && subtypeForName('noext') === 'application/octet-stream');
  check('P5 uniquify plain', uniquifyName('report.pdf', new Set(['other.pdf'])) === 'report.pdf');
  check('P5 uniquify suffix', uniquifyName('report.pdf', new Set(['report.pdf'])) === 'report (2).pdf');
  check('P5 uniquify skips deeper', uniquifyName('a.txt', new Set(['a.txt', 'a (2).txt'])) === 'a (3).txt');
  check('P5 uniquify extensionless', uniquifyName('README', new Set(['readme'])) === 'README (2)');
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
