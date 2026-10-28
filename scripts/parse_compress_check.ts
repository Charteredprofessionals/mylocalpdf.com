// Exported-file verifier for the Compress "image PDF" color modes (Task 28).
// Usage: bun scripts/parse_compress_check.ts <file.pdf> <color|gray|bw> <expectedPages>
//   color — every page paints a JPEG image XObject (/DCTDecode)
//   gray  — every page paints a DeviceGray 8-bit FlateDecode image, no DCTDecode
//   bw    — every page paints a DeviceGray 1-bit FlateDecode image (Otsu-packed)
// All modes also verify page count and that the page content stream draws the image.
import { PDFDocument, PDFName, PDFDict, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { readFileSync } from 'fs';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const [, , file, mode, pagesArg] = process.argv;
const expectedPages = Number(pagesArg);
const bytes = new Uint8Array(readFileSync(file));

interface ImgInfo { name: string; w: number; h: number; bpc: string; cs: string; filter: string; stream?: Uint8Array; }

async function pageImages(pageIndex: number): Promise<{ images: ImgInfo[]; content: string }> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const page = doc.getPage(pageIndex);
  let content = '';
  const contents = doc.context.lookup(page.node.get(PDFName.of('Contents')) as never);
  const readStream = (s: unknown): string => {
    if (s instanceof PDFRawStream) return new TextDecoder().decode(decodePDFRawStream(s).decode());
    const g = (s as { getContents?: () => Uint8Array })?.getContents;
    return typeof g === 'function' ? new TextDecoder().decode(g.call(s)) : '';
  };
  if (contents instanceof PDFRawStream) content = readStream(contents);
  else if (contents && typeof (contents as { size?: () => number }).size === 'function') {
    const arr = contents as unknown as { size: () => number; get: (i: number) => unknown };
    for (let i = 0; i < arr.size(); i++) content += readStream(doc.context.lookup(arr.get(i) as never));
  } else if (contents) content = readStream(contents);

  const images: ImgInfo[] = [];
  const res = doc.context.lookup(page.node.get(PDFName.of('Resources')) as never) as PDFDict | undefined;
  if (res) {
    const xobj = doc.context.lookup(res.get(PDFName.of('XObject')) as never);
    if (xobj instanceof PDFDict) {
      for (const [k, v] of xobj.asMap().entries()) {
        const st = doc.context.lookup(v as never);
        if (!(st instanceof PDFRawStream)) continue;
        const sub = st.dict.get(PDFName.of('Subtype'));
        if (sub && String(sub) !== '/Image') continue;
        const num = (key: string): number => {
          const d = st.dict.get(PDFName.of(key));
          return d ? (d as { asNumber: () => number }).asNumber() : -1;
        };
        const f = st.dict.get(PDFName.of('Filter'));
        const cs = st.dict.get(PDFName.of('ColorSpace'));
        let stream: Uint8Array | undefined;
        try {
          stream = decodePDFRawStream(st).decode();
        } catch { /* leave undefined */ }
        images.push({
          // String(PDFName) keeps the leading "/" (pdf-lib gotcha) — strip it
          name: String(k).replace(/^\//, ''),
          w: num('Width'),
          h: num('Height'),
          bpc: String(st.dict.get(PDFName.of('BitsPerComponent')) ?? ''),
          cs: cs ? String(cs) : '',
          filter: f ? String(f) : '',
          stream,
        });
      }
    }
  }
  return { images, content };
}

const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
check(`page count == ${expectedPages}`, doc.getPageCount() === expectedPages, `got ${doc.getPageCount()}`);

for (let i = 0; i < Math.min(doc.getPageCount(), expectedPages); i++) {
  const { images, content } = await pageImages(i);
  check(`page ${i + 1}: exactly one page image`, images.length === 1, JSON.stringify(images));
  const img = images[0];
  if (!img) continue;
  const drawn = new RegExp(`/${img.name}\\s+Do`).test(content) || content.includes(`/${img.name} Do`);
  check(`page ${i + 1}: image painted in content stream (/Do)`, drawn, content.slice(0, 80));
  if (mode === 'color') {
    check(`page ${i + 1}: JPEG via /DCTDecode`, img.filter === '/DCTDecode', img.filter);
    check(`page ${i + 1}: not DeviceGray`, img.cs !== '/DeviceGray', img.cs);
  } else if (mode === 'gray') {
    check(`page ${i + 1}: DeviceGray`, img.cs === '/DeviceGray', img.cs);
    check(`page ${i + 1}: 8 bits/component`, img.bpc === '8', img.bpc);
    check(`page ${i + 1}: FlateDecode`, img.filter === '/FlateDecode', img.filter);
    // payload packing: exactly one luma byte per pixel; a real page has ink
    if (img.stream) {
      check(`page ${i + 1}: gray payload == w*h`, img.stream.length === img.w * img.h,
        `${img.stream.length} vs ${img.w * img.h}`);
      let sum = 0;
      for (let k = 0; k < img.stream.length; k++) sum += img.stream[k];
      const mean = sum / img.stream.length;
      check(`page ${i + 1}: gray has ink (mean luma sane)`, mean > 10 && mean < 255, `mean=${mean.toFixed(1)}`);
    } else bad(`page ${i + 1}: gray stream undecodable`);
  } else if (mode === 'bw') {
    check(`page ${i + 1}: DeviceGray`, img.cs === '/DeviceGray', img.cs);
    check(`page ${i + 1}: 1 bit/component`, img.bpc === '1', img.bpc);
    check(`page ${i + 1}: FlateDecode`, img.filter === '/FlateDecode', img.filter);
    // payload packing: rows padded to byte boundaries; both ink AND paper present
    if (img.stream) {
      const rowBytes = (img.w + 7) >> 3;
      check(`page ${i + 1}: bw payload == rowBytes*h`, img.stream.length === rowBytes * img.h,
        `${img.stream.length} vs ${rowBytes * img.h}`);
      let black = 0;
      let totalBits = 0;
      for (let k = 0; k < img.stream.length; k++) {
        for (let b = 0; b < 8; b++) {
          if (k * 8 + b >= img.w * img.h) break; // pad bits don't count
          totalBits++;
          if (!(img.stream[k] & (0x80 >> b))) black++; // 0 bit = black
        }
      }
      const inkRatio = black / Math.max(1, totalBits);
      check(`page ${i + 1}: bw mix of ink+paper`, inkRatio > 0.001 && inkRatio < 0.9, `ink=${(inkRatio * 100).toFixed(2)}%`);
    } else bad(`page ${i + 1}: bw stream undecodable`);
  } else {
    check('valid mode', false, `unknown mode ${mode}`);
  }
}

console.log(failures === 0 ? 'COMPRESS-CHECK: PASS' : `COMPRESS-CHECK: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
