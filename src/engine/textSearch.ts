// textSearch — Ctrl+F document text search engine (task 83).
//
// Design contract:
//  - Literal matching ONLY. The user query is never compiled into a RegExp
//    (`new RegExp(userInput)` is the classic ReDoS footgun — a single
//    `(a+)+$`-shaped query can pin a tab for minutes). Matching runs on a
//    whitespace-normalized string via indexOf loops: linear time, immune to
//    catastrophic backtracking by construction.
//  - Belt-and-braces caps (SEARCH_LIMITS): query length, total matches,
//    per-page character budget, wall-clock budget, cache sizes. Every cap
//    fails SOFT — the search returns its partial results plus an honest
//    status instead of hanging or throwing.
//  - Two caches: per-page positioned text (keyed by doc epoch + rotation,
//    so a new document or a re-rotation can never serve stale geometry) and
//    per-query results (keyed by query + case + the full page signature, so
//    reorder/insert/rotate invalidates by construction).
//  - Geometry: every text item is mapped through the SAME pdf.js viewport
//    the canvas raster uses (`Util.transform(viewport.transform, item.transform)`
//    at scale 1 with the page's display rotation), so highlight boxes align
//    with the rendered glyphs for any /Rotate, CropBox origin or user rotation.

import { currentDocEpoch, getPdfJs, type PdfDocumentProxy } from './pdfRenderer';
import type { PageInfo } from '@/state/types';

export interface SearchRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One match: the page it lives on (sequence index, matches pages[] order)
 *  and the display-space (@scale 1, page rotation applied) rect(s) of the
 *  glyphs it covers — a match spanning kerned items contributes one rect per
 *  piece, all highlighted together. */
export interface SearchMatch {
  seqIndex: number;
  rects: SearchRect[];
}

export type SearchStatus = 'idle' | 'searching' | 'done' | 'capped' | 'timeout' | 'too-long' | 'too-short';

export interface SearchOutcome {
  matches: SearchMatch[];
  status: SearchStatus;
}

export interface SearchLimitsShape {
  /** Query length cap — a 1 MB "needle" is nonsense input, not a search. */
  QUERY_MAX_CHARS: number;
  /** Stop collecting past this many matches (soft cap: partial + 'capped'). */
  MAX_MATCHES: number;
  /** Wall-clock budget for one search pass (soft: partial + 'timeout'). */
  TIME_BUDGET_MS: number;
  /** Per-page normalized-character budget (hostile single-page text bombs). */
  MAX_PAGE_CHARS: number;
  /** Positioned-text cache ceiling (pages); oldest entries evicted first. */
  TEXT_CACHE_PAGES: number;
  /** Results cache ceiling (distinct queries per document/rotation). */
  RESULTS_CACHE_QUERIES: number;
  /** Yield to the event loop every N pages so typing stays responsive. */
  YIELD_EVERY_PAGES: number;
}

export const SEARCH_LIMITS: SearchLimitsShape = {
  QUERY_MAX_CHARS: 256,
  MAX_MATCHES: 5000,
  TIME_BUDGET_MS: 8000,
  MAX_PAGE_CHARS: 2_000_000,
  TEXT_CACHE_PAGES: 800,
  RESULTS_CACHE_QUERIES: 32,
  YIELD_EVERY_PAGES: 4,
};

// ---------------------------------------------------------------------------
// positioned text cache
// ---------------------------------------------------------------------------

interface TextPiece {
  /** Baseline start point of the run (display space, scale 1, top-left origin). */
  ox: number;
  oy: number;
  /** Unit run direction (display space). Horizontal text after any rotation
   *  composition maps to (1,0) or (0,±1) etc.; skewed text stays correct. */
  ux: number;
  uy: number;
  /** Run length in display units (along [ux,uy]). */
  runLen: number;
  /** Font size (display units) — drives the ascent/descent box padding. */
  fs: number;
  /** The raw string; whitespace-stripped below for matching. */
  str: string;
}

