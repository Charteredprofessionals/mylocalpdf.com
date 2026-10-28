// Drawboard-style ink engine — shared stroke geometry used by BOTH the canvas
// renderer and the PDF exporter, so what you see is exactly what exports.
//
//   solid   — the freehand polyline as captured
//   dashed  — the polyline cut into dash/gap runs by arc length
//   wavy    — a sine-displaced dense polyline along the path (hand-drawn wave)
//
// Also hosts the eraser geometry: stroke-level erase with polyline splitting,
// so dragging the eraser through the middle of a stroke leaves two surviving
// runs (like Drawboard's eraser on ink) instead of deleting the whole stroke.
//
// Pen/Marker rendering upgrade: solid pen + highlighter strokes render through
// perfect-freehand (inkOutlinePath) as filled variable-width outlines. The raw
// annotation points stay the stored source of truth; stylizeInk remains the
// geometry source for dashed/wavy styles and the degenerate single-point case.
// The PDF exporter draws the SAME filled outline for solid strokes (via
// inkOutlinePoints), so export parity is outline-true; only dashed/wavy and
// 1-point strokes still export through the stylizeInk centerline.

import { getStroke } from 'perfect-freehand';
import type { StrokeOptions, Vec2 } from 'perfect-freehand';

import type { InkStyle } from '@/state/types';

export interface Pt {
  x: number;
  y: number;
}

