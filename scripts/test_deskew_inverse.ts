// Bug-Hunt C5 unit tests — deskew coordinate mapping (pure math, no canvas).
//
// The deskew pixel path (makeRotateRgba / preprocessRgbaCore) rotates the
// raster bounds-expanding about the center; OCR word boxes come back in that
// DESKEWED frame and must be un-rotated before they are interpreted as
// rendered-canvas coordinates. These tests pin:
//   1. round-trip identity (map ∘ unmap ≈ identity) across angles/dims,
//   2. the exact hand-computed values for a 90° case,
//   3. the screen convention lock (positive deg = clockwise, y-down) that the
//      deskew corrective rotation (deg = −measured angle) relies on,
//   4. the center-unmap + upright-rebuild semantics performPageOcr uses.
//
// Run: bun scripts/test_deskew_inverse.ts

import {
  mapPointThroughExpandRotation,
  unmapPointThroughExpandRotation,
} from '../src/engine/imageOpsCore';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;
const expandDims = (w: number, h: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return { outW: Math.ceil(w * cos + h * sin), outH: Math.ceil(w * sin + h * cos) };
};

// ---- 1. round-trip identity over a sweep of angles, dims and points ----
{
  let worst = 0;
  for (let deg = -12; deg <= 12; deg += 0.75) {
    for (const [w, h] of [
      [1275, 1650],
      [1600, 1970],
      [612, 792],
      [301, 97],
    ] as Array<[number, number]>) {
      const { outW, outH } = expandDims(w, h, deg);
      for (const [x, y] of [
        [w / 2, h / 2],
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w * 0.31, h * 0.77],
        [w * 0.9, h * 0.12],
      ]) {
        const q = mapPointThroughExpandRotation(x, y, w, h, outW, outH, deg);
        const p = unmapPointThroughExpandRotation(q.x, q.y, w, h, outW, outH, deg);
        worst = Math.max(worst, Math.abs(p.x - x), Math.abs(p.y - y));
      }
    }
  }
  ok(`round-trip identity (map∘unmap) over angles ×4 dims ×6 points (worst ${worst.toExponential(2)})`, worst < 1e-9);
}

// ---- 2. hand-computed 90° case ----
{
  // w=100,h=50, deg=90 → outW=ceil(0+50)=50, outH=ceil(100+0)=100
  // R(90°) y-down: q.x = −(y−25) + 25, q.y = (x−50) + 50
  const q = mapPointThroughExpandRotation(50, 25, 100, 50, 50, 100, 90); // center → center
  ok('90°: center maps to expanded-frame center', near(q.x, 25, 1e-9) && near(q.y, 50, 1e-9), JSON.stringify(q));
  const q2 = mapPointThroughExpandRotation(100, 25, 100, 50, 50, 100, 90); // right-mid → top-mid... y-down: +x → +y
  ok('90°: (100,25) → (25,100) (+x rotates to +y, clockwise)', near(q2.x, 25, 1e-9) && near(q2.y, 100, 1e-9), JSON.stringify(q2));
  const p = unmapPointThroughExpandRotation(25, 100, 100, 50, 50, 100, 90);
  ok('90°: inverse returns the source point', near(p.x, 100, 1e-9) && near(p.y, 25, 1e-9), JSON.stringify(p));
}

// ---- 3. convention lock: positive deg descends to the right (y-down) ----
{
  // A word sitting right of center must move DOWN for positive deg — this is
  // the matrix the deskew correction relies on: measured skew +5° (text
  // descends right) is corrected with rotate(deg=−5), lifting the right side.
  const w = 2000;
  const h = 1000;
  const { outW, outH } = expandDims(w, h, 5);
  const q = mapPointThroughExpandRotation(w - 10, h / 2, w, h, outW, outH, 5);
  ok('positive deg: +x-side point moves down (y-down clockwise)', q.y > outH / 2, JSON.stringify(q));
  const q2 = mapPointThroughExpandRotation(10, h / 2, w, h, outW, outH, 5);
  ok('positive deg: −x-side point moves up', q2.y < outH / 2, JSON.stringify(q2));
}

