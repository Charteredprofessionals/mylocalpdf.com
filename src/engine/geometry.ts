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
): UserRect {
  switch (rotation) {
    case 90:
      return { x: yd, y: xd, width: hd, height: wd, rotate: 90 };
    case 180:
      return {
        x: pageWidth - xd - wd,
        y: pageHeight - yd - hd,
        width: wd,
        height: hd,
        rotate: 180,
      };
    case 270:
      return {
        x: pageWidth - yd - hd,
        y: pageHeight - xd - wd,
        width: hd,
        height: wd,
        rotate: 270,
      };
    case 0:
    default:
      return { x: xd, y: pageHeight - yd - hd, width: wd, height: hd, rotate: 0 };
  }
}

export function displayPointToUser(
  xd: number,
  yd: number,
  pageWidth: number,
  pageHeight: number,
  rotation: Rotation,
): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: yd, y: xd };
    case 180:
      return { x: pageWidth - xd, y: pageHeight - yd };
    case 270:
      return { x: pageWidth - yd, y: pageHeight - xd };
    case 0:
    default:
      return { x: xd, y: pageHeight - yd };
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
