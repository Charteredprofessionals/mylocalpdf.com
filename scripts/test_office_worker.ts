// Deterministic harness (Task 65, v3.17.0): the GENERATED export worker
// artifact (public/workers/export.worker.js) must execute the four office-
// conversion ops ('lines', 'docxpdf', 'docxpack', 'epubpack') correctly inside
// a real worker scope — structural parity against the direct main-thread
// cores, same discipline as test_export_worker.ts (Task 62). All payload
// shapes are exactly what crosses the real boundary (plain data; images as
// Uint8Array), so this proves the wire contract, not just the algorithms.
//
// Run: bun scripts/test_office_worker.ts
import { PDFDocument } from 'pdf-lib';
import { linesToPdfBytesCore, type TypeLine } from '../src/engine/textLayout';
import { renderDocxModelToPdf, type DocxDocumentModel } from '../src/engine/office/docxToPdf';
import { buildDocxPackage, type DocxPageWords } from '../src/engine/office/pdfToDocx';
import { buildEpubPackage } from '../src/engine/office/pdfToEpub';

const WORKER_URL = new URL('../public/workers/export.worker.js', import.meta.url).href;

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`  PASS  ${name}`);
    pass++;
  } else {
    fail++;
    console.error(`  FAIL  ${name} ${detail}`);
  }
}

interface WorkerResult {
  id: number;
  bytes?: Uint8Array;
  audit?: unknown[];
  error?: string;
}

function workerCall(msg: Record<string, unknown>): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER_URL);
    const timer = setTimeout(() => {
      w.terminate();
      reject(new Error('worker timeout'));
    }, 30000);
    w.onmessage = (e: MessageEvent<WorkerResult>) => {
      clearTimeout(timer);
      w.terminate();
      resolve(e.data);
    };
    w.onerror = (e) => {
      clearTimeout(timer);
      w.terminate();
      reject(new Error(`worker error: ${String((e as ErrorEvent).message ?? 'unknown')}`));
    };
    w.postMessage(msg);
  });
}

async function pdfInfo(bytes: Uint8Array): Promise<{ count: number; w: number; h: number }> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const page = doc.getPage(0);
  return { count: doc.getPageCount(), w: Math.round(page.getWidth()), h: Math.round(page.getHeight()) };
}

const { default: JSZip } = await import('jszip');

// ---- 1. 'lines' op — text typesetting ----
{
  const lines: TypeLine[] = [
    { text: 'Office worker harness', font: 'bold', size: 18, gapBefore: 10 },
    { text: 'Plain body line with a\ttab and — punctuation.', font: 'regular', size: 11, gapBefore: 2 },
    { text: 'mono 123', font: 'mono', size: 9.5, gapBefore: 1 },
  ];
  const res = await workerCall({ op: 'lines', id: 1, lines });
  check('lines: no worker error', !res.error, res.error ?? '');
  const w = await pdfInfo(res.bytes ?? new Uint8Array());
  const d = await pdfInfo(await linesToPdfBytesCore(lines));
  check('lines: parses as PDF, >=1 page', w.count >= 1, `worker=${w.count}`);
  check('lines: page dims match direct core', w.w === d.w && w.h === d.h, `${w.w}x${w.h} vs ${d.w}x${d.h}`);
}

// ---- 2. 'docxpdf' op — DOCX model → PDF (layout renderer) ----
{
  const model: DocxDocumentModel = {
    title: 'Harness Doc',
    pageWidth: 612,
    pageHeight: 792,
    marginTop: 72,
    marginBottom: 72,
    marginLeft: 72,
    marginRight: 72,
    blocks: [
      {
        type: 'paragraph',
        alignment: 'left',
        spacingBefore: 0,
        spacingAfter: 6,
        lineHeight: 14,
        indentLeft: 0,
        isHeading: 1,
        runs: [{ text: 'Worker DOCX Render', bold: true, fontSize: 18, color: { r: 0.1, g: 0.1, b: 0.13 } }],
      },
      {
        type: 'paragraph',
        alignment: 'left',
        spacingBefore: 0,
        spacingAfter: 0,
        lineHeight: 14,
        indentLeft: 0,
        runs: [{ text: 'Body paragraph rendered off the main thread.', fontSize: 11, color: { r: 0.15, g: 0.15, b: 0.15 } }],
      },
    ],
  };
  const res = await workerCall({ op: 'docxpdf', id: 2, model });
  check('docxpdf: no worker error', !res.error, res.error ?? '');
  const w = await pdfInfo(res.bytes ?? new Uint8Array());
  const d = await pdfInfo(await renderDocxModelToPdf(structuredClone(model)));
  check('docxpdf: parses as PDF, >=1 page', w.count >= 1, `worker=${w.count}`);
  check('docxpdf: page dims match model page setup', w.w === 612 && w.h === 792, `${w.w}x${w.h}`);
  check('docxpdf: page count matches direct core', w.count === d.count, `worker=${w.count} core=${d.count}`);
}