// ---- 4. consumer semantics: center unmap + upright rebuild ----
{
  // Simulate the C5 flow: an upright word box at a known spot is rotated
  // forward (the deskew), and the consumer-side formula must reconstruct a
  // box whose CENTER lands back on the original center with the ORIGINAL
  // (isometric) extents.
  const srcW = 1600;
  const srcH = 2000;
  const deg = -6; // the corrective rotation for a +6° measured skew
  const { outW, outH } = expandDims(srcW, srcH, deg);
  const upright = { x0: 1200, y0: 300, x1: 1500, y1: 336 }; // 300×36 px word
  const c = { x: (upright.x0 + upright.x1) / 2, y: (upright.y0 + upright.y1) / 2 };
  const q = mapPointThroughExpandRotation(c.x, c.y, srcW, srcH, outW, outH, deg);
  const p = unmapPointThroughExpandRotation(q.x, q.y, srcW, srcH, outW, outH, deg);
  ok('deskewed word center un-maps onto the original center', near(p.x, c.x, 1e-6) && near(p.y, c.y, 1e-6), JSON.stringify(p));
  // rebuilt upright box around the unmapped center — isometric extents
  const rebuilt = {
    x0: p.x - (upright.x1 - upright.x0) / 2,
    y0: p.y - (upright.y1 - upright.y0) / 2,
  };
  ok(
    'rebuilt upright box matches the original box (isometric extents)',
    near(rebuilt.x0, upright.x0, 1e-6) && near(rebuilt.y0, upright.y0, 1e-6),
  );
}

// ---- 5. full-chain drift simulation — what the BUG cost vs the fix ----
{
  // Simulate the real pipeline geometry end to end (pure math, same expand
  // semantics as the pixel paths):
  //   scan fixture: upright ink U → visible V = map(U, +6°, W..RH frames)
  //   canvas render: page image scaled by s — rotations scale linearly, so
  //     working at canvas scale s keeps the same formula with scaled dims
  //   deskew (app): d = map(v, −6°, canvasDims → deskewOutDims)   [pixel path]
  //   OLD code burned d as if it were canvas px → drift = |d − v|
  //   NEW code burns unmap(d) → must land back on v (exact inverse)
  const W = 1275 * 2.3133; // upright frame, canvas scale (px)
  const H = 1650 * 2.3133;
  const degScan = 6;
  const rw = expandDims(W, H, degScan).outW;
  const rh = expandDims(W, H, degScan).outH;
  const U = { x: W * 0.81, y: H * 0.16 }; // word ~600 px from center, canvas scale
  const V = mapPointThroughExpandRotation(U.x, U.y, W, H, rw, rh, degScan); // visible ink (canvas frame)
  const deskewOut = expandDims(rw, rh, -degScan);
  const d = mapPointThroughExpandRotation(V.x, V.y, rw, rh, deskewOut.outW, deskewOut.outH, -degScan); // deskewed-frame box
  const buggyDrift = Math.hypot(d.x - V.x, d.y - V.y); // OLD: burn d as canvas px
  const fixed = unmapPointThroughExpandRotation(d.x, d.y, rw, rh, deskewOut.outW, deskewOut.outH, -degScan);
  const fixedDrift = Math.hypot(fixed.x - V.x, fixed.y - V.y); // NEW: un-map first
  ok(
    `full chain @6°: buggy drift ${buggyDrift.toFixed(1)} px >> fixed drift ${fixedDrift.toExponential(1)} px`,
    buggyDrift > 50 && fixedDrift < 1e-6,
  );
}

console.log('==============================');
console.log(`PASS=${pass} FAIL=${fail}`);
if (fail > 0) process.exit(1);