export interface StylizedStroke {
  /** Continuous polyline to draw (solid + wavy). */
  polyline: Pt[];
  /** Disconnected segments to draw (dashed). Empty for solid/wavy. */
  segments: Array<[Pt, Pt]>;
}

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Resample + Chaikin-smooth the raw pointer capture into a clean curve. */
function smoothPolyline(points: Pt[], iterations = 2): Pt[] {
  let pts = points;
  for (let it = 0; it < iterations; it++) {
    if (pts.length < 3) break;
    const next: Pt[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      next.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
      next.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

/** Dense sine wave along the path — amplitude/wavelength scale with the pen width. */
function wavify(points: Pt[], strokeWidth: number): Pt[] {
  if (points.length < 2) return points;
  const amplitude = Math.max(0.8, strokeWidth * 0.35);
  const wavelength = Math.max(6, strokeWidth * 4);
  const out: Pt[] = [points[0]];
  let carried = 0; // phase carry across vertices so the wave is continuous
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = dist(a, b);
    if (segLen < 1e-6) continue;
    const ux = (b.x - a.x) / segLen;
    const uy = (b.y - a.y) / segLen;
    // unit normal (left of direction)
    const nx = -uy;
    const ny = ux;
    const step = Math.max(1.2, wavelength / 8);
    for (let s = step / 2; s < segLen; s += step) {
      const phase = (carried + s) / wavelength * Math.PI * 2;
      const off = Math.sin(phase) * amplitude;
      out.push({ x: a.x + ux * s + nx * off, y: a.y + uy * s + ny * off });
    }
    carried += segLen;
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Walk the polyline and cut it into dash/gap runs by arc length. */
function dashify(points: Pt[], strokeWidth: number): Array<[Pt, Pt]> {
  if (points.length < 2) return [];
  const dash = Math.max(2, strokeWidth * 2.5);
  const gap = Math.max(2, strokeWidth * 2);
  const segments: Array<[Pt, Pt]> = [];
  let cursor = points[0];
  let idx = 1;
  let inDash = true;
  let remaining = dash;
  let guard = 0;
  while (idx < points.length && guard++ < 100_000) {
    const target = points[idx];
    const segLen = dist(cursor, target);
    if (segLen <= 1e-9) {
      idx++;
      continue;
    }
    if (segLen <= remaining) {
      // consume the whole vertex-to-vertex run
      if (inDash) segments.push([cursor, target]);
      remaining -= segLen;
      cursor = target;
      idx++;
      if (remaining <= 1e-9) {
        inDash = !inDash;
        remaining = inDash ? dash : gap;
      }
    } else {
      // split inside the run
      const t = remaining / segLen;
      const mid = { x: cursor.x + (target.x - cursor.x) * t, y: cursor.y + (target.y - cursor.y) * t };
      if (inDash) segments.push([cursor, mid]);
      cursor = mid;
      remaining -= segLen;
      inDash = !inDash;
      remaining = inDash ? dash : gap;
    }
  }
  return segments;
}

/**
 * Stylize a captured freehand stroke. Solid strokes are Chaikin-smoothed (2
 * iterations — subtle, keeps fidelity); wavy strokes are smoothed first, then
 * wave-displaced; dashed strokes are smoothed then cut into runs.
 */
export function stylizeInk(points: Pt[], style: InkStyle | undefined, strokeWidth: number): StylizedStroke {
  const eff = style ?? 'solid';
  if (points.length === 0) return { polyline: [], segments: [] };
  if (points.length === 1) return { polyline: points, segments: [] };
  const smooth = smoothPolyline(points);
  if (eff === 'wavy') return { polyline: wavify(smooth, strokeWidth), segments: [] };
  if (eff === 'dashed') return { polyline: [], segments: dashify(smooth, strokeWidth) };
  return { polyline: smooth, segments: [] };
}

// ---------------------------------------------------------------------------
// Perfect-freehand outlines — the polished render path for Pen + Marker ink.
//
// The stored annotation points remain the single source of truth (data model
// unchanged); at render time they are run through getStroke() to produce a
// filled variable-width outline, converted to an SVG path with the canonical
// getSvgPathFromStroke pattern (M + quadratic midpoint pairs + Z). The PDF
// exporter keeps drawing the stylized centerline from stylizeInk, so export
// parity is centerline-based for now.
// ---------------------------------------------------------------------------

/** Pen ink: round caps, velocity-simulated pressure, moderate taper thinning. */
export function penStrokeOptions(size: number): StrokeOptions {
  return {
    size,
    thinning: 0.45,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: true,
    last: true,
  };
}

/** Marker/highlighter ink: constant width, flat (butt) caps, no tapering. */
export function markerStrokeOptions(size: number): StrokeOptions {
  return {
    size,
    thinning: 0,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: false,
    start: { cap: false },
    end: { cap: false },
    last: true,
  };
}

/** Canonical perfect-freehand → SVG path conversion (quadratic midpoint pairs). */
export function getSvgPathFromStroke(stroke: Vec2[]): string {
  if (stroke.length === 0) return '';
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  const parts: Array<string | number> = ['M', r2(stroke[0][0]), r2(stroke[0][1]), 'Q'];
  for (let i = 0; i < stroke.length; i++) {
    const [x0, y0] = stroke[i];
    const [x1, y1] = stroke[(i + 1) % stroke.length];
    parts.push(r2(x0), r2(y0), r2((x0 + x1) / 2), r2((y0 + y1) / 2));
  }
  parts.push('Z');
  return parts.join(' ');
}

export interface InkOutlinePath {
  /** Filled-outline path data (M/Q pairs + Z), relative to the outline bbox origin. */
  d: string;
  /** Outline bounding box in annotation (page) space — includes the half-width bulge. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Raw perfect-freehand contour for a captured stroke — the exporter-facing
 * twin of inkOutlinePath. Returns the untransformed outline polygon (stored/
 * display space, y-down) so the exporter can map each vertex to PDF user
 * space itself (per-vertex mapping survives page /Rotate, which bbox-relative
 * path deltas cannot). Returns null for degenerate inputs (fewer than 2
 * points, or a collapsed outline) so callers can fall back to the classic
 * stylizeInk centerline. Must be called with the SAME options the canvas
 * renderer uses (penStrokeOptions / markerStrokeOptions) — parity by
 * construction depends on it.
 */
export function inkOutlinePoints(points: Pt[], options: StrokeOptions): Vec2[] | null {
  if (points.length < 2) return null;
  const outline = getStroke(points, options);
  if (outline.length < 3) return null;
  return outline;
}

/**
 * Build the perfect-freehand filled outline for a captured stroke and convert
 * it to an SVG path (coordinates relative to the outline's own bbox so callers
 * can lay it out like any other annotation geometry). Returns null for
 * degenerate inputs (fewer than 2 points, or a collapsed outline) so callers
 * can fall back to the classic stylizeInk polyline rendering.
 */
export function inkOutlinePath(points: Pt[], options: StrokeOptions): InkOutlinePath | null {
  if (points.length < 2) return null;
  const outline = getStroke(points, options);
  if (outline.length < 3) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outline) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const d = getSvgPathFromStroke(outline.map(([x, y]): Vec2 => [x - minX, y - minY]));
  return { d, minX, minY, maxX, maxY };
}

/** Squared distance from p to segment ab (avoids a sqrt per candidate). */
function sqDistToSegment(p: Pt, a: Pt, b: Pt): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const lenSq = abx * abx + aby * aby;
  let t = lenSq > 0 ? (apx * abx + apy * aby) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  return dx * dx + dy * dy;
}

/** Min distance from pt to the eraser path (polyline). */
export function distToPath(pt: Pt, path: Pt[]): number {
  if (path.length === 0) return Infinity;
  if (path.length === 1) return dist(pt, path[0]);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const d2 = sqDistToSegment(pt, path[i - 1], path[i]);
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

export interface EraseResult<T extends { id: string; points: Pt[] }> {
  /** Annotations unchanged by this erase pass. */
  kept: T[];
  /** Annotations fully erased. */
  removedIds: string[];
  /** Surviving runs of partially erased strokes (split strokes). */
  added: Array<Omit<T, 'id'>>;
  erasedCount: number;
}

/**
 * Stroke-level erase with polyline splitting: ink is erased where the eraser
 * path comes within `radius` of a stroke — hit-testing BOTH the captured
 * vertices AND the segments between them (sampled every couple of points), so
 * a sweep that crosses between two sparse vertices still cuts the line the
 * way Drawboard's eraser cuts real ink. Surviving vertices regroup into
 * contiguous runs; a stroke with no survivors is removed outright.
 */
export function eraseInkPass<T extends { id: string; points: Pt[]; strokeWidth: number }>(
  strokes: T[],
  path: Pt[],
  radius: number,
): EraseResult<T> {
  const kept: T[] = [];
  const removedIds: string[] = [];
  const added: Array<Omit<T, 'id'>> = [];
  let erasedCount = 0;

  for (const stroke of strokes) {
    const hitRadius = radius + stroke.strokeWidth / 2;
    const pts = stroke.points;
    const hitV: boolean[] = new Array(pts.length).fill(false);
    let hit = false;
    for (let i = 0; i < pts.length; i++) {
      if (distToPath(pts[i], path) <= hitRadius) {
        hitV[i] = true;
        hit = true;
      }
    }
    // segment sampling — a crossing between two vertices cuts both ends
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const segLen = dist(a, b);
      if (segLen <= 2) continue; // dense enough that vertex tests cover it
      const steps = Math.min(200, Math.ceil(segLen / 2));
      for (let s = 1; s < steps && !(hitV[i - 1] && hitV[i]); s++) {
        const t = s / steps;
        const probe = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (distToPath(probe, path) <= hitRadius) {
          hitV[i - 1] = true;
          hitV[i] = true;
          hit = true;
        }
      }
    }
    if (!hit) {
      kept.push(stroke);
      continue;
    }
    erasedCount++;
    // maximal surviving runs
    const runs: Pt[][] = [];
    let run: Pt[] = [];
    for (let i = 0; i < pts.length; i++) {
      if (!hitV[i]) {
        run.push(pts[i]);
      } else if (run.length) {
        runs.push(run);
        run = [];
      }
    }
    if (run.length) runs.push(run);
    const alive = runs.filter((r) => (pts.length === 1 ? r.length >= 1 : r.length >= 2));
    if (alive.length === 0) {
      removedIds.push(stroke.id);
      continue;
    }
    for (const runPts of alive) {
      added.push({ ...stroke, points: runPts });
    }
    removedIds.push(stroke.id); // replaced by the split runs below
  }

  return { kept, removedIds, added, erasedCount };
}
