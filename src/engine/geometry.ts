// Rotation geometry helpers.
// Annotations are stored in per-page DISPLAY space (top-left origin, y-down,
// dimensions AFTER user rotation). At export time we must convert to PDF
// user space (bottom-left origin, y-up, UN-rotated page coords) because
// pdf-lib draws in unrotated coordinates while the page carries /Rotate.
//
// Derived mapping (verified by corner tracing for /Rotate 0/90/180/270):
//   rect (xd,yd,wd,hd) on display of page W×H ->
//     rot 0:   x=xd,        y=H-yd-hd,   w=wd, h=hd, textRot=0
//     rot 90:  x=yd,        y=xd,        w=hd, h=wd, textRot=90
//     rot 180: x=W-xd-wd,   y=H-yd-hd,   w=wd, h=hd, textRot=180
//     rot 270: x=W-yd-hd,   y=H-xd-wd,   w=hd, h=wd, textRot=270

import type { Rotation } from '@/state/types';

export interface UserRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
}

export interface XY {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Revision-cloud geometry — shared by the canvas renderer (PageCanvas) and the
// PDF exporter so the exported arcs match the on-screen preview exactly.
//
// A revision cloud is a closed polygon whose every edge is replaced by a run
// of equal arcs bulging TOWARD the shape's centroid (construction-drawing
// convention: the bumps curl toward the marked region). Bump size derives from
// edge length (clamp(len/6, 6..20) display pt) divided by the annotation's
// bumpDensity knob (0.5–2.5 — higher = denser), so the slider scales both the
// target size and the clamp band; each edge is tiled with whole arcs so a run
// always lands exactly on the next vertex. Every arc is ONE
// cubic Bezier (standard circular-arc approximation), which is valid both as
// SVG path data ('C' commands) and as a PDF path via pdf-lib drawSvgPath.
// ---------------------------------------------------------------------------

export interface CloudCubic {
  p0: XY; // arc start (on the base polygon edge)
  c1: XY; // first control handle
  c2: XY; // second control handle
  p3: XY; // arc end (on the base polygon edge)
}

/** Bump-size band (display pt) — tiny edges still get ≥2 visible bumps. */
const CLOUD_MIN_R = 6;
const CLOUD_MAX_R = 20;

/** Cubic-Bezier revision-cloud outline through the given closed polygon.
 * Returns arcs in ABSOLUTE display space (y-down, page top-left origin). */
export function buildCloudArcs(vertices: XY[], bumpDensity = 1): CloudCubic[] {
  const ring = vertices.slice();
  // tolerate a duplicated closing vertex (polygon pipelines sometimes store one)
  if (ring.length >= 2) {
    const f = ring[0];
    const l = ring[ring.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) < 0.01) ring.pop();
  }
  const m = ring.length;
  if (m < 3) return [];
  // density knob (clamped 0.5–2.5): divides the per-edge target bump size and
  // scales the clamp band with it, so the slider has a consistent perceptual
  // effect (≈2× more/fewer bumps) at every edge length. 1 = exactly the
  // original auto sizing.
  const density = Math.min(2.5, Math.max(0.5, Number(bumpDensity) || 1));
  const minR = CLOUD_MIN_R / density;
  const maxR = CLOUD_MAX_R / density;
  let cx = 0;
  let cy = 0;
  for (const v of ring) {
    cx += v.x;
    cy += v.y;
  }
  cx /= m;
  cy /= m;
  const arcs: CloudCubic[] = [];
  for (let i = 0; i < m; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % m];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    // target bump size from the edge length, then fit whole arcs per edge
    const rTarget = Math.min(maxR, Math.max(minR, (len / 6) / density));
    const count = Math.max(2, Math.round(len / (2 * rTarget)));
    const chord = len / count; // actual chord ≈ 2·rTarget
    const sag = chord * 0.58; // semicircle-ish bulge (a true semicircle = 0.5)
    const ex = (b.x - a.x) / len;
    const ey = (b.y - a.y) / len;
    // inward unit normal — the side of the edge the centroid lies on
    let ux = -ey;
    let uy = ex;
    if (ux * (cx - a.x) + uy * (cy - a.y) < 0) {
      ux = -ux;
      uy = -uy;
    }
    // circle through a,b with sagitta `sag`
    const R = (chord * chord / 4 + sag * sag) / (2 * sag);
    // half sweep from arc start to the apex (may exceed 90° for sag > R)
    const psi = Math.atan2(chord / 2, R - sag);
    // cubic handle for a circular arc of sweep `psi` (standard approximation)
    const handle = (4 / 3) * R * Math.tan(psi / 4);
    const tE = (R - sag) / R; // tangent e-component (along the edge)
    const tU = chord / (2 * R); // tangent u-component (toward the apex)
    const tAx = tE * ex + tU * ux; // unit tangent at each arc start (T_a)
    const tAy = tE * ey + tU * uy;
    const tBx = tE * ex - tU * ux; // unit tangent at each arc end (T_b, u flips)
    const tBy = tE * ey - tU * uy;
    for (let k = 0; k < count; k++) {
      const s0x = a.x + ex * chord * k;
      const s0y = a.y + ey * chord * k;
      const s1x = a.x + ex * chord * (k + 1);
      const s1y = a.y + ey * chord * (k + 1);
      // apex (exact) + midpoint of the chord
      const apx = (s0x + s1x) / 2 + ux * sag;
      const apy = (s0y + s1y) / 2 + uy * sag;
      // bump split at the apex into two cubics (a→apex, apex→b): the tangent
      // at the apex is exactly the edge direction, and each half-sweep stays
      // ≤ ~100°, keeping the Bezier approximation visually exact
      arcs.push({
        p0: { x: s0x, y: s0y },
        c1: { x: s0x + handle * tAx, y: s0y + handle * tAy },
        c2: { x: apx - handle * ex, y: apy - handle * ey },
        p3: { x: apx, y: apy },
      });
      arcs.push({
        p0: { x: apx, y: apy },
        c1: { x: apx + handle * ex, y: apy + handle * ey },
        c2: { x: s1x - handle * tBx, y: s1y - handle * tBy },
        p3: { x: s1x, y: s1y },
      });
    }
  }
  return arcs;
}

