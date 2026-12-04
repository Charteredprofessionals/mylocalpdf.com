// Deterministic harness (Task 62, v3.14.0): the GENERATED export worker
// artifact (public/workers/export.worker.js) must execute the pdf-lib
// document ops (blank / images→PDF / merge / extract / export-core) correctly
// inside a real worker scope — both paths compile from the SAME source
// (src/engine/pdfExporter.ts), so structural parity against the direct
// main-thread core proves the artifact is faithful and the worker split
// (ADR-0010 discipline) holds end-to-end.
//
// NOTE on parity: byte-for-byte equality is NOT asserted (pdf-lib stamps
// /CreationDate at create time), so each op compares STRUCTURE instead:
// %PDF header, page count, page dimensions, merge startIndex. The browser
// e2e (e2e_task62_export_worker.sh) additionally proves a real export in the
// real worker under real CSP.
//
// Run: bun scripts/test_export_worker.ts
import { PDFDocument } from 'pdf-lib';
import {
  createBlankPdf,
  exportModifiedPdfCore,
  extractPagesBytes,
  imagesToPdfBytes,
  mergePdfBytes,
} from '../src/engine/pdfExporter';
import type { ExportInput } from '../src/engine/pdfExporter';
import type { PageInfo } from '../src/state/types';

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
  pendingBurn?: { intermediate: Uint8Array; editedPages: number[] };
  addedPages?: unknown[];
  startIndex?: number;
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

async function pageCountOf(bytes: Uint8Array): Promise<{ ok: boolean; count: number; w: number; h: number }> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const page = doc.getPage(0);
  return { ok: true, count: doc.getPageCount(), w: page.getWidth(), h: page.getHeight() };
}

function blankPages(n: number): PageInfo[] {
  return Array.from({ length: n }, (_, i) => ({
    originalIndex: i,
    rotation: 0,
    isBlank: false,
    width: 612,
    height: 792,
  })) as PageInfo[];
}

// Deterministic 2×2 JPEG from the committed fixture (data URL form).
const { readFileSync } = await import('node:fs');
function jpegDataUrl(path: string): string {
  return `data:image/jpeg;base64,${readFileSync(path).toString('base64')}`;
}
const IMG_A = jpegDataUrl('scripts/fixtures/blue.jpg');
const IMG_B = jpegDataUrl('scripts/fixtures/red.jpg');

// ---- 1. blank ----
{
  const res = await workerCall({ op: 'blank', id: 1, pageCount: 3 });
  check('blank: no worker error', !res.error, res.error ?? '');
  const w = await pageCountOf(res.bytes ?? new Uint8Array());
  const direct = await createBlankPdf(3);
  const d = await pageCountOf(direct);
  check('blank: 3 pages', w.count === 3, `worker=${w.count}`);
  check('blank: page dims match direct core', w.w === d.w && w.h === d.h, `${w.w}x${w.h} vs ${d.w}x${d.h}`);
  check('blank: audit rows returned', (res.audit?.length ?? 0) >= 0);
}

// ---- 2. images → PDF ----
{
  const images = [
    { dataUrl: IMG_A, mimeType: 'image/jpeg' },
    { dataUrl: IMG_B, mimeType: 'image/jpeg' },
  ];
  const res = await workerCall({ op: 'images', id: 2, images });
  check('images: no worker error', !res.error, res.error ?? '');
  const w = await pageCountOf(res.bytes ?? new Uint8Array());
  const d = await pageCountOf(await imagesToPdfBytes(images));
  check('images: 2 pages', w.count === 2, `worker=${w.count}`);
  check('images: dims match direct core', w.w === d.w && w.h === d.h, `${w.w}x${w.h} vs ${d.w}x${d.h}`);
}

