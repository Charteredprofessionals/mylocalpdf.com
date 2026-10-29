// Exported-file verifier for Tasks 25/26 browser E2E.
// Usage: bun scripts/parse_export_check.ts <file.pdf> <mode> [args...]
// Modes:
//   flattened            — no non-Link /Annots remain; FreeText + field text extractable; AP paint op present
//   annots-kept          — Square/FreeText annotations still present as objects
//   image-swap <W> <H>   — the page's single image XObject now has Width/Height == W/H, filter DCTDecode
import { PDFDocument, PDFName, PDFDict, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFileSync } from 'fs';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const [, , file, mode, ...args] = process.argv;
const bytes = new Uint8Array(readFileSync(file));

function bytesIncludesHex(hay: Uint8Array, hex: string): boolean {
  const needle: number[] = [];
  for (let i = 0; i < hex.length; i += 2) needle.push(parseInt(hex.slice(i, i + 2), 16));
  // the AP may be flate-compressed inside the file; fall back to scanning the
  // inflated content streams via pdf-lib
  for (let i = 0; i <= hay.length - needle.length; i++) {
    let hit = true;
    for (let k = 0; k < needle.length; k++) if (hay[i + k] !== needle[k]) { hit = false; break; }
    if (hit) return true;
  }
  return false;
}

async function pageAnnotations(pageNumber = 1): Promise<Array<{ subtype: string }>> {
  const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false }).promise;
  const page = await doc.getPage(pageNumber);
  const annots = await page.getAnnotations();
  return annots.map((a: { subtype?: string }) => ({ subtype: a.subtype ?? '' }));
}

async function pageText(pageNumber = 1): Promise<string> {
  const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false }).promise;
  const page = await doc.getPage(pageNumber);
  const tc = await page.getTextContent();
  const text = tc.items.map((it: { str?: string }) => it.str ?? '').join(' ');
  return text;
}

async function pdfLibContentAndXObj(): Promise<{ content: string; forms: string[]; image: { w: number; h: number; filter: string } | null; pageCount: number }> {
  const doc2 = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const page = doc2.getPage(0);
  const pageCount = doc2.getPageCount();
  let content = '';
  const contents = doc2.context.lookup(page.node.get(PDFName.of('Contents')) as never);
  const readStream = (s: unknown): string => {
    if (s instanceof PDFRawStream) return new TextDecoder().decode(decodePDFRawStream(s).decode());
    const g = (s as { getContents?: () => Uint8Array })?.getContents;
    return typeof g === 'function' ? new TextDecoder().decode(g.call(s)) : '';
  };
  if (contents instanceof PDFRawStream) content = readStream(contents);
  else if (contents && typeof (contents as { size?: () => number }).size === 'function') {
    const arr = contents as unknown as { size: () => number; get: (i: number) => unknown };
    for (let i = 0; i < arr.size(); i++) content += readStream(doc2.context.lookup(arr.get(i) as never));
  } else if (contents) content = readStream(contents);

  const forms: string[] = [];
  let image: { w: number; h: number; filter: string } | null = null;
  const res = doc2.context.lookup(page.node.get(PDFName.of('Resources')) as never) as PDFDict | undefined;
  if (res) {
    const xobj = doc2.context.lookup(res.get(PDFName.of('XObject')) as never);
    if (xobj instanceof PDFDict) {
      for (const [, v] of xobj.asMap().entries()) {
        const st = doc2.context.lookup(v as never);
        if (!(st instanceof PDFRawStream)) continue;
        try { forms.push(new TextDecoder().decode(decodePDFRawStream(st).decode())); } catch { /* skip */ }
        const sub = st.dict.get(PDFName.of('Subtype'));
        if (sub && String(sub) !== '/Image') continue;
        const w = (st.dict.get(PDFName.of('Width')) as { asNumber: () => number }).asNumber();
        const h = (st.dict.get(PDFName.of('Height')) as { asNumber: () => number }).asNumber();
        const f = st.dict.get(PDFName.of('Filter'));
        image = { w, h, filter: f ? String(f) : '' };
        break;
      }
    }
  }
  return { content, forms, image, pageCount };
}

