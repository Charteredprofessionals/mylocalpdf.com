// test_text_search — task 83 harness: the Ctrl+F search engine
// (src/engine/textSearch.ts) exercised against a REAL document — the user's
// uploaded Covering_Letter_ATTCHMENT.pdf (multi-page legal instrument, mixed
// spacing/kerning). Verifies:
//   T1  literal phrase search finds expected legal-document terms
//   T2  every match rect sits inside its page's viewport box (geometry sane)
//   T3  case-sensitivity toggle changes results
//   T4  whitespace-insensitive matching (kerned/split runs) works
//   T5  results + page-text caches hit (second pass is instant, counts > 0)
//   T6  ReDoS guard: no RegExp compilation — an evil-looking pattern is
//       treated LITERALLY (0 matches) and returns instantly
//   T7  match cap: a single-letter query stops at MAX_MATCHES with 'capped'
//   T8  query-length cap: >256 chars → 'too-long', instant
//   T9  rotation: rects for a 90° page fit the ROTATED viewport box
//  T10  resetSearchCache clears the current document's cached pages/results
//
// Run: npx tsx scripts/test_text_search.ts [path-to-pdf]

import { readFileSync } from 'node:fs';
import { getDocument, Util, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  searchDocument,
  resetSearchCache,
  cachedPageCount,
  cachedResultCount,
  SEARCH_LIMITS,
  __setUtilForTests,
  type SearchOutcome,
} from '../src/engine/textSearch';
import type { PageInfo } from '../src/state/types';

const PDF_PATH = process.argv[2] || '/home/z/my-project/upload/Covering_Letter_ATTCHMENT.pdf';

// pdf.js Util is pure math — inject it so the harness never touches the
// browser-oriented getPdfJs() path
__setUtilForTests({ transform: (m1: number[], m2: number[]) => Util.transform(m1, m2) });

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function makePages(pdfDoc: PDFDocumentProxy): Promise<PageInfo[]> {
  const pages: PageInfo[] = [];
  for (let i = 0; i < pdfDoc.numPages; i++) {
    const p = await pdfDoc.getPage(i + 1);
    const vp = p.getViewport({ scale: 1 });
    pages.push({
      index: i,
      originalIndex: i,
      width: vp.width,
      height: vp.height,
      rotation: (p.rotate % 360) as PageInfo['rotation'],
      baseRotation: (p.rotate % 360) as PageInfo['rotation'],
      isBlank: false,
    });
  }
  return pages;
}

function rectsInside(outcome: SearchOutcome, pages: PageInfo[], seqIndex: number): boolean {
  const page = pages[seqIndex];
  const vp = page.rotation === 90 || page.rotation === 270
    ? { w: page.height, h: page.width }
    : { w: page.width, h: page.height };
  return outcome.matches
    .filter((m) => m.seqIndex === seqIndex)
    .every((m) => m.rects.every(
      (r) => r.w > 0 && r.h > 0 && r.x >= -2 && r.y >= -2 && r.x + r.w <= vp.w + 2 && r.y + r.h <= vp.h + 2,
    ));
}

