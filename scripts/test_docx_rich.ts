// Engine harness for Task 28-a (run: bun scripts/test_docx_rich.ts)
// Covers the DOCX→PDF rich-content upgrade (tech-debt #11): OOXML charts
// (bar/line/pie rendered as vector ops; unsupported kinds keep the old skip
// behavior), OMML equation linearization and SmartArt node extraction.
// The fixture .docx is built IN MEMORY with jszip, run through
// parseDocxDocument + renderDocxModelToPdf, and asserted via pdf-lib load:
// vector op counts in the (decompressed) content streams plus the WinAnsi
// text extracted from hex-encoded Tj operands.

import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import JSZip from 'jszip';
import {
  parseDocxDocument,
  renderDocxModelToPdf,
  type DocxChart,
  type DocxSmartArt,
} from '../src/engine/office/docxToPdf';

// ---------------------------------------------------------------------------
// Minimal XML DOM shim — bun has no DOMParser (the app itself runs in the
// browser where it is native). Implements exactly the DOM surface the
// office parser + chart/smartart modules touch: prefixed getElementsByTagName
// (document order, recursive, '*' = all), getAttribute, tagName, textContent
// and childNodes/nodeType, plus the Node.ELEMENT_NODE constant.
// ---------------------------------------------------------------------------

type AttrMap = Record<string, string>;

class ShimTextNode {
  nodeType = 3;
  constructor(public textContent: string) {}
  get childNodes(): ShimTextNode[] {
    return [];
  }
}

class ShimElement {
  nodeType = 1;
  childNodes: (ShimElement | ShimTextNode)[] = [];
  constructor(public tagName: string, public attributes: AttrMap) {}
  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }
  get textContent(): string {
    let out = '';
    for (const n of this.childNodes) out += n.textContent;
    return out;
  }
  getElementsByTagName(tag: string): ShimElement[] {
    const out: ShimElement[] = [];
    const walk = (el: ShimElement): void => {
      for (const n of el.childNodes) {
        if (n instanceof ShimElement) {
          if (tag === '*' || n.tagName === tag) out.push(n);
          walk(n);
        }
      }
    };
    walk(this);
    return out;
  }
}

class XmlDocument {
  root: ShimElement | null = null;
  getElementsByTagName(tag: string): ShimElement[] {
    if (!this.root) return [];
    const rootHit = tag === '*' || this.root.tagName === tag ? [this.root] : [];
    return [...rootHit, ...this.root.getElementsByTagName(tag)];
  }
}

function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&'); // amp last so "&amp;lt;" decodes to "&lt;"
}

function parseTag(inner: string): ShimElement {
  const nameMatch = inner.match(/^[^\s]+/);
  const attrs: AttrMap = {};
  const attrRe = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(inner)) !== null) {
    attrs[m[1]] = decodeEntities(m[2] ?? m[3] ?? '');
  }
  return new ShimElement(nameMatch ? nameMatch[0] : '', attrs);
}

function parseXmlDoc(xml: string): XmlDocument {
  const doc = new XmlDocument();
  const stack: ShimElement[] = [];
  const pushText = (raw: string): void => {
    if (!raw) return;
    const top = stack[stack.length - 1];
    if (top) top.childNodes.push(new ShimTextNode(decodeEntities(raw)));
  };
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) {
      pushText(xml.slice(i));
      break;
    }
    if (lt > i) pushText(xml.slice(i, lt));
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end < 0 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      pushText(xml.slice(lt + 9, end < 0 ? xml.length : end));
      i = end < 0 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt) || xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt); // xml decl / PI / doctype — no '>' inside
      i = end < 0 ? xml.length : end + 1;
      continue;
    }
    // find the tag end, honoring quoted attribute values
    let j = lt + 1;
    let quote: string | null = null;
    while (j < xml.length) {
      const ch = xml[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    const rawTag = xml.slice(lt + 1, j);
    i = j < xml.length ? j + 1 : xml.length;
    if (rawTag.startsWith('/')) {
      stack.pop();
      continue;
    }
    const selfClosing = rawTag.endsWith('/');
    const el = parseTag(selfClosing ? rawTag.slice(0, -1) : rawTag);
    const top = stack[stack.length - 1];
    if (top) top.childNodes.push(el);
    else if (!doc.root) doc.root = el;
    if (!selfClosing) stack.push(el);
  }
  return doc;
}

class ShimDomParser {
  parseFromString(xml: string, _mimeType: string): XmlDocument {
    return parseXmlDoc(xml);
  }
}

