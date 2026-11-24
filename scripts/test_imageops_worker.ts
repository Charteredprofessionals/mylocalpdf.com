// Deterministic harness (Task 58): the GENERATED worker artifact
// (public/workers/imageops.worker.js) must produce outputs byte-identical to
// the synchronous imageOpsCore pipeline — both are compiled from the SAME
// source, so equality proves the artifact is faithful and the "ONE algorithm
// source" contract (ADR-0010) holds end-to-end.
//
// Rotation-dependent paths (a deskew that actually rotates) need a canvas and
// are covered by the browser e2e (real OffscreenCanvas under real CSP); this
// Bun harness only runs ops that never construct one. A rotation attempt
// inside the sync pipeline would throw (the injected rotate refuses to run).
//
// Run: bun scripts/test_imageops_worker.ts
import {
  grayToBitPack,
  otsuThresholdFirstMax,
  preprocessRgbaCore,
  rgbaToGray,
  type RotateRgbaFn,
} from '../src/engine/imageOpsCore';

const WORKER_URL = new URL('../public/workers/imageops.worker.js', import.meta.url).href;

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`  PASS  ${name}`);
    pass++;
  } else {
    fail++;
    console.error(`  FAIL  ${name} ${detail}`);
  }
}

/** Deterministic RGBA pattern: gradient + isolated specks + a flat band. */
function pattern(w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const a = new Uint8ClampedArray(w * h * 4) as Uint8ClampedArray<ArrayBuffer>;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      a[i] = Math.round((255 * x) / Math.max(1, w - 1));
      a[i + 1] = Math.round((255 * y) / Math.max(1, h - 1));
      a[i + 2] = 128;
      a[i + 3] = 255;
    }
  }
  // isolated dark specks (denoise targets)
  for (const [sx, sy] of [[1, 1], [4, 3], [6, 0]]) {
    const i = (sy * w + sx) * 4;
    a[i] = 0;
    a[i + 1] = 0;
    a[i + 2] = 0;
  }
  // a flat dark band (horizontal "text line" — keeps skew estimation at 0)
  for (let x = 0; x < w; x++) {
    const i = (h - 2) * w * 4 + x * 4;
    a[i] = 30;
    a[i + 1] = 30;
    a[i + 2] = 30;
  }
  return a;
}

interface WorkerResult {
  id: number;
  buf?: ArrayBuffer;
  width?: number;
  height?: number;
  threshold?: number;
  stats?: Record<string, unknown>;
  error?: string;
}

function workerCall(msg: Record<string, unknown>, transfer: Transferable[]): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER_URL);
    const timer = setTimeout(() => {
      w.terminate();
      reject(new Error('worker timeout'));
    }, 15000);
    w.onmessage = (e: MessageEvent<WorkerResult>) => {
      clearTimeout(timer);
      w.terminate();
      resolve(e.data);
    };
    w.onerror = (e) => {
      clearTimeout(timer);
      w.terminate();
      reject(new Error(`worker error: ${String((e as ErrorEvent).message ?? 'unknown')}`));
    };
    w.postMessage(msg, transfer);
  });
}

