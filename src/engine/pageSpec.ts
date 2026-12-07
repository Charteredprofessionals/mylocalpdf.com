// Online2PDF-grade page-spec parser (benchmark parity work, 2026-12).
//
// WHY: online2pdf.com's page-composition field (documented at
// /features/pagecomposition) accepts a richer syntax than the legacy
// parseRanges(): open-ended ranges, reversed ranges, a last-page symbol,
// arithmetic step continuation and blank-page insertion. This module is the
// ONE parser for every page-selection surface (Extract, Split groups,
// Compress page scope) so the syntax behaves identically everywhere.
//
// Syntax (1-based page numbers; ORDER AND DUPLICATES ARE PRESERVED — the
// output sequence is exactly the sequence typed, like online2pdf):
//   5          page 5
//   1-4        pages 1..4
//   5-1        REVERSED range — output order 5,4,3,2,1
//   3-         open-ended, page 3 through the last page
//   #          the last page
//   3-#        page 3 through the last page
//   #-1        all pages reversed
//   1,3...     step continuation — repeats the deltas between the preceding
//              numbers cyclically: odd pages here (1,3,5,7…)
//   2,4...     even pages
//   5,6,8...   5,6,8,9,11,12,14,15… (+1,+2 cycle, online2pdf v10.2 changelog)
//   0          a BLANK page inserted at this position (returned as -1; the
//              extract/export cores materialize it as a real blank page)
// Out-of-range numbers, unparsable tokens and #-only inputs on empty
// documents are ignored (the UI hint shows the resulting count).

import type { PageInfo } from '@/state/types';

/** Blank-page marker returned for a `0` token. */
export const BLANK_PAGE = -1;

/** Hard cap so pathological input can never balloon the output array. */
const MAX_ENTRIES = 10000;

