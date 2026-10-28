/**
 * Offline parity harness for the outline-true ink exporter (Task 30-A).
 *
 * Drives the REAL exportModifiedPdf blank-document path (no browser, no
 * pdfjs) with pen + highlighter strokes on a rot-0 and a rot-90 page, then
 * decompresses the saved content streams and proves:
 *   (1) every path coordinate — after applying the active CTM — lands inside
 *       the page MediaBox (±2pt); catches a broken anchor/y-negation in the
 *       drawSvgPath mapping;
 *   (2) for each stroke, the OLD exporter's centerline (stylizeInk mapped
 *       through the same displayPointToUser) lies INSIDE the new outline
 *       fill's subpath bbox (± stroke half-width) — the outline must wrap
 *       the same geometry the centerline used to draw;
 *   (3) outline structure: solid strokes → closed filled cubic subpaths;
 *   (4) export determinism: two exports of the same session byte-identical.
 *
 * Parser notes: pdf-lib emits SVG Q curves as PDF cubics in the REFLECTED
 * forms 'v' (first control = current point) and 'y' (second control =
 * endpoint) beside plain 'c'. Path coords are PRE-CTM (the exporter relies
 * on drawSvgPath's scale(1,-1) cm), so points are pushed through the active
 * CTM (q/Q/cm tracked) before any geometry assertion.
 *
 * Also writes public/ink-outline-check.pdf so the exported result can be
 * eyeballed in the app viewer.
 *
 * Run: bun scripts/check_ink_outline.ts
 */
import { writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

import { exportModifiedPdf } from '@/engine/pdfExporter';
import { stylizeInk } from '@/engine/ink';
import { displayPointToUser } from '@/engine/geometry';
import type { AnyAnnotation, DrawAnnotation, PageInfo } from '@/state/types';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail = ''): void {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name} ${detail}`);
  }
}

/** Dense S-curve sample in display space (like a captured pointer path). */
function sCurve(x0: number, y0: number, w: number, h: number, n = 60): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({ x: x0 + w * t, y: y0 + h * (0.5 - 0.5 * Math.cos(t * Math.PI * 2)) });
  }
  return pts;
}

function zigzag(x0: number, y0: number, w: number, n = 40): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= n; i++) {
    pts.push({ x: x0 + (w * i) / n, y: y0 + (i % 2 === 0 ? -6 : 6) });
  }
  return pts;
}

const PW = 612;
const PH = 792;

const pages: PageInfo[] = [
  { index: 0, originalIndex: 0, width: PW, height: PH, rotation: 0, baseRotation: 0, isBlank: true },
  { index: 1, originalIndex: 1, width: PW, height: PH, rotation: 90, baseRotation: 0, isBlank: true },
];

// Strokes live in DISPLAY space (page top-left origin, y-down, post-rotation).
// Page 2 is rotated 90° — its display area is 792×612.
const strokes: DrawAnnotation[] = [
  {
    id: 'ink-pen-s',
    type: 'draw', tool: 'pen', color: '#ef4444', strokeWidth: 2.5, style: 'solid',
    pageIndex: 0, x: 100, y: 150, width: 300, height: 120,
    points: sCurve(100, 150, 300, 120),
  },
  {
    id: 'ink-pen-wide',
    type: 'draw', tool: 'pen', color: '#111111', strokeWidth: 8, style: 'solid',
    pageIndex: 0, x: 100, y: 420, width: 320, height: 12,
    points: zigzag(100, 420, 320),
  },
  {
    id: 'ink-hl',
    type: 'draw', tool: 'highlight', color: '#fde047', strokeWidth: 14, style: 'solid',
    pageIndex: 1, x: 80, y: 200, width: 500, height: 10,
    points: sCurve(80, 200, 500, 10),
  },
  {
    id: 'ink-pen-rot',
    type: 'draw', tool: 'pen', color: '#2563eb', strokeWidth: 3, style: 'solid',
    pageIndex: 1, x: 120, y: 420, width: 380, height: 60,
    points: sCurve(120, 420, 380, 60),
  },
];

const annotations: AnyAnnotation[] = strokes;

// --- reference centerline (the OLD exporter output), mapped like drawSeg did ---
const centerlines = strokes.map((s) => {
  const page = pages[s.pageIndex];
  const styl = stylizeInk(s.points, s.style, s.strokeWidth);
  const mapped: Array<{ x: number; y: number }> = [];
  for (const p of styl.polyline) mapped.push(displayPointToUser(p.x, p.y, page.width, page.height, page.rotation));
  for (const [a] of styl.segments) mapped.push(displayPointToUser(a.x, a.y, page.width, page.height, page.rotation));
  return { s, page, mapped };
});

const bytes = await exportModifiedPdf({ fileName: 'ink-outline-check.pdf', sourceBytes: null, pages, annotations });
const bytes2 = await exportModifiedPdf({ fileName: 'ink-outline-check.pdf', sourceBytes: null, pages, annotations });

check(Buffer.from(bytes).equals(Buffer.from(bytes2)), 'export deterministic (two runs byte-identical)');

// --- collect + inflate all streams (per-stream = per attribution unit) ---
const raw = Buffer.from(bytes).toString('latin1');
const streams: Buffer[] = [];
const re = /stream\r?\n/g;
let m: RegExpExecArray | null;
while ((m = re.exec(raw)) !== null) {
  const end = raw.indexOf('endstream', m.index);
  if (end < 0) break;
  streams.push(Buffer.from(raw.slice(m.index + m[0].length, end), 'latin1'));
}

type Mx = [number, number, number, number, number, number]; // a b c d e f
const IDENT: Mx = [1, 0, 0, 1, 0, 0];
function mul(n: Mx, o: Mx): Mx {
  // PDF: CTM' = cm × CTM; point p' = CTM' · p
  return [
    n[0] * o[0] + n[1] * o[2], n[0] * o[1] + n[1] * o[3],
    n[2] * o[0] + n[3] * o[2], n[2] * o[1] + n[3] * o[3],
    n[4] * o[0] + n[5] * o[2] + o[4], n[4] * o[1] + n[5] * o[3] + o[5],
  ];
}
function apply(m: Mx, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

interface Sub { page: number; coords: Array<[number, number]>; closed: boolean; filled: boolean; cubics: number }
const subpaths: Sub[] = [];
const TOKEN =
  /(-?[\d.]+)\s+(-?[\d.]+)\s+(m|l)\b|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(c)\b|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(v|y)\b|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(cm)\b|(q|Q|h|f|S|n)\s*$/gm;

let pageIdx = 0;
for (const s of streams) {
  let pageOps = '';
  try {
    pageOps = inflateSync(s).toString('latin1');
  } catch {
    continue;
  }
  if (!/(^|\s)(m|c|v|y|f)\b/.test(pageOps)) continue;
  let ctm: Mx = IDENT;
  const stack: Mx[] = [];
  let cur: Omit<Sub, 'page'> | null = null;
  const flush = () => {
    if (cur && cur.coords.length > 1) subpaths.push({ page: pageIdx, ...cur });
    cur = null;
  };
  for (const tok of pageOps.matchAll(TOKEN)) {
    if (tok[3]) {
      const [x, y] = apply(ctm, parseFloat(tok[1]), parseFloat(tok[2]));
      if (tok[3] === 'm') {
        flush();
        cur = { coords: [[x, y]], closed: false, filled: false, cubics: 0 };
      } else if (cur) cur.coords.push([x, y]);
    } else if (tok[10]) {
      if (cur) {
        cur.cubics++;
        for (const [i, j] of [[4, 5], [6, 7], [8, 9]] as const) {
          cur.coords.push(apply(ctm, parseFloat(tok[i]), parseFloat(tok[j])));
        }
      }
    } else if (tok[15]) {
      if (cur) {
        cur.cubics++;
        cur.coords.push(apply(ctm, parseFloat(tok[11]), parseFloat(tok[12])));
        cur.coords.push(apply(ctm, parseFloat(tok[13]), parseFloat(tok[14])));
      }
    } else if (tok[22]) {
      ctm = mul(
        [parseFloat(tok[16]), parseFloat(tok[17]), parseFloat(tok[18]), parseFloat(tok[19]), parseFloat(tok[20]), parseFloat(tok[21])],
        ctm,
      );
    } else if (tok[23] === 'q') {
      stack.push(ctm);
    } else if (tok[23] === 'Q') {
      ctm = stack.pop() ?? IDENT;
    } else if (tok[23] === 'h' && cur) {
      cur.closed = true;
    } else if ((tok[23] === 'f' || tok[23] === 'S' || tok[23] === 'n') && cur) {
      if (tok[23] === 'f') cur.filled = true;
      flush();
    }
  }
  flush();
  pageIdx++;
}

// MediaBox (blank doc → every page 612×792) — page dicts live in compressed
// object streams (useObjectStreams), so search the INFLATED text, not raw
let allInflated = '';
for (const s of streams) {
  try {
    allInflated += inflateSync(s).toString('latin1');
  } catch {
    /* not flate — skip */
  }
}
check(/MediaBox\s*\[\s*0\s+0\s+612\s+792\s*\]/.test(allInflated), 'MediaBox 612x792 present');

const outlineCount = subpaths.filter((sp) => sp.filled && sp.closed && sp.cubics > 10).length;
check(outlineCount >= 4, `four outline fills parsed (found ${outlineCount})`);
const cubicTotal = subpaths.reduce((s2, sp) => s2 + sp.cubics, 0);
check(cubicTotal >= 200, `outline cubic segments dense (found ${cubicTotal})`);

// (1) all path coords inside MediaBox ±2 (after CTM)
let out = 0;
let total = 0;
for (const sp of subpaths) {
  for (const [x, y] of sp.coords) {
    total++;
    if (x < -2 || x > PW + 2 || y < -2 || y > PH + 2) out++;
  }
}
check(out === 0 && total > 100, `all path coords inside MediaBox (${total} pts, ${out} out)`);

// (2) per-stroke containment: mapped centerline inside the matched outline bbox
for (const { s, page, mapped } of centerlines) {
  const cxs = mapped.map((p) => p.x);
  const cys = mapped.map((p) => p.y);
  const cb = { x0: Math.min(...cxs), x1: Math.max(...cxs), y0: Math.min(...cys), y1: Math.max(...cys) };
  const candidates = subpaths.filter((sp) => sp.page === page.index && sp.filled && sp.cubics > 10);
  let best: Sub | null = null;
  let bestScore = Infinity;
  for (const sp of candidates) {
    const xs = sp.coords.map((c) => c[0]);
    const ys = sp.coords.map((c) => c[1]);
    const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const score =
      Math.max(0, Math.max(cb.x0 - b.x0, b.x1 - cb.x1)) +
      Math.max(0, Math.max(cb.y0 - b.y0, b.y1 - cb.y1));
    if (score < bestScore) {
      bestScore = score;
      best = sp;
    }
  }
  if (!best) {
    check(false, `outline found for stroke ${s.id}`);
    continue;
  }
  const xs = best.coords.map((c) => c[0]);
  const ys = best.coords.map((c) => c[1]);
  const margin = s.strokeWidth / 2 + 1.5; // half-width + rounding tolerance
  const insideX = Math.min(...xs) <= cb.x0 + margin && Math.max(...xs) >= cb.x1 - margin;
  const insideY = Math.min(...ys) <= cb.y0 + margin && Math.max(...ys) >= cb.y1 - margin;
  const gap =
    Math.max(Math.min(...xs) - cb.x0, cb.x1 - Math.max(...xs), Math.min(...ys) - cb.y0, cb.y1 - Math.max(...ys));
  check(insideX && insideY && gap <= margin, `centerline wrapped by outline for ${s.id} (gap ${gap.toFixed(2)}pt ≤ ${margin.toFixed(2)}pt)`);
}

// (3) rot-90 page really got ops (mapping exercised the rotation branch)
const rotPageSubs = subpaths.filter((sp) => sp.page === 1 && sp.filled);
check(rotPageSubs.length >= 2, `rot-90 page carries both outline fills (${rotPageSubs.length})`);

writeFileSync('public/ink-outline-check.pdf', bytes);
console.log('wrote public/ink-outline-check.pdf for visual check');

console.log(`CHECK-INK-OUTLINE: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
