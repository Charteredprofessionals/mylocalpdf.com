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
import { PDFDocument, PDFDict, PDFName, PDFRawStream, decodePDFRawStream, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ensureFontFileLength1 } from '../src/engine/pdfExporter';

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

console.log(failures === 0 ? '\nALL CHECKS PASS' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
