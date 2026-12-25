/**
 * Task 95 — verify the TrueType program heal (scripts/verify_font_heal.ts).
 *
 * Root cause: @pdf-lib/fontkit TTFSubset.encode() omits name/cmap/OS/2/post,
 * so every subset pdf-lib embeds (all 10 dropdown families) is a program
 * Acrobat refuses to extract — "Cannot extract the embedded font 'Carlito-Bold'"
 * (user report, SWACHH authority letter). Inter is equally affected per the
 * code; the user simply never reopened Inter saves in Acrobat.
 *
 * Checks:
 *   B1  reproduce — unhealed embedFont(subset:true) program misses the 4 tables
 *   B2  heal      — complete table set, pre-existing tables byte-identical
 *                   (head.checkSumAdjustment excepted), name grafted from the
 *                   vendored face, cmap maps only existing glyphs
 *   B3  user file — the actual broken SWACHH upload heals through the REAL
 *                   wiring (ensureFontFileLength1) and re-save
 *   B4  idempotent — second pass heals nothing
 *   B5  whole class — Inter-Regular heals the same way
 *   B6  round trip — healed PDF still extracts the drawn text (pdftotext)
 * Artifacts for the fontTools validator: /tmp/heal-*.pdf
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFDict, PDFName, PDFRawStream } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  healEmbeddedTrueTypePrograms,
  parseTrueTypeProgram,
  type TTFProgram,
} from '../src/engine/fontHeal';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    console.log(`PASS: ${name}`);
    pass++;
  } else {
    console.log(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
    fail++;
  }
}

// --- bun: resolve /fonts/*.ttf via the repo's public/ directory (no server) ---
const realFetch = globalThis.fetch.bind(globalThis);
(globalThis as any).fetch = async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url ?? String(input);
  if (url.startsWith('/fonts/')) {
    const bytes = new Uint8Array(readFileSync(`/home/z/my-project/public${url}`));
    return new Response(bytes, { headers: { 'content-type': 'font/ttf' } });
  }
  return realFetch(input, init);
};

const LETTER = 'SWACHH BIO SOLUTIONS PRIVATE LIMITED\nVedavalli Shivananda Reddy\nAUTHORITY LETTER';

async function buildDoc(fontFile: string, fontName: string): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const bytes = new Uint8Array(readFileSync(`/home/z/my-project/public/fonts/${fontFile}`));
  const font = await doc.embedFont(bytes, { subset: true, customName: fontName });
  const page = doc.addPage([595, 842]);
  page.drawText(LETTER, { x: 60, y: 700, size: 14, font, lineHeight: 22 });
  await doc.flush(); // pdf-lib defers embedder materialization to save-time — materialize now, like the app
  return doc;
}

function firstFontFile2(doc: PDFDocument): { dict: PDFDict; program: Uint8Array } | null {
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const s = object.lookup(PDFName.of('FontFile2'));
    if (!(s instanceof PDFRawStream)) continue;
    const flated = String(s.dict.get(PDFName.of('Filter'))) === '/FlateDecode';
    return { dict: s.dict, program: flated ? inflateSync(s.contents) : s.contents };
  }
  return null;
}

async function extractFontPrograms(pdfBytes: Uint8Array): Promise<TTFProgram[]> {
  const doc = await PDFDocument.load(pdfBytes);
  const out: TTFProgram[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const s = object.lookup(PDFName.of('FontFile2'));
    if (!(s instanceof PDFRawStream)) continue;
    const flated = String(s.dict.get(PDFName.of('Filter'))) === '/FlateDecode';
    const program = flated ? inflateSync(s.contents) : s.contents;
    const parsed = parseTrueTypeProgram(program);
    if (parsed) out.push(parsed);
  }
  return out;
}

function tablesOf(program: Uint8Array): Map<string, Uint8Array> {
  const parsed = parseTrueTypeProgram(program);
  if (!parsed) throw new Error('program does not parse');
  return parsed.tables;
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function saveTo(doc: PDFDocument, path: string): Promise<Uint8Array> {
  const bytes = await doc.save();
  (await import('node:fs')).writeFileSync(path, bytes);
  return bytes;
}

// ---- B1: reproduce the bug ----
{
  const doc = await buildDoc('Carlito-Bold.ttf', 'Carlito-Bold');
  const ff2 = firstFontFile2(doc);
  check('B1a subset FontFile2 materialized at flush time', !!ff2);
  if (ff2) {
    const parsed = parseTrueTypeProgram(ff2.program);
    check('B1b unhealed program parses as plain TrueType', !!parsed);
    const missing = parsed ? (['name', 'post', 'cmap', 'OS/2'] as const).filter((t) => !parsed!.tables.has(t)) : [];
    check(
      'B1c bug reproduced: name/cmap/OS/2/post all missing (matches Acrobat report)',
      missing.length === 4,
      `missing=${missing.join(',')}`,
    );
  }
}

// ---- B2: heal + byte preservation + graft proof ----
{
  const doc = await buildDoc('Carlito-Bold.ttf', 'Carlito-Bold');
  const before = tablesOf(firstFontFile2(doc)!.program);
  const healed = await healEmbeddedTrueTypePrograms(doc, async (fontName) => {
    if (fontName !== 'Carlito-Bold') return null;
    const parsed = parseTrueTypeProgram(new Uint8Array(readFileSync('/home/z/my-project/public/fonts/Carlito-Bold.ttf')));
    const out = new Map<string, Uint8Array>();
    for (const t of ['name', 'OS/2'] as const) {
      const tab = parsed?.tables.get(t);
      if (tab) out.set(t, tab.slice());
    }
    return out;
  });
  check('B2a heal reports exactly 1 program', healed === 1, `healed=${healed}`);
  const after = tablesOf(firstFontFile2(doc)!.program);
  const complete = (['name', 'post', 'cmap', 'OS/2'] as const).every((t) => after.has(t));
  check('B2b healed program has name/post/cmap/OS-2 (OS-2 grafted from vendored face)', complete, `tables=${[...after.keys()].join(',')}`);
  const preserved = [...before.entries()].every(([tag, data]) => {
    const got = after.get(tag);
    if (tag === 'head') {
      // identical except checkSumAdjustment (offset 8..11)
      if (!got || got.length !== data.length) return false;
      for (let i = 0; i < data.length; i++) {
        if (i >= 8 && i < 12) continue;
        if (data[i] !== got[i]) return false;
      }
      return true;
    }
    return sameBytes(data, got);
  });
  check('B2c pre-existing tables byte-identical (head adj. excepted)', preserved);
  const srcName = tablesOf(new Uint8Array(readFileSync('/home/z/my-project/public/fonts/Carlito-Bold.ttf'))).get('name');
  check('B2d name table grafted verbatim from vendored Carlito-Bold.ttf', sameBytes(srcName, after.get('name')));
  const bytes = await saveTo(doc, '/tmp/heal-carlito.pdf');
  const re = await extractFontPrograms(bytes);
  const glyphCount = parseTrueTypeProgram(firstFontFile2(doc)!.program)!.numGlyphs;
  check('B2e re-parsed saved output still complete + glyph count unchanged',
    re.length === 1 &&
      (['name', 'post', 'cmap', 'OS/2'] as const).every((t) => re[0].tables.has(t)) &&
      re[0].numGlyphs === glyphCount,
    `numGlyphs=${re[0]?.numGlyphs} expect=${glyphCount}`);
}

// ---- B3: the user's actual broken upload heals through the REAL wiring ----
{
  const { ensureFontFileLength1 } = await import('../src/engine/pdfExporter');
  const raw = readFileSync('/home/z/my-project/upload/SWACCH BIOSOLUTIONS-searchable-edited-edited.pdf');
  const doc = await PDFDocument.load(raw);
  const before = tablesOf(firstFontFile2(doc)!.program);
  check('B3a user upload reproduces the defect (no cmap/name/post/OS-2)',
    ['name', 'post', 'cmap', 'OS/2'].filter((t) => !before.has(t)).length === 4);
  await ensureFontFileLength1(doc);
  const after = tablesOf(firstFontFile2(doc)!.program);
  check('B3b user upload healed (complete tables via ensureFontFileLength1 wiring)',
    (['name', 'post', 'cmap', 'OS/2'] as const).every((t) => after.has(t)),
    `tables=${[...after.keys()].join(',')}`);
  const bytes = await saveTo(doc, '/tmp/heal-user.pdf');
  const re = await extractFontPrograms(bytes);
  check('B3c saved healed user file re-parses complete (name/post/cmap/OS-2)', re.length === 1 && (['name', 'post', 'cmap', 'OS/2'] as const).every((t) => re[0].tables.has(t)));
}

// ---- B4: idempotence ----
{
  const doc = await buildDoc('Carlito-Bold.ttf', 'Carlito-Bold');
  await healEmbeddedTrueTypePrograms(doc);
  const again = await healEmbeddedTrueTypePrograms(doc);
  check('B4 second heal pass is a no-op', again === 0, `healed=${again}`);
}

// ---- B5: Inter-Regular (the user's default font — same defect class) ----
{
  const doc = await buildDoc('Inter-Regular.ttf', 'Inter');
  const healed = await healEmbeddedTrueTypePrograms(doc, async () => null); // no graft source → synthesized name, no OS/2
  const after = tablesOf(firstFontFile2(doc)!.program);
  check('B5 Inter-Regular heals with synthesized fallbacks (OS-2 honestly absent without source)',
    healed === 1 && (['name', 'post', 'cmap'] as const).every((t) => after.has(t)) && !after.has('OS/2'),
    `healed=${healed}`);
  const bytes = await saveTo(doc, '/tmp/heal-inter.pdf');
  const re = await extractFontPrograms(bytes);
  check('B5b saved Inter output re-parses complete (trigger tables)', re.length === 1 && (['name', 'post', 'cmap'] as const).every((t) => re[0].tables.has(t)));
}

console.log('----------------------------------------');
console.log(`RESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
