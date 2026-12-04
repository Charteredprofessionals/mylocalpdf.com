/**
 * Generate public/workers/export.worker.js from src/engine/exportWorker.ts.
 *
 * WHY: Turbopack builds emit `new Worker(new URL('./x.ts', import.meta.url))` as
 * a raw .ts static asset (verified in Task 56) — the browser cannot execute it.
 * The app's established worker pattern (tesseract `public/ocr/worker.min.js`,
 * pdf.js `public/pdfjs/pdf.worker.min.mjs`, imageops) is a self-contained file
 * under public/, spawned by URL string — this generator follows it while
 * keeping ONE algorithm source (src/engine/pdfExporter.ts): the worker is
 * COMPILED from src, never hand-copied. Lives under public/workers/ (outside
 * the vendored pdfjs/ocr/fonts dirs) so the asset-integrity manifest gate is
 * unaffected.
 *
 * Usage:
 *   bun scripts/gen_export_worker.ts           regenerate
 *   bun scripts/gen_export_worker.ts --check   exit 1 if the committed file drifts
 *
 * Wired into: verify.sh (existence + drift check). Task 62 (v3.14.0).
 */
import { $ } from 'bun';

const SRC = 'src/engine/exportWorker.ts';
const DST = 'public/workers/export.worker.js';

if (process.argv.includes('--check')) {
  const before = await Bun.file(DST).text();
  await $`bun build ${SRC} --outfile ${DST} --target browser --format iife --minify`.quiet();
  const after = await Bun.file(DST).text();
  if (before !== after) {
    console.error(`export-worker DRIFT: ${DST} is stale vs ${SRC} — run: bun scripts/gen_export_worker.ts`);
    process.exit(1);
  }
  console.log('export-worker: OK (no drift)');
} else {
  await $`bun build ${SRC} --outfile ${DST} --target browser --format iife --minify`;
  const size = (await Bun.file(DST).size) / 1024;
  console.log(`export-worker: generated ${DST} (${size.toFixed(1)} KB)`);
}
