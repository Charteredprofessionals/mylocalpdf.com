// Engine harness for Tasks 25/26 (run: bun scripts/test_flatten_harness.ts)
// Covers flattenSourceAnnotations (bake AP streams, keep links, drop popups/
// hidden, BBox/Matrix composition) and applyImageReplacements (in-place dict
// repoint + fail-open).
import { PDFDocument, StandardFonts, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { flattenSourceAnnotations } from '../src/engine/flatten';
import { applyImageReplacements } from '../src/engine/imageReplace';
import { readFileSync } from 'fs';

type PDFDictLike = { asMap: () => Map<{ asString: () => string }, unknown> };

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function pageContent(doc: PDFDocument, idx = 0): string {
  const page = doc.getPage(idx);
  const raw = page.node.get(PDFName.of('Contents'));
  const obj = raw instanceof PDFName ? undefined : doc.context.lookup(raw as never);
  if (obj instanceof PDFRawStream) return new TextDecoder().decode(decodePDFRawStream(obj).decode());
  if (obj && typeof (obj as { getContents?: () => Uint8Array }).getContents === 'function') {
    return new TextDecoder().decode((obj as { getContents: () => Uint8Array }).getContents());
  }
  // array of streams
  const arr = obj as { size?: () => number; get?: (i: number) => unknown } | undefined;
  let out = '';
  if (arr && typeof arr.size === 'function') {
    for (let i = 0; i < arr.size(); i++) {
      const s = doc.context.lookup(arr.get(i) as never);
      if (s instanceof PDFRawStream) out += new TextDecoder().decode(decodePDFRawStream(s).decode());
      else if (s && typeof (s as { getContents?: () => Uint8Array }).getContents === 'function') {
        out += new TextDecoder().decode((s as { getContents: () => Uint8Array }).getContents());
      }
    }
  }
  return out;
}

function annotsCount(doc: PDFDocument, idx = 0): number {
  const node = doc.getPage(idx).node;
  const arr = node.get(PDFName.of('Annots'));
  if (!arr) return 0;
  const o = doc.context.lookup(arr as never) as { size?: () => number } | undefined;
  return o && typeof o.size === 'function' ? o.size() : 0;
}

function mkAp(doc: PDFDocument, w: number, h: number, content: string, opts: { bbox?: number[]; matrix?: number[] } = {}) {
  return doc.context.register(
    PDFRawStream.of(
      doc.context.obj({
        Type: 'XObject',
        Subtype: 'Form',
        BBox: doc.context.obj(opts.bbox ?? [0, 0, w, h]),
        ...(opts.matrix ? { Matrix: doc.context.obj(opts.matrix) } : {}),
        Length: content.length,
      }),
      new TextEncoder().encode(content),
    ),
  );
}

async function buildDoc(): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('harness page', { x: 72, y: 770, size: 14, font });
  const ap = mkAp(doc, 100, 50, '1 0 0 rg\n0 0 100 50 re f\n');
  page.node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot', Subtype: 'Square', Rect: doc.context.obj([80, 600, 180, 650]), F: 4,
        AP: doc.context.obj({ N: ap }),
      }),
    ),
  );
  return doc;
}

function emitCm(content: string): number[] | null {
  const m = content.match(/q\n([-.\d ]+) cm\n\/FzFlat\d+ Do/);
  if (!m) return null;
  return m[1].trim().split(/\s+/).map(Number);
}

function cornerCheck(nums: number[] | null, p: [number, number], t: [number, number]): boolean {
  if (!nums || nums.length !== 6) return false;
  const [a, b, c, d, e, f] = nums;
  const x = a * p[0] + c * p[1] + e;
  const y = b * p[0] + d * p[1] + f;
  return Math.abs(x - t[0]) < 0.01 && Math.abs(y - t[1]) < 0.01;
}