const RANGE_RE = /^(\d+|#)\s*-\s*(\d+|#)$/;
const OPEN_RE = /^(\d+|#)\s*-$/;
const NUM_RE = /^\d+$/;

function resolveToken(t: string, pageCount: number): number | null {
  if (t === '#') return Math.max(1, pageCount);
  if (!NUM_RE.test(t)) return null;
  const n = parseInt(t, 10);
  if (n === 0) return 0; // blank marker (valid at any pageCount)
  if (n < 1 || n > pageCount) return null;
  return n;
}

/** Range/open-end endpoint: numeric values CLAMP into the document (legacy
 *  parseRanges behavior — "1-999" on a 10-page doc yields pages 1-10); 0 and
 *  garbage stay invalid. */
function resolveEndpoint(t: string, pageCount: number): number | null {
  if (t === '#') return Math.max(1, pageCount);
  if (!NUM_RE.test(t)) return null;
  const n = parseInt(t, 10);
  if (n < 1) return null;
  return Math.min(pageCount, n);
}

/** Emit pages a..b (either direction, inclusive, clamped to the document). */
function emitRange(out: number[], aRaw: number, bRaw: number, pageCount: number): void {
  let a = Math.max(1, Math.min(pageCount, aRaw));
  let b = Math.max(1, Math.min(pageCount, bRaw));
  const step = a <= b ? 1 : -1;
  for (let i = a; i !== b + step; i += step) {
    out.push(i - 1);
    if (out.length >= MAX_ENTRIES) return;
  }
}

/**
 * Parse a page-spec string into store positions (0-based) in the exact order
 * typed; -1 marks a blank page. `pageCount` is the CURRENT sequence length.
 */
export function parsePageSpec(input: string, pageCount: number): number[] {
  const out: number[] = [];
  if (!input || !input.trim() || pageCount < 1) return out;
  const tokens = input.split(',').map((s) => s.trim()).filter(Boolean);
  // Numeric seeds seen since the last `...` group — drive the continuation.
  let seeds: number[] = [];

  const flushDots = (): void => {
    if (seeds.length < 2) {
      // Fall back to the last two emitted pages: "1-3..." continues +1
      // (1,2,3,4,5…), "8,9..." without accumulated seeds behaves the same.
      const tail = out.slice(-2);
      if (tail.length < 2 || tail.some((v) => v < 0)) return;
      seeds = [tail[0] + 1, tail[1] + 1];
    }
    const deltas: number[] = [];
    for (let i = 1; i < seeds.length; i++) deltas.push(seeds[i] - seeds[i - 1]);
    if (deltas.every((d) => d === 0)) return; // constant "sequence" — nothing to continue
    let cur = seeds[seeds.length - 1];
    let di = 0;
    while (out.length < MAX_ENTRIES) {
      cur += deltas[di % deltas.length];
      di++;
      if (cur < 1 || cur > pageCount) break;
      out.push(cur - 1);
    }
    seeds = [];
  };

  for (const token of tokens) {
    // Step continuation: "3..." glued to a number/range, or a bare "...".
    const dots = token.endsWith('...');
    const body = dots ? token.slice(0, -3).trim() : token;
    if (dots) {
      if (body) {
        const m = body.match(RANGE_RE);
        if (m) {
          const a = resolveEndpoint(m[1], pageCount);
          const b = resolveEndpoint(m[2], pageCount);
          if (a !== null && b !== null) {
            // "1-3..." → flushDots falls back to the last two emitted pages
            // and continues the natural sequence (1,2,3,4,5…).
            emitRange(out, a, b, pageCount);
          }
        } else {
          const n = resolveEndpoint(body, pageCount);
          if (n !== null) {
            out.push(n - 1);
            seeds.push(n);
          }
        }
      }
      flushDots();
      continue;
    }
    const open = token.match(OPEN_RE);
    if (open) {
      const a = resolveEndpoint(open[1], pageCount);
      if (a !== null) emitRange(out, a, pageCount, pageCount);
      seeds = [];
      continue;
    }
    const range = token.match(RANGE_RE);
    if (range) {
      const a = resolveEndpoint(range[1], pageCount);
      const b = resolveEndpoint(range[2], pageCount);
      if (a !== null && b !== null) emitRange(out, a, b, pageCount);
      seeds = [];
      continue;
    }
    const n = resolveToken(token, pageCount);
    if (n === null) continue; // unparsable / out of range — ignored
    out.push(n === 0 ? BLANK_PAGE : n - 1);
    seeds = n > 0 ? [...seeds, n] : []; // blanks never participate in steps
    if (out.length >= MAX_ENTRIES) return out.slice(0, MAX_ENTRIES);
  }
  return out.slice(0, MAX_ENTRIES);
}

/**
 * Materialize a parsePageSpec() selection over a PageInfo list: reorders,
 * subsets, duplicates, and turns -1 markers into synthetic blank pages sized
 * from the nearest real neighbor (previous selected page, else next, else the
 * first real page, else A4). Powers Compress page scope (both the live-doc
 * and exported-state rasterize paths) and keeps rasterizeToPdfBytes' blank
 * contract (isBlank → addPage only, no render).
 */
export function applyPageSelection(list: PageInfo[], selection: number[]): PageInfo[] {
  const A4 = { width: 595, height: 842 };
  const arr: Array<PageInfo | null> = selection.map((i) =>
    i >= 0 && i < list.length ? list[i] : null,
  );
  let lastReal: PageInfo | null = null;
  for (let k = 0; k < arr.length; k++) {
    if (arr[k]) {
      lastReal = arr[k];
      continue;
    }
    let size = lastReal;
    if (!size) {
      for (let m = k + 1; m < arr.length; m++) {
        if (arr[m]) {
          size = arr[m];
          break;
        }
      }
    }
    const w = Math.round(size ? size.width : list[0]?.width ?? A4.width);
    const h = Math.round(size ? size.height : list[0]?.height ?? A4.height);
    arr[k] = {
      index: -1,
      originalIndex: -1,
      width: w,
      height: h,
      rotation: 0,
      baseRotation: 0,
      isBlank: true,
    };
  }
  return arr as PageInfo[];
}