interface PageText {
  pieces: TextPiece[];
  /** Whitespace-stripped concatenation of all pieces, CASE PRESERVED — the
   *  haystack. Case-insensitive scans lowercase this string at scan time
   *  (cheap: ≤ the per-page char budget); case-sensitive scans use it as-is.
   *  (v1 lowercased at build time, which made case-sensitive search compare
   *  a mixed-case needle against a lowercase haystack — always zero.) */
  normalized: string;
  /** normalized[i] → [pieceIdx, charIdxInPiece]; the match→rect bridge. */
  origins: Array<[number, number]>;
}

const textCache = new Map<string, PageText>();
const resultsCache = new Map<string, SearchOutcome>();

/** Cached page count — harness/test probe. */
export function cachedPageCount(): number {
  return textCache.size;
}

/** Cached result count — harness/test probe. */
export function cachedResultCount(): number {
  return resultsCache.size;
}

function evictOldest<T>(map: Map<string, T>, cap: number): void {
  while (map.size > cap) {
    const first = map.keys().next().value;
    if (first === undefined) break;
    map.delete(first);
  }
}

function pageCacheKey(originalIndex: number, rotation: number): string {
  return `${currentDocEpoch()}|${originalIndex}|${rotation}`;
}

/** Drop every cached page/result for the CURRENT document epoch (document
 *  swap hygiene; epoch keying already isolates the previous document). */
export function resetSearchCache(): void {
  const epoch = currentDocEpoch();
  for (const key of Array.from(textCache.keys())) {
    if (key.startsWith(`${epoch}|`)) textCache.delete(key);
  }
  resultsCache.clear();
}

// ---------------------------------------------------------------------------
// extraction (cached)
// ---------------------------------------------------------------------------

/** One text item → a TextPiece, mapped exactly like the canvas raster:
 *  viewport at scale 1 with the page's DISPLAY rotation, item transform
 *  composed on top. */
function piecesFromItems(
  items: Array<{ str: string; transform: number[]; width: number }>,
  viewportTransform: number[],
): TextPiece[] {
  const util = pdfjsUtil;
  if (!util) throw new Error('textSearch: pdf.js Util not initialised (ensureUtil must run first)');
  const out: TextPiece[] = [];
  for (const item of items) {
    if (!item.str) continue;
    // t = viewport ∘ item.transform → display space (top-left origin, scale 1)
    const t = util.transform(viewportTransform, item.transform);
    const ox = t[4];
    const oy = t[5];
    const hscale = Math.hypot(t[0], t[1]);
    const fs = Math.hypot(t[2], t[3]) || hscale || 1;
    if (!(hscale > 0) || !(item.width > 0)) {
      // zero-size runs (e.g. bare Tf with no glyph advance) contribute no
      // visible glyphs — skip before they produce degenerate zero-width rects
      if (!item.str.trim()) continue;
    }
    const hl = hscale || 1;
    const ux = t[0] / hl;
    const uy = t[1] / hl;
    out.push({ ox, oy, ux, uy, runLen: item.width, fs, str: item.str });
  }
  return out;
}

/** Baseline rect for a char span [cs, ce) of one piece — bbox of the four
 *  corners spanned by the sub-run (ascent above the baseline, descent below,
 *  projected along the run direction). Handles rotated/skewed runs. */
function pieceSpanRect(p: TextPiece, cs: number, ce: number, len: number): SearchRect {
  const t0 = (p.runLen * cs) / len;
  const t1 = (p.runLen * ce) / len;
  const nx = p.uy;
  const ny = -p.ux;
  const asc = p.fs * 0.85;
  const desc = p.fs * 0.25;
  // corners of the sub-run box: run start/end, each lifted by the ascent
  // (above baseline) and dropped by the descent (below), projected along
  // the run direction — a proper bbox for horizontal, vertical and skewed text
  const corners: Array<[number, number]> = [
    [p.ox + p.ux * t0 + nx * asc, p.oy + p.uy * t0 + ny * asc],
    [p.ox + p.ux * t1 + nx * asc, p.oy + p.uy * t1 + ny * asc],
    [p.ox + p.ux * t0 - nx * desc, p.oy + p.uy * t0 - ny * desc],
    [p.ox + p.ux * t1 - nx * desc, p.oy + p.uy * t1 - ny * desc],
  ];
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (const [cx, cy] of corners) {
    if (cx < bx0) bx0 = cx;
    if (cy < by0) by0 = cy;
    if (cx > bx1) bx1 = cx;
    if (cy > by1) by1 = cy;
  }
  return {
    x: Math.round(bx0 * 100) / 100,
    y: Math.round(by0 * 100) / 100,
    w: Math.round((bx1 - bx0) * 100) / 100,
    h: Math.round((by1 - by0) * 100) / 100,
  };
}