(globalThis as Record<string, unknown>).Node = { ELEMENT_NODE: 1 };
(globalThis as Record<string, unknown>).DOMParser = ShimDomParser;

// ---------------------------------------------------------------------------
// Harness plumbing (same conventions as scripts/test_flatten_harness.ts)
// ---------------------------------------------------------------------------

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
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
  if (obj instanceof PDFRawStream) return new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode());
  if (obj && typeof (obj as { getContents?: () => Uint8Array }).getContents === 'function') {
    return new TextDecoder('latin1').decode((obj as { getContents: () => Uint8Array }).getContents());
  }
  // array of streams
  const arr = obj as { size?: () => number; get?: (i: number) => unknown } | undefined;
  let out = '';
  if (arr && typeof arr.size === 'function') {
    for (let i = 0; i < arr.size(); i++) {
      const s = doc.context.lookup(arr.get(i) as never);
      if (s instanceof PDFRawStream) out += new TextDecoder('latin1').decode(decodePDFRawStream(s).decode());
      else if (s && typeof (s as { getContents?: () => Uint8Array }).getContents === 'function') {
        out += new TextDecoder('latin1').decode((s as { getContents: () => Uint8Array }).getContents());
      }
    }
  }
  return out;
}

function allContent(doc: PDFDocument): string {
  let out = '';
  for (let i = 0; i < doc.getPageCount(); i++) out += pageContent(doc, i);
  return out;
}