/**
 * SVG path data ("M … C … Z") for the closed revision cloud through
 * `vertices`. Coordinates are emitted relative to `origin` (default 0,0) so
 * callers can produce bbox-relative paths for SVG rendering AND for
 * pdf-lib drawSvgPath (which expects y-down deltas from its anchor — the
 * polygon export uses the same display-delta convention).
 */
export function cloudPathData(
  vertices: XY[],
  origin: XY = { x: 0, y: 0 },
  bumpDensity = 1,
): string {
  const arcs = buildCloudArcs(vertices, bumpDensity);
  if (!arcs.length) return '';
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const px = (p: XY) => `${r2(p.x - origin.x)} ${r2(p.y - origin.y)}`;
  let d = `M ${px(arcs[0].p0)}`;
  for (const a of arcs) d += ` C ${px(a.c1)} ${px(a.c2)} ${px(a.p3)}`;
  return `${d} Z`;
}

export function effectiveDims(width: number, height: number, rotation: Rotation) {
  return rotation === 90 || rotation === 270
    ? { width: height, height: width }
    : { width, height };
}

/**
 * Display-space crop rect produced by trimming margins off each edge of a
 * page's effective (rotated) dimensions. Margins are clamped so the kept area
 * never degenerates below 12pt — same floor the interactive crop tool uses.
 */
export function cropFromMargins(
  width: number,
  height: number,
  margins: { top: number; bottom: number; left: number; right: number },
): { x: number; y: number; width: number; height: number } {
  const MIN = 12;
  const safe = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
  const left = Math.min(safe(margins.left), width - MIN);
  const top = Math.min(safe(margins.top), height - MIN);
  const right = Math.min(safe(margins.right), width - left - MIN);
  const bottom = Math.min(safe(margins.bottom), height - top - MIN);
  return { x: left, y: top, width: width - left - right, height: height - top - bottom };
}

export function displayRectToUser(
  xd: number,
  yd: number,
  wd: number,
  hd: number,
  pageWidth: number,
  pageHeight: number,
  rotation: Rotation,
  viewX = 0,
  viewY = 0,
): UserRect {
  // Bug-Hunt A3 — rect derived from its two corners through the point mapping,
  // guaranteeing rect/point consistency for every rotation; then translated by
  // the page's view origin (CropBox/MediaBox lower-left, user space).
  const a = displayPointToUser(xd, yd, pageWidth, pageHeight, rotation, viewX, viewY);
  const b = displayPointToUser(xd + wd, yd + hd, pageWidth, pageHeight, rotation, viewX, viewY);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
    rotate: rotation,
  };
}

export function displayPointToUser(
  xd: number,
  yd: number,
  pageWidth: number,
  pageHeight: number,
  rotation: Rotation,
  viewX = 0,
  viewY = 0,
): { x: number; y: number } {
  // Bug-Hunt A3 — origin-aware display→user mapping, verified against pdf.js
  // getViewport().convertToPdfPoint for all four rotations (including a
  // non-zero CropBox origin). rot 180 additionally FIXES a pre-existing
  // error: pdf.js maps display top to user y (view-origin-relative), not the
  // y-flipped value the old formula used (scripts/check_viewport_mapping.mjs).
  switch (rotation) {
    case 90:
      return { x: viewX + yd, y: viewY + xd };
    case 180:
      return { x: viewX + pageWidth - xd, y: viewY + yd };
    case 270:
      return { x: viewX + pageWidth - yd, y: viewY + pageHeight - xd };
    case 0:
    default:
      return { x: viewX + xd, y: viewY + pageHeight - yd };
  }
}

export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  let h = hex.replace('#', '').trim();
  if (h.length === 3)
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  const num = parseInt(h || '000000', 16);
  if (Number.isNaN(num)) return { r: 0, g: 0, b: 0 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

/** Greedy word-wrap against a max width using a pdf-lib font measure callback. */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (text: string, fontSize: number) => number,
  fontSize: number,
): string[] {
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (rawLine === '') {
      out.push('');
      continue;
    }
    const words = rawLine.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      const candidate = line + word;
      if (measure(candidate, fontSize) <= maxWidth || line === '') {
        line = candidate;
      } else {
        out.push(line.replace(/\s+$/, ''));
        line = word.replace(/^\s+/, '');
      }
    }
    out.push(line);
  }
  return out;
}