/** Extract + cache the positioned text of one page. Blank editor pages have
 *  no source page — the caller skips them before this runs. */
async function getPageText(pdfDoc: PdfDocumentProxy, page: PageInfo): Promise<PageText> {
  await ensureUtil();
  const key = pageCacheKey(page.originalIndex, page.rotation);
  const hit = textCache.get(key);
  if (hit) return hit;

  const doc = await pdfDoc.getPage(page.originalIndex + 1); // pdf.js is 1-based
  const viewport = doc.getViewport({ scale: 1, rotation: page.rotation });
  const content = await doc.getTextContent();

  const items: Array<{ str: string; transform: number[]; width: number }> = [];
  for (const raw of content.items) {
    if ('str' in raw && typeof raw.str === 'string') {
      items.push({
        str: raw.str,
        transform: raw.transform as number[],
        width: typeof raw.width === 'number' ? raw.width : 0,
      });
    }
  }
  const pieces = piecesFromItems(items, (viewport as unknown as { transform: number[] }).transform);

  // whitespace-normalized haystack (case preserved) + per-char origin bridge
  const normalizedChars: string[] = [];
  const origins: Array<[number, number]> = [];
  for (let pi = 0; pi < pieces.length; pi++) {
    const s = pieces[pi].str;
    for (let ci = 0; ci < s.length; ci++) {
      const ch = s[ci];
      if (/\s/.test(ch)) continue; // matching ignores whitespace (Chrome-style)
      normalizedChars.push(ch);
      origins.push([pi, ci]);
    }
  }

  const entry: PageText = {
    pieces,
    normalized: normalizedChars.join(''),
    origins,
  };
  textCache.set(key, entry);
  evictOldest(textCache, SEARCH_LIMITS.TEXT_CACHE_PAGES);
  return entry;
}

// ---------------------------------------------------------------------------
// matching
// ---------------------------------------------------------------------------

function stripQuery(query: string, caseSensitive: boolean): string {
  const stripped = query.replace(/\s+/g, '');
  return caseSensitive ? stripped : stripped.toLowerCase();
}
/** All rects covered by one normalized match range [ms, me). */
function rectsForRange(pagetext: PageText, ms: number, me: number): SearchRect[] {
  const rects: SearchRect[] = [];
  // group the span by piece, then one rect per contiguous char run per piece
  let i = ms;
  while (i < me) {
    const [pi, ] = pagetext.origins[i];
    let runEnd = i;
    while (runEnd < me) {
      const [pj, ] = pagetext.origins[runEnd];
      if (pj !== pi) break;
      runEnd++;
    }
    const piece = pagetext.pieces[pi];
    const len = piece.str.length;
    if (len > 0) {
      const cs = pagetext.origins[i][1];
      const ce = pagetext.origins[runEnd - 1][1] + 1;
      rects.push(pieceSpanRect(piece, cs, ce, len));
    }
    i = runEnd;
  }
  return rects;
}

function scanPage(
  pagetext: PageText,
  needle: string,
  caseSensitive: boolean,
  seqIndex: number,
  budget: { matches: SearchMatch[]; capped: boolean },
): void {
  if (!needle) return;
  const raw = pagetext.normalized;
  if (!raw) return;
  const hay = caseSensitive ? raw : raw.toLowerCase();
  let from = 0;
  while (budget.matches.length < SEARCH_LIMITS.MAX_MATCHES) {
    const at = hay.indexOf(needle, from);
    if (at === -1) return;
    budget.matches.push({ seqIndex, rects: rectsForRange(pagetext, at, at + needle.length) });
    from = at + Math.max(1, needle.length);
  }
  budget.capped = true;
}