// pdf-lib encodes StandardFont text as hex strings — decode every <...>
// operand back to latin1 bytes and concatenate (mini text extractor).
function extractText(content: string): string {
  let out = '';
  for (const m of content.matchAll(/<([0-9a-fA-F]*)>/g)) {
    const hex = m[1];
    for (let i = 0; i + 1 < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// In-memory fixture .docx (jszip)
// ---------------------------------------------------------------------------

const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"`;

function strCache(count: number, pts: [number, string][]): string {
  return `<c:strCache><c:ptCount val="${count}"/>${pts
    .map(([i, v]) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)
    .join('')}</c:strCache>`;
}

function numCache(count: number, pts: [number, number][]): string {
  return `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${count}"/>${pts
    .map(([i, v]) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)
    .join('')}</c:numCache>`;
}

function serXml(name: string, cats: [number, string][], vals: [number, number][]): string {
  return (
    `<c:ser><c:idx val="0"/><c:order val="0"/>` +
    `<c:tx><c:strRef><c:f>Sheet1!$B$1</c:f>${strCache(1, [[0, name]])}</c:strRef></c:tx>` +
    `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$9</c:f>${strCache(cats.length, cats)}</c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>Sheet1!$B$2:$B$9</c:f>${numCache(vals.length, vals)}</c:numRef></c:val>` +
    `</c:ser>`
  );
}

function chartDrawing(relId: string): string {
  // 4320000 x 2880000 EMU = 340.16 x 226.77 pt
  return `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="4320000" cy="2880000"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="${relId}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function chartSpace(inner: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea><c:layout/>${inner}<c:catAx><c:axId val="111111111"/></c:catAx><c:valAx><c:axId val="222222222"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
}

const CHART1_BAR = chartSpace(
  `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
    serXml('Revenue', [[0, 'Q1'], [1, 'Q2'], [2, 'Q3']], [[0, 10], [1, 24], [2, 16]]) +
    `<c:axId val="111111111"/><c:axId val="222222222"/></c:barChart>`,
);

const CHART2_LINE = chartSpace(
  `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/><c:marker val="1"/>` +
    serXml('Actual', [[0, 'Jan'], [1, 'Feb'], [2, 'Mar']], [[0, 5], [1, 12], [2, 9]]) +
    serXml('Target', [[0, 'Jan'], [1, 'Feb'], [2, 'Mar']], [[0, 8], [1, 10], [2, 14]]) +
    `<c:axId val="111111111"/><c:axId val="222222222"/></c:lineChart>`,
);

const CHART3_PIE = chartSpace(
  `<c:pieChart><c:varyColors val="1"/>` +
    serXml('Share', [[0, 'North'], [1, 'East'], [2, 'South']], [[0, 45], [1, 30], [2, 25]]) +
    `</c:pieChart>`,
);

// unsupported plot kind — must keep the old skip behavior (nothing drawn)
const CHART4_AREA = chartSpace(
  `<c:areaChart><c:grouping val="standard"/>` +
    serXml('AreaOnly', [[0, 'NoDraw']], [[0, 7]]) +
    `<c:axId val="111111111"/><c:axId val="222222222"/></c:areaChart>`,
);

const DATA1_SMARTART = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt modelId="0" type="doc"><dgm:t><a:p><a:r><a:t>Root</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="1" type="node"><dgm:t><a:p><a:r><a:t>Vision</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="2" type="node"><dgm:t><a:p><a:r><a:t>Strategy</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="3"><dgm:t><a:p><a:r><a:t>Execution</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="4" type="parTrans"><dgm:t><a:p><a:r><a:t>Transition</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="5" type="sibTrans"><dgm:t/></dgm:pt></dgm:ptLst></dgm:dataModel>`;

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>
<w:p><w:r><w:t>Rich content fixture: charts, equations, SmartArt.</w:t></w:r></w:p>
${chartDrawing('rId1')}
${chartDrawing('rId2')}
${chartDrawing('rId3')}
${chartDrawing('rId4')}
<w:p><m:oMath><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>c</m:t></m:r></m:den></m:f><m:r><m:t> </m:t></m:r><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup><m:r><m:t> </m:t></m:r><m:sSub><m:e><m:r><m:t>y</m:t></m:r></m:e><m:sub><m:r><m:t>1</m:t></m:r></m:sub></m:sSub></m:oMath></w:p>
<w:p><w:r><w:drawing><wp:inline><wp:extent cx="4320000" cy="2540000"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds r:dm="rId10" r:lo="rId10" r:qs="rId10" r:cs="rId10"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
<w:p><w:r><w:t>End of fixture.</w:t></w:r></w:p>
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
</w:body></w:document>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart4.xml"/><Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="diagrams/data1.xml"/></Relationships>`;

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/word/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/word/charts/chart3.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/word/charts/chart4.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/word/diagrams/data1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml"/></Types>`;

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

async function buildFixtureDocx(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
  zip.file('_rels/.rels', ROOT_RELS_XML);
  zip.file('word/document.xml', DOCUMENT_XML);
  zip.file('word/_rels/document.xml.rels', RELS_XML);
  zip.file('word/charts/chart1.xml', CHART1_BAR);
  zip.file('word/charts/chart2.xml', CHART2_LINE);
  zip.file('word/charts/chart3.xml', CHART3_PIE);
  zip.file('word/charts/chart4.xml', CHART4_AREA);
  zip.file('word/diagrams/data1.xml', DATA1_SMARTART);
  return zip.generateAsync({ type: 'arraybuffer' });
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log('== A: model parses charts / OMML / SmartArt ==');
  const docxBytes = await buildFixtureDocx();
  const model = await parseDocxDocument(docxBytes, 'rich-fixture.docx');

  const chartBlocks = model.blocks.filter((b): b is DocxChart => b.type === 'chart');
  check('A1 three supported chart blocks (area chart skipped)', chartBlocks.length === 3, `got ${chartBlocks.length}`);
  check('A2 kinds in doc order bar,line,pie', chartBlocks.map((c) => c.chart.kind).join(',') === 'bar,line,pie', chartBlocks.map((c) => c.chart.kind).join(','));

  const barBlock = chartBlocks.find((c) => c.chart.kind === 'bar');
  const bar = barBlock?.chart;
  check(
    'A3 bar categories Q1/Q2/Q3',
    !!bar && bar.kind === 'bar' && JSON.stringify(bar.categories) === JSON.stringify(['Q1', 'Q2', 'Q3']),
    JSON.stringify(bar),
  );
  check(
    'A4 bar series Revenue [10,24,16]',
    !!bar && bar.kind === 'bar' && bar.series.length === 1 && bar.series[0].name === 'Revenue' &&
      JSON.stringify(bar.series[0].values) === JSON.stringify([10, 24, 16]),
    JSON.stringify(bar),
  );
  check(
    'A5 chart extent reserved from EMU (340.16 x 226.77 pt)',
    !!barBlock &&
      Math.abs(barBlock.width - 4320000 / 12700) < 0.01 &&
      Math.abs(barBlock.height - 2880000 / 12700) < 0.01,
    JSON.stringify(barBlock),
  );

  const line = chartBlocks.find((c) => c.chart.kind === 'line')?.chart;
  check(
    'A6 line chart two named series',
    !!line && line.kind === 'line' && line.series.length === 2 &&
      line.series[0].name === 'Actual' && line.series[1].name === 'Target',
    JSON.stringify(line),
  );

  const pie = chartBlocks.find((c) => c.chart.kind === 'pie')?.chart;
  check(
    'A7 pie slices North/East/South = 45/30/25',
    !!pie && pie.kind === 'pie' &&
      JSON.stringify(pie.slices) === JSON.stringify([{ label: 'North', value: 45 }, { label: 'East', value: 30 }, { label: 'South', value: 25 }]),
    JSON.stringify(pie),
  );

  const smart = model.blocks.find((b): b is DocxSmartArt => b.type === 'smartart');
  check(
    'A8 smartart nodes exact order, doc/parTrans/sibTrans excluded',
    !!smart && JSON.stringify(smart.nodes) === JSON.stringify(['Vision', 'Strategy', 'Execution']),
    JSON.stringify(smart?.nodes),
  );

  const mathRuns: string[] = [];
  for (const b of model.blocks) {
    if (b.type === 'paragraph') for (const r of b.runs) if (r.text.includes('(a+b)/c')) mathRuns.push(r.text);
  }
  check('A9 oMath linearized to one run', mathRuns.length === 1 && mathRuns[0] === '(a+b)/c x\u00B2 y_1', JSON.stringify(mathRuns));

  console.log('== B: rendered PDF vector ops ==');
  const pdfBytes = await renderDocxModelToPdf(model);
  const pdf = await PDFDocument.load(pdfBytes);
  check('B1 pdf loads, paginated (>=2 pages)', pdf.getPageCount() >= 2, String(pdf.getPageCount()));

  const content = allContent(pdf);
  // drawRectangle(fill) emits `l h f` — bars(3) + line legend swatches(2) + pie legend swatches(3)
  const filledRects = (content.match(/\nl\nh\nf/g) || []).length;
  check('B2 filled rects == 3 bars + 5 legend swatches', filledRects === 8, String(filledRects));
  // drawSvgPath(fill+border) emits `h B` — pie wedges(3) + smartart boxes(3)
  const fillStrokePaths = (content.match(/\nh\nB\n/g) || []).length;
  check('B3 fill+stroke paths == 3 pie wedges + 3 smartart boxes', fillStrokePaths === 6, String(fillStrokePaths));
  // bezier `c` ops — markers(6x4) + wedge arcs(5) + rounded corners(3x4)
  const curves = (content.match(/ c\n/g) || []).length;
  check('B4 bezier curves present (markers+wedges+corners)', curves >= 20, String(curves));
  // smartart outer extent frame is the only stroke-only rect
  const strokedRects = (content.match(/\nl\nh\nS\n/g) || []).length;
  check('B5 smartart outer frame stroke-only rect', strokedRects === 1, String(strokedRects));

  console.log('== C: extractable text ==');
  const text = extractText(content);
  const hasAll = (needles: string[]): [boolean, string] => {
    const missing = needles.filter((n) => !text.includes(n));
    return [missing.length === 0, missing.join('|')];
  };
  {
    const [ok, missing] = hasAll(['Q1', 'Q2', 'Q3']);
    check('C1 bar category labels extractable', ok, missing);
  }
  {
    const [ok, missing] = hasAll(['Jan', 'Feb', 'Mar', 'Actual', 'Target']);
    check('C2 line categories + legend extractable', ok, missing);
  }
  {
    const [ok, missing] = hasAll(['North (45%)', 'East (30%)', 'South (25%)']);
    check('C3 pie legend with percentages extractable', ok, missing);
  }
  {
    const [ok, missing] = hasAll(['Vision', 'Strategy', 'Execution']);
    check('C4 smartart node texts extractable', ok, missing);
  }
  {
    const [ok, missing] = hasAll(['(a+b)/c', 'x\u00B2', 'y_1']);
    check('C5 linearized equation extractable (fraction/sup/sub)', ok, missing);
  }

  console.log('== D: unsupported chart keeps skip behavior ==');
  check('D1 area chart series name never drawn', !text.includes('AreaOnly'));
  check('D2 area chart categories never drawn', !text.includes('NoDraw'));
  check('D3 smartart doc-point text never drawn', !text.includes('Root') && !text.includes('Transition'));

  console.log('== E: round-trip ==');
  const saved = await pdf.save({ useObjectStreams: true });
  const reloaded = await PDFDocument.load(saved);
  check('E1 survives save/reload with same page count', reloaded.getPageCount() === pdf.getPageCount());

  console.log(failures === 0 ? 'HARNESS: ALL GREEN' : `HARNESS: ${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