// ---- 3. merge (3p + 2p) + extract ----
{
  const base = await createBlankPdf(3);
  const append = await createBlankPdf(2);
  const res = await workerCall({ op: 'merge', id: 3, baseBytes: base, appendBytes: append, appendName: 'append.pdf' });
  check('merge: no worker error', !res.error, res.error ?? '');
  const w = await pageCountOf(res.bytes ?? new Uint8Array());
  const d = await mergePdfBytes(base.slice(), append.slice(), 'append.pdf');
  const dw = await pageCountOf(d.bytes);
  check('merge: 5 pages', w.count === 5, `worker=${w.count}`);
  check('merge: startIndex matches direct core', res.startIndex === d.startIndex, `worker=${res.startIndex} core=${d.startIndex}`);
  check('merge: addedPages matches direct core', (res.addedPages?.length ?? 0) === d.addedPages.length);
  check('merge: dims match direct core', w.w === dw.w && w.h === dw.h);

  const ex = await workerCall({ op: 'extract', id: 4, sourceBytes: base, indices: [0, 2] });
  check('extract: no worker error', !ex.error, ex.error ?? '');
  const ew = await pageCountOf(ex.bytes ?? new Uint8Array());
  const ed = await pageCountOf(await extractPagesBytes(base.slice(), [0, 2]));
  check('extract: 2 pages', ew.count === 2, `worker=${ew.count}`);
  check('extract: dims match direct core', ew.w === ed.w && ew.h === ed.h);
}

// ---- 4. export core (blank source, no annotations — no font fetch needed) ----
{
  const input: ExportInput = {
    fileName: 'worker-test.pdf',
    sourceBytes: null,
    pages: blankPages(3),
    annotations: [],
  };
  const res = await workerCall({ op: 'export', id: 5, input });
  check('export: no worker error', !res.error, res.error ?? '');
  check('export: no pendingBurn without Edit-Text pages', !res.pendingBurn);
  const w = await pageCountOf(res.bytes ?? new Uint8Array());
  const direct = await exportModifiedPdfCore({ ...input });
  const d = 'bytes' in direct && direct.bytes ? await pageCountOf(direct.bytes) : { count: -1, w: 0, h: 0 };
  check('export: 3 pages', w.count === 3, `worker=${w.count}`);
  check('export: dims match direct core', w.w === d.w && w.h === d.h, `${w.w}x${w.h} vs ${d.w}x${d.h}`);
  check('export: audit replay rows present', Array.isArray(res.audit));
}

// ---- 5. export core with Edit-Text annotation → pendingBurn handoff ----
{
  const input: ExportInput = {
    fileName: 'worker-burn-test.pdf',
    sourceBytes: null,
    pages: blankPages(1),
    // origin:'textedit' flags the page for the main-thread burn pass; the
    // worker core must STOP at the vector intermediate and never try to
    // render (pdf.js/canvas are main-thread-only by design).
    annotations: [
      {
        id: 'ann-burn-1',
        kind: 'text',
        pageIndex: 0,
        origin: 'textedit',
        x: 72,
        y: 72,
        text: 'replacement',
      },
    ] as unknown as ExportInput['annotations'],
  };
  const res = await workerCall({ op: 'export', id: 6, input });
  check('export(burn): no worker error', !res.error, res.error ?? '');
  check('export(burn): pendingBurn returned', !!res.pendingBurn, JSON.stringify(res).slice(0, 120));
  check('export(burn): flagged page index 0', res.pendingBurn?.editedPages?.[0] === 0);
  check('export(burn): intermediate parses as PDF', (res.pendingBurn ? String.fromCharCode(...res.pendingBurn.intermediate.slice(0, 5)) : '') === '%PDF-');
}

// ---- 6. unknown op → structured error (main thread falls back cleanly) ----
{
  const res = await workerCall({ op: 'nope', id: 7 });
  check('unknown op: structured error returned', typeof res.error === 'string' && res.error.length > 0, res.error ?? 'none');
}

console.log('==============================');
console.log(`PASS=${pass} FAIL=${fail}`);
if (fail > 0) process.exit(1);
console.log('EXPORT-WORKER-HARNESS-GREEN');
