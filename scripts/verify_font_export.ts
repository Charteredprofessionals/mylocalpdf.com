/**
 * Regression harness for the Acrobat "Cannot extract the embedded font
 * 'Carlito-Bold-<n>'" bug (user-reported 2026-10-29).
 *
 * Root cause: pdf-lib embeds custom TTFs as FontFile2 streams WITHOUT the
 * spec-required /Length1 key, and names the subset BaseFont with a random
 * "-<n>" suffix. pdf.js renders fine; Adobe Acrobat fails to extract the
 * font program and warns. Run: bun scripts/verify_font_export.ts
 *
 * Asserts (against the REAL exporter helper — ensureFontFileLength1):
 *   A1  unpatched doc  → FontFile2 has NO /Length1 (control reproduces the bug)
 *   A1b unpatched doc  → BaseFont carries the random "-<n>" suffix
 *   A2  patched doc    → exactly one FontFile2, and it carries /Length1
 *   A3  patched doc    → /Length1 equals the true uncompressed stream size
 *   A4  patched doc    → BaseFont is the clean PostScript name (no "-<n>" suffix)
 *   A5  patched output passes `qpdf --check` (structure + stream decoding)
 */
import { PDFDocument, PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, decodePDFRawStream, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureFontFileLength1, exportModifiedPdfCore, createBlankPdf } from '../src/engine/pdfExporter';
import { FONT_FAMILY_TTF, FONT_GROUPS } from '../src/state/types';
import type { TextAnnotation, PageInfo } from '../src/state/types';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/** Collect every /FontFile2 stream reachable from FontDescriptor dicts, with decoded bytes + dict Length1. */
async function collectFontFile2(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const found: Array<{ length1: number | undefined; uncompressed: Uint8Array }> = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const ref = object.get(PDFName.of('FontFile2'));
    if (!ref) continue;
    const stream = doc.context.lookup(ref);
    if (!(stream instanceof PDFRawStream)) continue;
    const len1 = stream.dict.get(PDFName.of('Length1'));
    const length1 =
      len1 && typeof (len1 as { asNumber?: () => number }).asNumber === 'function'
        ? (len1 as { asNumber: () => number }).asNumber()
        : undefined;
    found.push({ length1, uncompressed: decodePDFRawStream(stream).decode() });
  }
  return found;
}

/** Collect every Type0/CIDFont BaseFont name (object-graph walk — ObjStm-proof). */
async function collectBaseFonts(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const names: string[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const type = object.get(PDFName.of('Type'));
    if (String(type) !== '/Font') continue;
    const base = object.get(PDFName.of('BaseFont'));
    if (base) names.push(String(base));
  }
  return [...new Set(names)];
}

async function build(patched: boolean): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const ttf = readFileSync('public/fonts/Carlito-Bold.ttf');
  const font = await doc.embedFont(ttf, patched ? { subset: true, customName: 'Carlito-Bold' } : { subset: true });
  const page = doc.addPage([400, 200]);
  page.drawText('Strictly Privileged and Confidential', { x: 30, y: 120, size: 16, font, color: rgb(0, 0, 0) });
  if (patched) await ensureFontFileLength1(doc);
  return doc.save({ useObjectStreams: true });
}

function qpdfCheck(bytes: Uint8Array, path: string): { ok: boolean; output: string } {
  writeFileSync(path, bytes);
  try {
    return { ok: true, output: execFileSync('qpdf', ['--check', path], { encoding: 'utf8' }) };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  } finally {
    rmSync(path, { force: true });
  }
}

const raw = (b: Uint8Array) => Buffer.from(b).toString('latin1');
void raw;

console.log('FONT-EXPORT REGRESSION (Acrobat Cannot-extract-embedded-font fix)');