async function main() {
  console.log('== A: square annot flattens; paint op lands in content ==');
  {
    const doc = await buildDoc();
    const stats = await flattenSourceAnnotations(doc);
    check('A1 flattened=1', stats.annotsFlattened === 1, JSON.stringify(stats));
    check('A2 /Annots removed', annotsCount(doc) === 0);
    const content = pageContent(doc);
    check('A3 paint op in content', /\/FzFlat\d+ Do/.test(content), content.slice(-160));
    // composed cm must map BBox corners (0,0)/(100,50) onto Rect corners (80,600)/(180,650)
    const cmA = emitCm(content);
    check('A4 cm maps BBox onto Rect', cornerCheck(cmA, [0, 0], [80, 600]) && cornerCheck(cmA, [100, 50], [180, 650]), JSON.stringify(cmA));
    const bytes = await doc.save();
    const re = await PDFDocument.load(bytes);
    check('A5 survives save/reload with no annots', annotsCount(re) === 0);
  }

  console.log('== B: BBox origin + Matrix composition ==');
  {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    // BBox [10,20,110,70] (w=100,h=50), Matrix translate(5,7) → expected cm:
    // RectM=[60,0,0,40,20,30] · BBoxNorm=[.01,0,0,.02,-.1,-.4] · M=[1,0,0,1,5,7]
    const ap = mkAp(doc, 100, 50, '0 1 0 rg\n10 20 100 50 re f\n', { bbox: [10, 20, 110, 70], matrix: [1, 0, 0, 1, 5, 7] });
    page.node.addAnnot(
      doc.context.register(
        doc.context.obj({
          Type: 'Annot', Subtype: 'Square', Rect: doc.context.obj([20, 30, 80, 70]), F: 4,
          AP: doc.context.obj({ N: ap }),
        }),
      ),
    );
    await flattenSourceAnnotations(doc);
    const content = pageContent(doc);
    const cmB = emitCm(content);
    check('B1 cm emitted', !!cmB, JSON.stringify(cmB));
    // manual composition: p' = RectM(BBoxNorm(M(p)))
    // corner (10,20): M→(15,27) N→(0.05,0.14) R→(23,35.6) ; corner (110,70): M→(115,77) N→(1.05,1.14) R→(83,75.6)
    check('B2 BBox LL corner maps to expected', cornerCheck(cmB, [10, 20], [23, 35.6]), JSON.stringify(cmB));
    check('B3 BBox TR corner maps to expected', cornerCheck(cmB, [110, 70], [83, 75.6]), JSON.stringify(cmB));
  }

  console.log('== C: link survives, popup + hidden dropped ==');
  {
    const doc = await buildDoc();
    const page = doc.getPage(0);
    const link = doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: doc.context.obj([10, 10, 60, 30]), F: 4,
      A: { Type: 'Action', S: 'URI', URI: 'https://example.com/' },
    });
    page.node.addAnnot(doc.context.register(link));
    const popup = doc.context.obj({
      Type: 'Annot', Subtype: 'Popup', Parent: doc.context.register(doc.context.obj({})), Rect: doc.context.obj([0, 0, 10, 10]),
    });
    page.node.addAnnot(doc.context.register(popup));
    const ap = mkAp(doc, 10, 10, '0 0 1 rg 0 0 10 10 re f');
    const hidden = doc.context.obj({
      Type: 'Annot', Subtype: 'Square', F: 6, Rect: doc.context.obj([0, 0, 10, 10]),
      AP: doc.context.obj({ N: ap }),
    });
    page.node.addAnnot(doc.context.register(hidden));
    const stats = await flattenSourceAnnotations(doc);
    check('C1 popup+hidden dropped', stats.annotsDropped === 2, JSON.stringify(stats));
    check('C2 link kept', annotsCount(doc) === 1);
    const content = pageContent(doc);
    check('C3 visible square still painted', /\/FzFlat\d+ Do/.test(content));
  }

  console.log('== E: compressed (FlateDecode) AP keeps its /Filter through flatten ==');
  {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    // build a Flate-compressed AP via context.flateStream (pdf-lib widgets do this)
    const apRef = doc.context.flateStream('BT /Helv 12 Tf 0 g 4 20 Td (COMPRESSED VALUE) Tj ET\n', { BBox: doc.context.obj([0, 0, 200, 40]) } as never);
    page.node.addAnnot(
      doc.context.register(
        doc.context.obj({
          Type: 'Annot', Subtype: 'Widget', Rect: doc.context.obj([20, 40, 220, 80]), F: 4,
          AP: doc.context.obj({ N: apRef }),
        }),
      ),
    );
    const stats = await flattenSourceAnnotations(doc);
    check('E1 compressed widget AP flattened', stats.annotsFlattened === 1, JSON.stringify(stats));
    const content = pageContent(doc);
    check('E2 paint op present', /\/FzFlat0 Do/.test(content));
    // the registered FzFlat stream must be decodable and contain the value
    const res = doc.context.lookup(page.node.get(PDFName.of('Resources')) as never) as { get: (k: unknown) => unknown };
    const xobj = doc.context.lookup(res.get(PDFName.of('XObject')) as never) as { asMap: () => Map<{ asString: () => string }, unknown> };
    const entry = [...xobj.asMap().entries()].find(([k]) => k.asString() === '/FzFlat0');
    const st = entry ? doc.context.lookup(entry[1] as never) as { dict: { get: (k: unknown) => unknown } } : undefined;
    const dec = st && typeof (st as unknown as { decode?: () => Uint8Array }).decode !== 'function'
      ? new TextDecoder().decode(decodePDFRawStream(st as unknown as PDFRawStream).decode())
      : '';
    check('E3 decoded AP keeps the value text', dec.includes('COMPRESSED VALUE'), JSON.stringify(dec.slice(0, 80)));
  }

  console.log('== D: applyImageReplacements repoints the XObject in place ==');
  {
    const doc = await PDFDocument.load(readFileSync('public/test-image.pdf'));
    const page = doc.getPage(0);
    const res = doc.context.lookup(page.node.get(PDFName.of('Resources')) as never) as {
      get: (k: unknown) => unknown;
    };
    const xobj = doc.context.lookup(res.get(PDFName.of('XObject')) as never) as Map<PDFName, unknown>;
    const entryBefore = [...xobj.asMap().entries()][0];
    const beforeStream = doc.context.lookup(entryBefore[1] as never) as { dict: { get: (k: unknown) => unknown } };
    const wBefore = (beforeStream.dict.get(PDFName.of('Width')) as { asNumber: () => number }).asNumber();

    const blue = new Uint8Array(readFileSync('scripts/fixtures/blue.jpg'));
    const imgName = entryBefore[0].asString().replace(/^\//, '');
    const out = await applyImageReplacements(doc, [
      { id: 'x', pageIndex: 0, imageName: imgName, bbox: { x: 0, y: 0, width: 10, height: 10 }, dataUrl: `data:image/jpeg;base64,${Buffer.from(blue).toString('base64')}`, fileName: 'blue.jpg' },
    ]);
    check('D1 applied=1', out.applied === 1 && out.skipped === 0, JSON.stringify(out));
    // NOTE: embedJpg only ASSIGNs the stream into the context at save() time,
    // so the repoint is verified on the saved file, not in-memory.
    const saved = await doc.save();
    const re = await PDFDocument.load(saved);
    const rePage = re.getPage(0);
    const reRes = re.context.lookup(rePage.node.get(PDFName.of('Resources')) as never) as PDFDictLike;
    const reXobj = re.context.lookup(reRes.get(PDFName.of('XObject')) as never) as PDFDictLike;
    const afterEntry = [...reXobj.asMap().entries()].find(([k]) => k.asString().replace(/^\//, '') === imgName);
    const afterStream = re.context.lookup(afterEntry?.[1] as never) as { dict: { get: (k: unknown) => unknown } };
    const wAfter = (afterStream.dict.get(PDFName.of('Width')) as { asNumber: () => number }).asNumber();
    check('D2 dict entry repointed to new dims', wBefore !== wAfter && wAfter === 64, `before=${wBefore} after=${wAfter} entry=${afterEntry?.[0]?.asString()}`);

    const out2 = await applyImageReplacements(doc, [
      { id: 'y', pageIndex: 9, imageName: 'nope', bbox: { x: 0, y: 0, width: 1, height: 1 }, dataUrl: 'data:image/jpeg;base64,AAAA', fileName: 'x' },
    ]);
    check('D3 bad target fails open (skipped)', out2.applied === 0 && out2.skipped === 1, JSON.stringify(out2));
  }

  console.log(failures === 0 ? 'HARNESS: ALL GREEN' : `HARNESS: ${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