if (mode === 'flattened') {
  const annots = await pageAnnotations();
  const nonLink = annots.filter((a) => a.subtype !== 'Link');
  check('no non-Link /Annots remain', nonLink.length === 0, JSON.stringify(annots));
  const text = await pageText();
  check('FreeText appearance text extractable', text.includes('FLATTENED FREETEXT'), text.slice(0, 120));
  const { content, forms } = await pdfLibContentAndXObj();
  check('AP paint op in content stream', /\/FzFlat\d+ Do/.test(content));
  // field value is baked into the painted widget AP as a hex literal
  // (<4649...> = "FIELDVALUE42") — pdf.js getTextContent does not descend into
  // this particular XObject, so assert on the decoded stream bytes instead
  check('form field value baked into appearance stream', forms.some((f) => f.includes('4649454C4456414C55453432')));
} else if (mode === 'annots-kept') {
  const annots = await pageAnnotations();
  const markup = annots.filter((a) => a.subtype === 'Square' || a.subtype === 'FreeText');
  check('Square/FreeText kept as objects', markup.length >= 2, JSON.stringify(annots));
} else if (mode === 'burned-textedit') {
  // Task 37: page 1 (text-edited) must be a full-page IMAGE — original and
  // replacement text both gone from the extractable layer — while page 2
  // (untouched control) keeps its vector text. Optional 4th/5th args = min/max
  // image width in px (DPI plumbing check: 300 dpi letter ≈ 2550, 200 ≈ 1700).
  const [removed, replacement, kept, minWArg, maxWArg] = args;
  const minW = minWArg ? Number(minWArg) : 1240;
  const maxW = maxWArg ? Number(maxWArg) : Number.POSITIVE_INFINITY;
  const t1 = await pageText(1);
  check('burned page has NO extractable text at all', t1.trim() === '', JSON.stringify(t1.slice(0, 120)));
  check('original needle gone from burned page', !t1.includes(removed), t1.slice(0, 120));
  check('replacement text not extractable (it is pixels now)', !t1.includes(replacement), t1.slice(0, 120));
  const t2 = await pageText(2);
  check('control page keeps its vector text', t2.includes(kept), t2.slice(0, 120));
  const { content, image, pageCount } = await pdfLibContentAndXObj();
  check('document still has 2 pages', pageCount === 2, `pages=${pageCount}`);
  check('burned page content paints an XObject', /\/\S+ Do/.test(content), content.slice(0, 160));
  check('burned page content has NO text ops', !/BT\b/.test(content), content.slice(0, 160));
  check('burned page carries one DCTDecode image', image?.filter === '/DCTDecode', JSON.stringify(image));
  check(`burned image resolution sane (${minW}px <= w <= ${maxW === Number.POSITIVE_INFINITY ? '∞' : maxW})`, !!image && image.w >= minW && image.w <= maxW, JSON.stringify(image));
} else if (mode === 'text-kept') {
  // Task 37 control: NO text-edit annotations → pure vector export, both
  // pages keep their extractable text (burn must not trigger spuriously).
  const [n1, n2] = args;
  const t1 = await pageText(1);
  const t2 = await pageText(2);
  check('control page 1 text extractable', t1.includes(n1), t1.slice(0, 120));
  check('control page 2 text extractable', t2.includes(n2), t2.slice(0, 120));
} else if (mode === 'image-swap') {
  const [w, h] = args.map(Number);
  const { image } = await pdfLibContentAndXObj();
  check('image XObject present', !!image, JSON.stringify(image));
  check(`new dims ${w}x${h}`, image?.w === w && image?.h === h, JSON.stringify(image));
  check('still DCTDecode', image?.filter === '/DCTDecode', JSON.stringify(image));
} else {
  console.log(`FAIL unknown mode ${mode}`);
  failures++;
}

console.log(failures === 0 ? 'EXPORT-CHECK: PASS' : `EXPORT-CHECK: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