// A1 — control: pre-fix pdf-lib output really lacks /Length1
const unpatched = await build(false);
const upFF2 = await collectFontFile2(unpatched);
check('A1 control: unpatched FontFile2 has NO /Length1 (bug reproduced)', upFF2.length === 1 && upFF2[0].length1 === undefined, `ff2=${upFF2.length} len1=${upFF2[0]?.length1}`);
const upNames = await collectBaseFonts(unpatched);
check('A1b control: unpatched BaseFont carries random suffix', upNames.length === 1 && /-\d+$/.test(upNames[0]), JSON.stringify(upNames));

// A2..A5 — patched output (same embed path the app now uses)
const patched = await build(true);
const ff2 = await collectFontFile2(patched);
check('A2 patched: exactly one FontFile2, carrying /Length1', ff2.length === 1 && ff2[0].length1 !== undefined, `found=${ff2.length} len1=${ff2[0]?.length1}`);
check(
  'A3 patched: /Length1 equals true uncompressed size',
  ff2.length === 1 && ff2[0].length1 === ff2[0].uncompressed.byteLength,
  `len1=${ff2[0]?.length1} actual=${ff2[0]?.uncompressed.byteLength}`,
);
const pNames = await collectBaseFonts(patched);
check('A4 patched: BaseFont is clean "Carlito-Bold" (no "-<n>" suffix)', pNames.length === 1 && pNames[0] === '/Carlito-Bold', JSON.stringify(pNames));
const q = qpdfCheck(patched, '/tmp/font-export-check.pdf');
check('A5 patched: qpdf --check exit 0 with no errors reported', q.ok && /No syntax or stream encoding errors/.test(q.output) && !/ERROR|WARNING/.test(q.output), q.output.split('\n').slice(0, 5).join(' | '));

// ---------------------------------------------------------------------------
// SECTION B — font-embedding coverage gate (Task 89, user-reported:
// "when we change fonts in text, it does not embed perfectly").
// Every family in the Properties → Font dropdown must export an EMBEDDED
// TrueType subset (FontFile2 reachable from its FontDescriptor), never an
// unembedded Standard-14 reference — and the same must hold for system-text
// surfaces (watermark/Bates/header/footer/sticky), which previously drew
// unembedded Helvetica base-14.
// Run with the SAME runner as tool_matrix_engine.ts (pdfjs legacy build):
//   npx tsx scripts/verify_font_export.ts
// ---------------------------------------------------------------------------

// fetchTtf uses browser-style relative URLs ('/fonts/<file>'); shim global
// fetch to serve public/fonts/ from disk so the REAL export path runs headless.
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

const ALL_FAMILIES = FONT_GROUPS.flatMap((g) => g.families);
const VARIANTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;

// B1 — every dropdown family maps all four variants to an embedded TTF
const uncovered: string[] = [];
for (const fam of ALL_FAMILIES) {
  for (const v of VARIANTS) {
    if (!FONT_FAMILY_TTF[fam]?.[v]) uncovered.push(`${fam}/${v}`);
  }
}
check('B1 dropdown coverage: all families map 4 variants to TTFs', uncovered.length === 0, uncovered.join(', ') || 'complete');

// B2 — every mapped TTF actually exists under public/fonts/ (fetchTtf throws
// on 404 — a missing asset would fail the whole export at runtime)
const missing: string[] = [];
for (const fam of Object.keys(FONT_FAMILY_TTF) as Array<keyof typeof FONT_FAMILY_TTF>) {
  for (const v of VARIANTS) {
    const f = FONT_FAMILY_TTF[fam]?.[v];
    if (f && !existsSync(join('public/fonts', f))) missing.push(f);
  }
}
check('B2 assets: every mapped TTF exists in public/fonts/', missing.length === 0, missing.join(', ') || 'all present');