async function main(): Promise<void> {
  console.log(`textSearch harness — ${PDF_PATH}`);
  const bytes = new Uint8Array(readFileSync(PDF_PATH));
  const pdfDoc = await getDocument({ data: bytes, isEvalSupported: false }).promise;
  const pages = await makePages(pdfDoc);
  console.log(`document: ${pdfDoc.numPages} pages`);
  const sampleSeq = Math.min(1, pdfDoc.numPages - 1); // page 2 of the deed

  // T1 — literal phrase search over the real document
  resetSearchCache();
  const t0 = Date.now();
  const r1 = await searchDocument({ pdfDoc, pages, query: 'Debenture', caseSensitive: false });
  const t1 = Date.now();
  check('T1 phrase search finds matches', r1.matches.length > 10, `${r1.matches.length} matches in ${t1 - t0}ms, status ${r1.status}`);
  check('T1 status done', r1.status === 'done', r1.status);

  // T2 — rect geometry sanity on a deed page
  check('T2 rects inside page box (page 2)', rectsInside(r1, pages, sampleSeq));
  if (r1.matches.length) {
    const m0 = r1.matches[0];
    check('T2 every match has rects', m0.rects.length > 0 && m0.rects.every((r) => r.w > 0 && r.h > 0));
  }

  // T3 — case sensitivity changes the result set (v1 bug: the cached haystack
  // was lowercased at build time, so case-sensitive queries always found 0)
  const r3a = await searchDocument({ pdfDoc, pages, query: 'DEBENTURE TRUST', caseSensitive: true });
  const r3b = await searchDocument({ pdfDoc, pages, query: 'Debenture Trust', caseSensitive: true });
  const r3c = await searchDocument({ pdfDoc, pages, query: 'Debenture Trust', caseSensitive: false });
  check('T3 mixed-case sensitive finds matches', r3b.matches.length > 0, `${r3b.matches.length}`);
  check('T3 insensitive ≥ either sensitive pass', r3c.matches.length >= Math.max(r3a.matches.length, r3b.matches.length), `insensitive ${r3c.matches.length}, upper ${r3a.matches.length}, mixed ${r3b.matches.length}`);

  // T4 — whitespace-insensitive matching (split/kerned runs)
  const r4 = await searchDocument({ pdfDoc, pages, query: 'Debenture Trust Deed', caseSensitive: false });
  const r4tight = await searchDocument({ pdfDoc, pages, query: 'DebentureTrustDeed', caseSensitive: false });
  check('T4 spaced vs tight query find the same count', r4.matches.length === r4tight.matches.length, `${r4.matches.length} vs ${r4tight.matches.length}`);
  check('T4 phrase actually found', r4.matches.length > 5);

  // T5 — caches
  const beforePages = cachedPageCount();
  const t5 = Date.now();
  const r5 = await searchDocument({ pdfDoc, pages, query: 'Debenture', caseSensitive: false });
  const t5ms = Date.now() - t5;
  check('T5 result cache hit returns identical matches', r5.matches.length === r1.matches.length, `${r5.matches.length}`);
  check('T5 cache hit is fast', t5ms < 300, `${t5ms}ms`);
  check('T5 page text cached', beforePages > 0, `${beforePages} pages, ${cachedResultCount()} result sets`);

  // T6 — ReDoS guard: evil pattern treated literally, instant
  const evil = '(a+)+$';
  const t6 = Date.now();
  const r6 = await searchDocument({ pdfDoc, pages, query: evil, caseSensitive: false });
  const t6ms = Date.now() - t6;
  check('T6 evil pattern is literal (no regex)', r6.matches.length === 0, `${r6.matches.length} matches, ${t6ms}ms`);
  check('T6 evil pattern returns fast', t6ms < 1000, `${t6ms}ms`);
  check('T6 status done (not an error)', r6.status === 'done', r6.status);

  // T7 — match cap
  const t7 = Date.now();
  const r7 = await searchDocument({ pdfDoc, pages, query: 'e', caseSensitive: false });
  const t7ms = Date.now() - t7;
  check('T7 single letter hits the cap', r7.status === 'capped' && r7.matches.length === SEARCH_LIMITS.MAX_MATCHES, `${r7.matches.length} matches, status ${r7.status}, ${t7ms}ms`);
  check('T7 capped search within budget', t7ms < SEARCH_LIMITS.TIME_BUDGET_MS + 3000, `${t7ms}ms`);
  check('T7 capped matches still carry valid rects', r7.matches.slice(0, 50).every((m) => m.rects.length > 0));

  // T8 — query length cap
  const r8 = await searchDocument({ pdfDoc, pages, query: 'a'.repeat(SEARCH_LIMITS.QUERY_MAX_CHARS + 1), caseSensitive: false });
  check('T8 oversized query rejected', r8.status === 'too-long' && r8.matches.length === 0, r8.status);

  // T9 — rotation geometry (90° on the sample page only)
  resetSearchCache();
  const pagesRot = pages.map((p, i) => (i === sampleSeq ? { ...p, rotation: 90 as PageInfo['rotation'] } : p));
  const r9 = await searchDocument({ pdfDoc, pages: pagesRot, query: 'Debenture', caseSensitive: false });
  const page = pagesRot[sampleSeq];
  check('T9 rects inside ROTATED page box', rectsInside(r9, pagesRot, sampleSeq), `rotated vp ${page.height}x${page.width}`);

  // T10 — cache reset scoped to the current document
  resetSearchCache();
  check('T10 reset clears page cache', cachedPageCount() === 0, `${cachedPageCount()} left`);
  check('T10 reset clears results cache', cachedResultCount() === 0, `${cachedResultCount()} left`);

  console.log(`\ntextSearch harness: ${pass} pass, ${fail} fail`);
  if (fail > 0) process.exit(1);
  process.exit(0);
}

void main().catch((error) => {
  console.error('HARNESS ERROR:', error);
  process.exit(1);
});