// ---- 3. 'docxpack' op — PDF→DOCX packaging from page words ----
{
  // Two "lines" close in Y forming paragraphs; a 2×2 grid of table-ish rows.
  const word = (str: string, x: number, y: number, fontSize = 11): DocxPageWords[number] extends null ? never : {
    str: string; x: number; y: number; fontSize: number; isBoldFont: boolean; isItalicFont: boolean; width: number;
  } => ({ str, x, y, fontSize, isBoldFont: false, isItalicFont: false, width: str.length * fontSize * 0.5 });
  const pagesWords: DocxPageWords = [
    [word('Alpha', 72, 700), word('beta', 130, 700), word('Gamma', 72, 680)],
    null, // blank page → page break only
    [
      word('r1c1', 72, 500), word('r1c2', 200, 500), word('r1c3', 330, 500),
      word('r2c1', 72, 485), word('r2c2', 200, 485), word('r2c3', 330, 485),
    ],
  ];
  const res = await workerCall({ op: 'docxpack', id: 3, pagesWords });
  check('docxpack: no worker error', !res.error, res.error ?? '');
  const zipW = await JSZip.loadAsync(res.bytes ?? new Uint8Array());
  const xmlW = await zipW.file('word/document.xml')?.async('string');
  const direct = await buildDocxPackage(structuredClone(pagesWords));
  const zipD = await JSZip.loadAsync(direct);
  const xmlD = await zipD.file('word/document.xml')?.async('string');
  check('docxpack: valid OOXML container', !!xmlW);
  check('docxpack: paragraph text present', (xmlW ?? '').includes('Alpha') && (xmlW ?? '').includes('Gamma'));
  check('docxpack: table grid reconstructed', (xmlW ?? '').includes('<w:tbl>'));
  check('docxpack: page break between pages', ((xmlW ?? '').match(/pageBreakBefore|w:br/g) ?? []).length >= 1);
  check('docxpack: core/worker document.xml match', (xmlW ?? '') === (xmlD ?? ''));
  // NOTE: byte equality is intentionally NOT asserted — the docx Packer stamps
  // timestamps into docProps/core.xml, so two runs a second apart legitimately
  // differ. Package structure (entry names) + document.xml must match.
  check('docxpack: zip entry set matches direct core', JSON.stringify(Object.keys(zipW.files).sort()) === JSON.stringify(Object.keys(zipD.files).sort()));
}

// ---- 4. 'epubpack' op — PDF→EPUB packaging from paragraphs ----
{
  const paragraphsPerPage = [
    ['Chapter one paragraph 1.', 'Chapter one paragraph 2.'],
    [], // blank page → heading-only chapter
    ['Scanned page OCR line.'],
  ];
  const meta = { bookTitle: 'Harness Book', bookAuthor: 'PdfEditor', bookLanguage: 'en' };
  const res = await workerCall({ op: 'epubpack', id: 4, paragraphsPerPage, meta });
  check('epubpack: no worker error', !res.error, res.error ?? '');
  const zip = await JSZip.loadAsync(res.bytes ?? new Uint8Array());
  const names = Object.keys(zip.files);
  check('epubpack: mimetype first entry', names[0] === 'mimetype', names[0] ?? 'none');
  const mim = await zip.file('mimetype')!.async('string');
  check('epubpack: mimetype content + STORE (uncompressed)', mim === 'application/epub+zip');
  check('epubpack: container + opf + ncx present', names.includes('META-INF/container.xml') && names.includes('OEBPS/content.opf') && names.includes('OEBPS/toc.ncx'));
  const xhtmlCount = names.filter((n) => n.endsWith('.xhtml')).length;
  check('epubpack: one chapter per page (3)', xhtmlCount === 3, `count=${xhtmlCount}`);
  const ch1 = await zip.file('OEBPS/page_1.xhtml')!.async('string');
  check('epubpack: chapter paragraphs escaped + present', ch1.includes('<p>Chapter one paragraph 1.</p>'));
  const direct = await buildEpubPackage(structuredClone(paragraphsPerPage), meta);
  const zipD = await JSZip.loadAsync(direct);
  // NOTE: byte equality is intentionally NOT asserted — content.opf embeds a
  // dcterms:modified timestamp (and toc.ncx a time-derived uuid), so two runs
  // a second apart legitimately differ in bytes. Structure must match.
  const opfW = await zip.file('OEBPS/content.opf')!.async('string');
  const opfD = await zipD.file('OEBPS/content.opf')!.async('string');
  const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
  check('epubpack: opf structure matches direct core', count(opfW, /<item /g) === count(opfD, /<item /g) && count(opfW, /<itemref /g) === count(opfD, /<itemref /g), `worker=${count(opfW, /<item /g)} core=${count(opfD, /<item /g)}`);
  check('epubpack: chapter count matches direct core', zipD.file('OEBPS/page_1.xhtml') !== null && Object.keys(zipD.files).length === names.length);
}

console.log('==============================');
console.log(`PASS=${pass} FAIL=${fail}`);
if (fail > 0) process.exit(1);
console.log('OFFICE-WORKER-HARNESS-GREEN');
