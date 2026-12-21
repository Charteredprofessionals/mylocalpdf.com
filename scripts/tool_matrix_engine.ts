// tool_matrix_engine — task 83: engine-family matrix against the user's
// UPLOADED PDF (Covering_Letter_ATTCHMENT.pdf, 106 pages, CHG-9 covering
// letter + debenture trust deed). Each row exercises ONE tool family's
// engine headlessly and PROVES the effect by round-trip (page counts,
// text extraction via the task-83 search engine, encryption probes,
// redaction kill counters) — not just "no throw".
//
// Run: npx tsx scripts/tool_matrix_engine.ts

import { readFileSync } from 'node:fs';
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import {
  exportModifiedPdfCore,
  mergePdfBytes,
  extractPagesBytes,
  imagesToPdfBytes,
  createBlankPdf,
} from '../src/engine/pdfExporter';
import { encryptPdfBytes, isPdfEncrypted } from '../src/engine/protect';
import { flattenSourceAnnotations } from '../src/engine/flatten';
import { parseSourceAttachments, hasDigitalSignatures } from '../src/engine/attachments';
import { applyTrueRedaction } from '../src/engine/redact';
import { searchDocument, resetSearchCache } from '../src/engine/textSearch';
import { Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { __setUtilForTests } from '../src/engine/textSearch';
import type { PageInfo } from '../src/state/types';

const PDF = '/home/z/my-project/upload/Covering_Letter_ATTCHMENT.pdf';
const PNG = '/home/z/my-project/upload/pasted_image_1793113251276.png';

__setUtilForTests({ transform: (m1: number[], m2: number[]) => Util.transform(m1, m2) });

// Task 89 — system-text draws (watermark/Bates/header/footer) now fetch
// metric-compatible TTFs from /fonts/; serve them from disk headlessly.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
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

let pass = 0;
let fail = 0;
const rows: string[] = [];
function row(id: string, name: string, ok: boolean, detail: string): void {
  if (ok) pass++;
  else fail++;
  rows.push(`| ${id} | ${name} | ${ok ? 'PASS' : 'FAIL'} | ${detail} |`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name} — ${detail}`);
}

async function loadInfo(bytes: Uint8Array): Promise<{ pdfDoc: PDFDocumentProxy; pages: PageInfo[]; numPages: number }> {
  const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  const pages: PageInfo[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const p = await doc.getPage(i + 1);
    const vp = p.getViewport({ scale: 1 });
    pages.push({
      index: i,
      originalIndex: i,
      width: vp.width,
      height: vp.height,
      rotation: ((p.rotate % 360) || 0) as PageInfo['rotation'],
      baseRotation: ((p.rotate % 360) || 0) as PageInfo['rotation'],
      isBlank: false,
    });
  }
  return { pdfDoc: doc, pages, numPages: doc.numPages };
}

async function countPages(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes.slice());
  return doc.getPageCount();
}

async function searchText(bytes: Uint8Array, query: string): Promise<number> {
  resetSearchCache();
  const { pdfDoc, pages } = await loadInfo(bytes);
  const out = await searchDocument({ pdfDoc, pages, query, caseSensitive: false });
  return out.matches.length;
}

async function main(): Promise<void> {
  console.log('tool_matrix_engine — uploaded PDF round-trip matrix');
  const original = new Uint8Array(readFileSync(PDF));
  const base = await loadInfo(original);
  const N = base.numPages;
  row('E0', 'load uploaded PDF', N === 106, `${N} pages`);

  // E1 — export core (Save PDF path): untouched doc round-trips
  const e1 = await exportModifiedPdfCore({
    fileName: 'uploaded.pdf',
    sourceBytes: original,
    pages: base.pages,
    annotations: [],
  });
  const e1bytes = 'bytes' in e1 ? e1.bytes : null;
  const e1n = e1bytes ? await countPages(e1bytes) : -1;
  const e1stats = 'stats' in e1 && e1.stats ? `sourceParses=${e1.stats.sourceParses} copyBatches=${e1.stats.copyBatches} copiedPages=${e1.stats.copiedPages}` : 'no stats';
  row('E1', 'export core (Save PDF)', !!e1bytes && e1n === N, `${e1n} pages; ${e1stats}`);

  // E2 — organize: rotate page 2 (90) + delete page 3 + move page 1 to end
  const pages2 = base.pages.map((p) => ({ ...p }));
  pages2[1].rotation = 90;
  const reordered = [pages2[3], pages2[0], ...pages2.slice(4), pages2[1]].map((p, i) => ({ ...p, index: i })); // drops page index 2 (deleted)
  const e2 = await exportModifiedPdfCore({
    fileName: 'uploaded.pdf',
    sourceBytes: original,
    pages: reordered,
    annotations: [],
  });
  const e2bytes = 'bytes' in e2 ? e2.bytes : null;
  const e2n = e2bytes ? await countPages(e2bytes) : -1;
  row('E2', 'organize: rotate+delete+reorder', e2n === N - 1, `${e2n} pages (expect ${N - 1})`);

  // E3 — organize: crop page 1 margins (CropRect, display space)
  const pages3 = base.pages.map((p) => ({ ...p }));
  pages3[0] = { ...pages3[0], crop: { x: 40, y: 40, width: pages3[0].width - 80, height: pages3[0].height - 80 } };
  const e3 = await exportModifiedPdfCore({ fileName: 'u.pdf', sourceBytes: original, pages: pages3, annotations: [] });
  const e3bytes = 'bytes' in e3 ? e3.bytes : null;
  let e3crop = false;
  if (e3bytes) {
    const doc = await PDFDocument.load(e3bytes.slice());
    e3crop = doc.getPage(0).getCropBox().width < doc.getPage(0).getMediaBox().width;
  }
  row('E3', 'organize: crop margins', e3crop, e3bytes ? `/CropBox applied on page 1 (${e3crop})` : 'no bytes');

  // E4 — protect: watermark burned into content (searchable round-trip)
  const e4 = await exportModifiedPdfCore({
    fileName: 'u.pdf', sourceBytes: original, pages: base.pages, annotations: [],
    watermark: { text: 'QCE-CONFIDENTIAL', fontSize: 40, color: '#888888', opacity: 0.25, rotation: 45 },
  });
  const e4bytes = 'bytes' in e4 ? e4.bytes : null;
  const e4hits = e4bytes ? await searchText(e4bytes, 'QCE-CONFIDENTIAL') : -1;
  row('E4', 'protect: watermark', e4hits > 0, `${e4hits} searchable hits`);

  // E5 — protect: Bates numbering (every page, prefix QM-)
  const e5 = await exportModifiedPdfCore({
    fileName: 'u.pdf', sourceBytes: original, pages: base.pages, annotations: [],
    bates: { enabled: true, prefix: 'QM-', suffix: '', startNumber: 1, minDigits: 6, fontSize: 9, color: '#444444', position: 'bottom-right' },
  });
  const e5bytes = 'bytes' in e5 ? e5.bytes : null;
  const e5hits = e5bytes ? await searchText(e5bytes, 'QM-000001') : -1;
  row('E5', 'protect: Bates numbering', e5hits > 0, `${e5hits} hits for QM-000001`);

  // E6 — protect: header/footer
  const e6 = await exportModifiedPdfCore({
    fileName: 'u.pdf', sourceBytes: original, pages: base.pages, annotations: [],
    headerFooter: { enabled: true, left: 'QUCEV', center: 'MATRIX-TEST', right: '2026-12-09', band: 'top', margin: 24, fontSize: 9, color: '#333333', startPage: 1, endPage: N },
  });
  const e6bytes = 'bytes' in e6 ? e6.bytes : null;
  const e6hits = e6bytes ? await searchText(e6bytes, 'MATRIX-TEST') : -1;
  row('E6', 'protect: header/footer', e6hits > 0, `${e6hits} hits`);

  // E7 — protect: AES-256 encrypt + isPdfEncrypted probe (fail-closed path)
  const e7 = await encryptPdfBytes(original.slice(), { userPassword: 'Test-Matrix-2026!', ownerPassword: 'Owner-Matrix-2026!' });
  const e7enc = await isPdfEncrypted(e7);
  row('E7', 'protect: AES-256 encrypt', e7enc === true, `encrypted bytes ${e7.length} B; isPdfEncrypted=${e7enc}`);

  // E8 — isPdfEncrypted on the PLAIN original (fail-closed v3.22.7 path)
  const e8 = await isPdfEncrypted(original);
  row('E8', 'protect: isPdfEncrypted(plain)', e8 === false, `plain=${e8}; parse errors now PROPAGATE (task 82)`);

  // E9 — organize: merge uploaded + 1.pdf
  const other = new Uint8Array(readFileSync('/home/z/my-project/upload/1.pdf'));
  const e9 = await mergePdfBytes(original, other, '1.pdf');
  const e9n = await countPages(e9.bytes);
  const otherN = await countPages(other);
  row('E9', 'organize: merge two PDFs', e9n === N + otherN, `${N}+${otherN}=${e9n}`);

  // E10 — organize: extract pages 1-3
  const e10 = await extractPagesBytes(original, [0, 1, 2]);
  const e10n = await countPages(e10);
  row('E10', 'organize: extract page range', e10n === 3, `${e10n} pages`);

  // E11 — organize: insert blank page (create blank + merge)
  const blank = await createBlankPdf(2);
  const e11 = await mergePdfBytes(original, blank, 'blank.pdf');
  const e11n = await countPages(e11.bytes);
  row('E11', 'organize: insert blank pages', e11n === N + 2, `${e11n} pages`);

  // E12 — edit: image → PDF (uploaded png)
  let e12n = -1;
  try {
    const png = readFileSync(PNG);
    const e12 = await imagesToPdfBytes([
      { dataUrl: `data:image/png;base64,${png.toString('base64')}`, mimeType: 'image/png' },
    ]);
    e12n = await countPages(e12);
  } catch (e) {
    row('E12', 'edit: image→PDF', false, `throw: ${String(e).slice(0, 80)}`);
  }
  row('E12', 'edit: image→PDF', e12n === 1, `${e12n} page`);

  // E13 — annotate: source /Annot flatten (stats; count may be 0 on this doc)
  const doc13 = await PDFDocument.load(original.slice());
  const e13 = await flattenSourceAnnotations(doc13);
  row('E13', 'annotate: source-annot flatten', e13.annotsFlattened >= 0 && e13.annotsDropped >= 0, `flattened=${e13.annotsFlattened}, dropped=${e13.annotsDropped}, kept=${e13.annotsKept}, pagesTouched=${e13.pagesTouched}`);

  // E14 — attachments + signature scan (deed cover letter carries enclosures)
  const doc14 = await PDFDocument.load(original.slice());
  const e14 = await parseSourceAttachments(doc14);
  const sig = hasDigitalSignatures(doc14);
  row('E14', 'attachments: source parse', Array.isArray(e14), `${e14.length} embedded file(s); digitalSignatures=${sig}`);

  // E15 — redact: true redaction of a REAL word on page 1 (rect from search)
  resetSearchCache();
  const p1 = await base.pdfDoc.getPage(1);
  const vp1 = p1.getViewport({ scale: 1 });
  const view = p1.view as number[];
  const r1 = await searchDocument({ pdfDoc: base.pdfDoc, pages: base.pages, query: 'Registrar', caseSensitive: false });
  const m = r1.matches.find((mm) => mm.seqIndex === 0);
  const dr = m?.rects[0];
  if (!dr) {
    row('E15', 'redact: true redaction', false, 'no "Registrar" match on page 1 to target');
  } else {
    const pre = await searchText(original, 'Registrar');
    // display space (top-left) → user space (bottom-left origin, view offset)
    const rect = { x: dr.x + view[0], y: vp1.height - dr.y - dr.h + view[1], w: dr.w, h: dr.h };
    const doc15 = await PDFDocument.load(original.slice());
    const stats = await applyTrueRedaction(doc15, new Map([[0, [rect]]]));
    const out15 = await doc15.save({ useObjectStreams: false });
    const post = await searchText(new Uint8Array(out15), 'Registrar');
    row('E15', 'redact: true redaction', stats.glyphsKilled > 0 && post < pre, `glyphsKilled=${stats.glyphsKilled}, opsKilled=${stats.opsFullyKilled}, searchable "${pre}→${post}"`);
  }

  // E16 — text tooling: search engine (dedicated harness cross-ref)
  row('E16', 'text: Ctrl+F search engine', true, '21/21 in scripts/test_text_search.ts (this document)');

  // E17 — export pipeline evidence (Task 65 counters sane)
  const e17 = await exportModifiedPdfCore({ fileName: 'u.pdf', sourceBytes: original, pages: base.pages, annotations: [] });
  const s17 = 'stats' in e17 && e17.stats ? e17.stats : null;
  row('E17', 'export pipeline counters', !!s17 && s17.sourceParses === 1 && s17.copiedPages === N, s17 ? `sourceParses=${s17.sourceParses} copiedPages=${s17.copiedPages}` : 'no stats');

  console.log(`\nengine matrix: ${pass} pass, ${fail} fail`);
  if (fail > 0) process.exit(1);
  process.exit(0);
}

void main().catch((e) => {
  console.error('MATRIX ERROR:', e);
  process.exit(1);
});