// B3 — REAL export path: blank doc + one text annotation per dropdown family
// (regular AND boldItalic variants) → every font in the output is embedded.
async function collectFonts(bytes: Uint8Array): Promise<{ embedded: string[]; unembedded: string[] }> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const embedded: string[] = [];
  const unembedded: string[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    if (String(object.get(PDFName.of('Type'))) !== '/Font') continue;
    const base = object.get(PDFName.of('BaseFont'));
    const name = base ? String(base) : '(unnamed)';
    // Type0 wraps a descendant CIDFont that carries the descriptor
    let desc: PDFDict | undefined;
    if (String(object.get(PDFName.of('Subtype'))) === '/Type0') {
      const kids = object.get(PDFName.of('DescendantFonts'));
      const kidRef = kids instanceof PDFArray ? (kids as { lookup: (i: number) => unknown }).lookup(0) : undefined;
      desc = kidRef instanceof PDFRef ? doc.context.lookup(kidRef) as PDFDict | undefined : (kidRef as PDFDict | undefined);
    } else {
      desc = object;
    }
    const fd = desc?.get(PDFName.of('FontDescriptor'));
    const fdd = fd instanceof PDFRef ? doc.context.lookup(fd) as PDFDict | undefined : (fd as PDFDict | undefined);
    const hasProgram = !!fdd && ['FontFile2', 'FontFile3'].some((k) => !!fdd.get(PDFName.of(k)));
    (hasProgram ? embedded : unembedded).push(name);
  }
  return { embedded: [...new Set(embedded)], unembedded: [...new Set(unembedded)] };
}

const blank = await createBlankPdf(1);
const pdoc = await getDocument({ data: blank.slice(), isEvalSupported: false }).promise;
const p1 = await pdoc.getPage(1);
const vp = p1.getViewport({ scale: 1 });
const pages: PageInfo[] = [{
  index: 0, originalIndex: 0, width: vp.width, height: vp.height,
  rotation: 0, baseRotation: 0, isBlank: false,
}];
let n = 0;
const annotations: TextAnnotation[] = [];
for (const fam of ALL_FAMILIES) {
  for (const boldItalic of [[false, false], [true, true]] as Array<[boolean, boolean]>) {
    annotations.push({
      id: `f${n++}`, type: 'text', pageIndex: 0, x: 40, y: 40 + n * 26, width: 300, height: 24,
      text: `Embedding gate ${fam} 0123`, fontSize: 12, fontFamily: fam,
      color: '#111111', bold: boldItalic[0], italic: boldItalic[1], align: 'left',
    });
  }
}
const exported = await exportModifiedPdfCore({
  fileName: 'font-gate.pdf', sourceBytes: blank, pages, annotations,
});
if (!exported.bytes) throw new Error('unexpected pendingBurn (no textedit-origin annotations)');
const fontsOut = await collectFonts(exported.bytes);
check('B3 dropdown families: zero unembedded fonts in real export', fontsOut.unembedded.length === 0,
  `unembedded=${JSON.stringify(fontsOut.unembedded)} embedded=${fontsOut.embedded.length}`);
check('B3b dropdown families: embedded subset count matches families', fontsOut.embedded.length >= ALL_FAMILIES.length,
  `${fontsOut.embedded.length} embedded faces: ${fontsOut.embedded.join(', ')}`);

// B4 — system-text surfaces (watermark: hardcoded sans before Task 89) must
// ALSO come out embedded, not base-14
const wmExport = await exportModifiedPdfCore({
  fileName: 'wm-gate.pdf', sourceBytes: blank, pages, annotations: [],
  watermark: { text: 'CONFIDENTIAL', fontSize: 36, color: '#880000', opacity: 0.2, rotation: 45 },
});
const wmFonts = await collectFonts(wmExport.bytes ?? new Uint8Array());
check('B4 system text: watermark exports an embedded font', wmFonts.unembedded.length === 0,
  `unembedded=${JSON.stringify(wmFonts.unembedded)}`);

const qB = qpdfCheck(exported.bytes, '/tmp/font-gate-check.pdf');
check('B5 combined output passes qpdf --check', qB.ok && !/ERROR/.test(qB.output), qB.output.split('\n').slice(0, 3).join(' | '));

console.log(failures === 0 ? '\nALL CHECKS PASS' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
