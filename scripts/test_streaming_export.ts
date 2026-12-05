// Streaming-export harness (Task 65, v3.17.0): runs exportModifiedPdfCore on
// a ≥100 MB fixture, samples RSS peak, and reports machine-checkable pipeline
// metrics. The new tree's run asserts the Task 65 contract (ONE source parse,
// batched copyPages); the SAME script pointed at the pre-change tree via
// --baseline produces the comparison numbers (peak RSS, duration, output size).
//
// Outputs are written to disk and validated externally by
// scripts/verify_stream_export.py (pypdf arbiter: parseability, page count,
// per-page MediaBox).
//
// Run:
//   bun scripts/test_streaming_export.ts --fixture scratch/stream-fixture.pdf \
//     --out scratch/stream-new.pdf --label new
//   bun scripts/test_streaming_export.ts --fixture scratch/stream-fixture.pdf \
//     --out scratch/stream-old.pdf --label baseline --baseline scratch/baseline65
import { PDFDocument } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { exportModifiedPdfCore } from '../src/engine/pdfExporter';
import type { ExportInput } from '../src/engine/pdfExporter';
import type { PageInfo } from '../src/state/types';

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const fixturePath = flag('--fixture');
const outPath = flag('--out');
const label = flag('--label') ?? 'tree';
const baselineDir = flag('--baseline');
if (!fixturePath || !outPath) {
  console.error('usage: test_streaming_export.ts --fixture <pdf> --out <pdf> [--label L] [--baseline DIR]');
  process.exit(2);
}

const sourceBytes = readFileSync(fixturePath);
const probe = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
const pageCount = probe.getPageCount();
const pages = Array.from({ length: pageCount }, (_, i) => ({
  originalIndex: i,
  rotation: 0,
  baseRotation: 0,
  isBlank: false,
  width: 612,
  height: 792,
})) as PageInfo[];

const input: ExportInput = {
  fileName: 'stream-fixture.pdf',
  sourceBytes,
  pages,
  annotations: [],
};

const core = baselineDir
  ? (await import(resolve(process.cwd(), baselineDir, 'src/engine/pdfExporter.ts'))).exportModifiedPdfCore
  : exportModifiedPdfCore;

let peak = 0;
const sampler = setInterval(() => {
  peak = Math.max(peak, process.memoryUsage.rss());
}, 20);
const t0 = performance.now();
const res = await core(input);
const durSec = (performance.now() - t0) / 1000;
clearInterval(sampler);
peak = Math.max(peak, process.memoryUsage.rss());

writeFileSync(outPath, res.bytes);

const metrics = {
  label,
  fixtureMB: +(sourceBytes.length / 1048576).toFixed(1),
  outMB: +(res.bytes.length / 1048576).toFixed(1),
  peakRssMB: +(peak / 1048576).toFixed(1),
  durSec: +durSec.toFixed(1),
  pageCount,
  stats: res.stats ?? null,
};
console.log(JSON.stringify(metrics));

// Assertions — the new tree must prove the Task 65 contract. The baseline
// (pre-change core) has no stats field and only reports metrics.
let fail = 0;
const check = (name: string, cond: boolean, detail = ''): void => {
  if (cond) console.log(`  PASS  ${name}`);
  else {
    fail++;
    console.error(`  FAIL  ${name} ${detail}`);
  }
};
check('export: output parses as PDF', String.fromCharCode(...res.bytes.slice(0, 5)) === '%PDF-');
check('export: page count preserved', (await PDFDocument.load(res.bytes, { ignoreEncryption: true })).getPageCount() === pageCount);
if (!baselineDir) {
  check('streaming: stats surfaced', !!res.stats, JSON.stringify(res.stats ?? null));
  check('streaming: ONE source parse (was 2)', res.stats?.sourceParses === 1, `got ${res.stats?.sourceParses}`);
  check('streaming: copyPages batched (< page count)', (res.stats?.copyBatches ?? Infinity) < pageCount, `batches=${res.stats?.copyBatches} pages=${pageCount}`);
  check('streaming: all pages copied', res.stats?.copiedPages === pageCount, `copied=${res.stats?.copiedPages} expected=${pageCount}`);
}
if (fail > 0) process.exit(1);
if (baselineDir) console.log('BASELINE-EXPORT-RUN-OK');
else console.log('STREAMING-EXPORT-HARNESS-GREEN');
