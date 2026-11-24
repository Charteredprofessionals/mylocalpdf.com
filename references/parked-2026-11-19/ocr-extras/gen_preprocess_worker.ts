/**
 * Generate public/ocr/preprocess-worker.js from src/engine/ocrPreprocessWorker.ts.
 *
 * WHY: Turbopack builds emit `new Worker(new URL('./x.ts', import.meta.url))` as a
 * raw .ts static asset (verified in Task 56) — the browser cannot execute it, and
 * the OCR preprocess silently falls back to the main thread in production. The
 * app's established worker pattern (tesseract `public/ocr/worker.min.js`, pdf.js
 * `public/pdfjs/pdf.worker.min.mjs`) is a self-contained file under public/ —
 * this generator follows it while keeping ONE algorithm source (ocrEngine core):
 * the worker is COMPILED from src, never hand-copied.
 *
 * Usage:
 *   bun scripts/gen_preprocess_worker.ts           regenerate
 *   bun scripts/gen_preprocess_worker.ts --check   exit 1 if the committed file drifts
 *
 * Output: public/ocr/preprocess-worker.js (classic worker, IIFE, minified).
 * Wired into: build-cloudflare.sh, package.json build; drift-checked in verify.sh.
 */
import { $ } from 'bun';

const SRC = 'src/engine/ocrPreprocessWorker.ts';
const DST = 'public/ocr/preprocess-worker.js';

if (process.argv.includes('--check')) {
  const before = await Bun.file(DST).text();
  await $`bun build ${SRC} --outfile ${DST} --target browser --format iife --minify`.quiet();
  const after = await Bun.file(DST).text();
  if (before !== after) {
    console.error(`preprocess-worker DRIFT: ${DST} is stale vs ${SRC} — run: bun scripts/gen_preprocess_worker.ts`);
    process.exit(1);
  }
  console.log('preprocess-worker: OK (no drift)');
} else {
  await $`bun build ${SRC} --outfile ${DST} --target browser --format iife --minify`;
  const size = (await Bun.file(DST).size) / 1024;
  console.log(`preprocess-worker: generated ${DST} (${size.toFixed(1)} KB)`);
}