function bytesEqual(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Sync-core rotate that refuses to run — rotation paths belong to the browser e2e. */
const rotateMustNotRun: RotateRgbaFn = () => {
  throw new Error('rotation must not run inside the bun harness');
};

const W = 8;
const H = 5;

// ---- 1. gray op: byte-exact vs the sync core ----
{
  const src = pattern(W, H);
  const syncSrc = src.slice() as Uint8ClampedArray<ArrayBuffer>; // copy BEFORE the transfer detaches src
  const res = await workerCall({ type: 'gray', id: 1, buf: src.buffer }, [src.buffer]);
  check('gray: no worker error', !res.error, res.error ?? '');
  check('gray: byte-exact vs sync core', bytesEqual(new Uint8Array(res.buf ?? new ArrayBuffer(0)), rgbaToGray(syncSrc)));
}

// ---- 2. bwpack op: byte-exact bytes + threshold ----
{
  const src = pattern(W, H);
  const syncSrc = src.slice() as Uint8ClampedArray<ArrayBuffer>;
  const res = await workerCall({ type: 'bwpack', id: 2, buf: src.buffer, width: W, height: H }, [src.buffer]);
  const gray = rgbaToGray(syncSrc);
  const threshold = otsuThresholdFirstMax(gray);
  const expected = grayToBitPack(gray, W, H, threshold);
  check('bwpack: no worker error', !res.error, res.error ?? '');
  check('bwpack: threshold matches sync core', res.threshold === threshold, `worker=${res.threshold} sync=${threshold}`);
  check('bwpack: packed bytes byte-exact', bytesEqual(new Uint8Array(res.buf ?? new ArrayBuffer(0)), expected));
  check('bwpack: packed length = ceil(W/8)*H', (res.buf?.byteLength ?? 0) === Math.ceil(W / 8) * H);
}

// ---- 3. preprocess (deskew off): full pipeline byte-exact + stats ----
{
  const src = pattern(W, H);
  const syncSrc = src.slice() as Uint8ClampedArray<ArrayBuffer>;
  const res = await workerCall(
    { type: 'preprocess', id: 3, buf: src.buffer, width: W, height: H, opts: { deskew: false } },
    [src.buffer],
  );
  const sync = preprocessRgbaCore(
    { data: syncSrc, width: W, height: H },
    rotateMustNotRun,
    { deskew: false },
  );
  check('preprocess: no worker error', !res.error, res.error ?? '');
  check('preprocess: dims preserved', res.width === W && res.height === H, `${res.width}x${res.height}`);
  check('preprocess: rgba byte-exact vs sync core', bytesEqual(new Uint8ClampedArray(res.buf ?? new ArrayBuffer(0)), sync.rgba));
  const stats = res.stats ?? {};
  const statKeys = ['contrastStretched', 'lowPercentile', 'highPercentile', 'otsuThreshold', 'denoisedPixels', 'deskewAngleDeg', 'deskewApplied'];
  check('preprocess: stats shape complete', statKeys.every((k) => k in stats), JSON.stringify(stats));
  check('preprocess: stats values match sync core (except durationMs)',
    statKeys.every((k) => (stats as Record<string, unknown>)[k] === (sync.stats as unknown as Record<string, unknown>)[k]),
    `worker=${JSON.stringify(stats)} sync=${JSON.stringify(sync.stats)}`);
}

// ---- 4. preprocess (deskew on, horizontal pattern → no rotation fires) ----
{
  const src = pattern(W, H);
  const syncSrc = src.slice() as Uint8ClampedArray<ArrayBuffer>;
  const res = await workerCall({ type: 'preprocess', id: 4, buf: src.buffer, width: W, height: H }, [src.buffer]);
  const sync = preprocessRgbaCore(
    { data: syncSrc, width: W, height: H },
    rotateMustNotRun,
    {},
  );
  check('deskew-on: no worker error', !res.error, res.error ?? '');
  check('deskew-on: flat pattern needs no rotation', sync.stats.deskewApplied === false && Math.abs(sync.stats.deskewAngleDeg) < 0.4);
  check('deskew-on: rgba byte-exact vs sync core', bytesEqual(new Uint8ClampedArray(res.buf ?? new ArrayBuffer(0)), sync.rgba));
}

// ---- 5. unknown op → structured error (main thread falls back cleanly) ----
{
  const res = await workerCall({ type: 'nope', id: 5 }, []);
  check('unknown op: structured error returned', typeof res.error === 'string' && res.error.length > 0, res.error ?? 'none');
}

console.log('==============================');
console.log(`PASS=${pass} FAIL=${fail}`);
if (fail > 0) process.exit(1);
console.log('IMAGEOPS-WORKER-HARNESS-GREEN');