// ---------------------------------------------------------------------------
// public search entry
// ---------------------------------------------------------------------------

export interface SearchRequest {
  pdfDoc: PdfDocumentProxy;
  pages: PageInfo[];
  query: string;
  caseSensitive: boolean;
}

const yieldToUi = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Search the whole document for `query`. Literal matching (ReDoS-safe by
 *  construction), soft-capped, cached per query. */
export async function searchDocument(req: SearchRequest): Promise<SearchOutcome> {
  const trimmed = req.query.trim();
  if (!trimmed) return { matches: [], status: 'too-short' };
  if (trimmed.length > SEARCH_LIMITS.QUERY_MAX_CHARS) {
    return { matches: [], status: 'too-long' };
  }

  // results key: epoch + query + case + full page signature (order & rotation
  // included) — any reorganization or rotation misses the cache by design
  const pagesSig = req.pages.map((p) => `${p.originalIndex}:${p.rotation}`).join('|');
  const resKey = `${currentDocEpoch()}|${req.caseSensitive ? 'c' : 'i'}|${trimmed}|${pagesSig}`;
  const cached = resultsCache.get(resKey);
  if (cached) return cached;

  const needle = stripQuery(trimmed, req.caseSensitive);
  if (!needle) return { matches: [], status: 'too-short' };

  const budget = { matches: [] as SearchMatch[], capped: false };
  const deadline = performance.now() + SEARCH_LIMITS.TIME_BUDGET_MS;
  let status: SearchStatus = 'done';

  let sinceYield = 0;
  for (let seq = 0; seq < req.pages.length; seq++) {
    const page = req.pages[seq];
    if (page.isBlank) continue;
    // scan the text we already have first, extract only when needed — a
    // re-query over cached pages must not pay a single getPage
    const key = pageCacheKey(page.originalIndex, page.rotation);
    let pagetext = textCache.get(key);
    if (!pagetext) {
      try {
        pagetext = await getPageText(req.pdfDoc, page);
      } catch {
        continue; // unreadable page contributes no matches (honest omission)
      }
    }
    if (pagetext.normalized.length > SEARCH_LIMITS.MAX_PAGE_CHARS) {
      // keep scanning but skip pages beyond the char budget: their matches
      // would be both unreliable to render and slow to collect
      continue;
    }
    scanPage(pagetext, needle, req.caseSensitive, seq, budget);
    if (budget.capped) {
      status = 'capped';
      break;
    }
    if (performance.now() > deadline) {
      status = 'timeout';
      break;
    }
    if (++sinceYield >= SEARCH_LIMITS.YIELD_EVERY_PAGES) {
      sinceYield = 0;
      await yieldToUi();
    }
  }

  const outcome: SearchOutcome = { matches: budget.matches, status };
  resultsCache.set(resKey, outcome);
  evictOldest(resultsCache, SEARCH_LIMITS.RESULTS_CACHE_QUERIES);
  return outcome;
}

// Util handle captured lazily so module import stays side-effect free in
// non-browser harnesses (getPdfJs does the same lazy pattern).
let pdfjsUtil: { transform(m1: number[], m2: number[]): number[] } | null = null;

/** Harness/test hook — injects the pdf.js Util namespace (the browser path
 *  resolves it from getPdfJs() on first extraction). */
export function __setUtilForTests(util: { transform(m1: number[], m2: number[]): number[] }): void {
  pdfjsUtil = util;
}

// resolved on first use in the browser; the harness may inject its own before
async function ensureUtil(): Promise<void> {
  if (pdfjsUtil) return;
  const lib = await getPdfJs();
  pdfjsUtil = (lib as unknown as { Util: { transform(m1: number[], m2: number[]): number[] } }).Util;
}
