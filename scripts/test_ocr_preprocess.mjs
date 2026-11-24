// Unit tests for the pure pixel core (Node harness).
// The core lives in src/engine/imageOpsCore.ts (Task 58 — ONE algorithm source
// shared with the imageops worker); ocrEngine.ts re-exports it. Compile BOTH
// modules before running (ESM emit into an ignored, regenerable dir):
//   npx tsc src/engine/imageOpsCore.ts src/engine/ocrEngine.ts \
//     --outDir scripts/.ocrbuild --module commonjs --target es2020 \
//     --skipLibCheck --lib es2020,dom
//   node scripts/test_ocr_preprocess.mjs
import {
  otsuThreshold,
  percentileLowHigh,
  stretchContrastInto,
  binarizeInto,
  denoiseBinaryInto,
  estimateSkewAngle,
} from './.ocrbuild/ocrEngine.js';

let failures = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  PASS  ${name}`);
  else {
    failures++;
    console.error(`  FAIL  ${name} ${detail}`);
  }
}

/* 1. Otsu on a synthetic bimodal histogram: 60% @ 40, 40% @ 200 */
{
  const n = 100_000;
  const g = new Uint8Array(n);
  for (let i = 0; i < n; i++) g[i] = i < n * 0.6 ? 40 : 200;
  const t = otsuThreshold(g);
  check('otsu bimodal splits between modes', t > 40 && t < 200, `t=${t}`);
}

/* 2. percentile contrast stretch: faint scan range [60..180] -> [0..255] */
{
  const n = 100_000;
  const g = new Uint8Array(n);
  for (let i = 0; i < n; i++) g[i] = 60 + Math.round((i / n) * 120); // 60..180 uniform
  const { low, high } = percentileLowHigh(g, 1, 99.5);
  check('percentile bounds bracket the range', low <= 62 && high >= 178, `low=${low} high=${high}`);
  stretchContrastInto(g, low, high);
  let mn = 255;
  let mx = 0;
  for (const v of g) {
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  check('stretch expands to full range', mn === 0 && mx === 255, `mn=${mn} mx=${mx}`);
}

/* 3. speckle denoise: isolated black pixel removed; 3x3 blob kept */
{
  const w = 21;
  const h = 21;
  const b = new Uint8Array(w * h).fill(255);
  b[10 * w + 10] = 0; // isolated speck
  for (let dy = 4; dy <= 6; dy++) for (let dx = 4; dx <= 6; dx++) b[dy * w + dx] = 0; // 3x3 blob
  const flipped = denoiseBinaryInto(b, w, h);
  check('isolated speck removed', b[10 * w + 10] === 255, `val=${b[10 * w + 10]}`);
  check('3x3 blob kept', b[5 * w + 5] === 0, `val=${b[5 * w + 5]}`);
  check('flip count reported', flipped === 1, `flipped=${flipped}`);
}

/* 4. KEY — deskew estimation on synthetic skewed "text lines" */
{
  const W = 640;
  const H = 420;
  // upright: black bars (fake text lines), 5px tall every 26px
  const upright = new Uint8Array(W * H).fill(255);
  for (let r = 12; r < H - 6; r += 26) {
    for (let x = 0; x < W; x++) for (let y = r; y < r + 5 && y < H; y++) upright[y * W + x] = 0;
  }
  // resample with skew angle a: S(x, y) = U(x, y - (x-cx)*tan a)
  const skew = (aDeg) => {
    const tan = Math.tan((aDeg * Math.PI) / 180);
    const out = new Uint8Array(W * H).fill(255);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const sy = Math.round(y - (x - W / 2) * tan);
        if (sy >= 0 && sy < H && upright[sy * W + x] === 0) out[y * W + x] = 0;
      }
    }
    return out;
  };

  const a4 = skew(4);
  check('deskew +4 deg estimated', Math.abs(estimateSkewAngle(a4, W, H) - 4) <= 0.5, `got=${estimateSkewAngle(a4, W, H)}`);

  const aNeg = skew(-3);
  check('deskew -3 deg estimated', Math.abs(estimateSkewAngle(aNeg, W, H) + 3) <= 0.5, `got=${estimateSkewAngle(aNeg, W, H)}`);

  const a0 = upright;
  const est0 = estimateSkewAngle(a0, W, H);
  check('deskew 0 deg -> ~0', Math.abs(est0) <= 0.5, `got=${est0}`);

  // binarizeInto sanity: threshold at 100 on gray values 50/150
  const g2 = new Uint8Array([50, 150, 50, 150]);
  binarizeInto(g2, 100);
  check('binarize splits at threshold', g2[0] === 0 && g2[1] === 255 && g2[2] === 0 && g2[3] === 255);
}

console.log(failures === 0 ? '\nALL UNIT TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
