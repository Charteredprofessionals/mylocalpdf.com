// gen_asset_manifest.ts — regenerate docs/asset-integrity.json (tech-debt #19).
//
// The app ships prebuilt third-party runtime assets verbatim in public/
// (pdf.js worker + cmaps + standard fonts, tesseract worker + wasm cores,
// the bundled eng traineddata, and the embedded font set). A platform reset
// or a careless copy can silently corrupt/replace them; SRI is not available
// for same-origin files fetched by workers, so integrity is enforced here:
//
//   sha256 of every vendored file, recorded in a committed manifest, plus a
//   `source` pointer to the node_modules copy it must be byte-identical to
//   (the lockfile-pinned authority). scripts/check_vendored_assets.ts (wired
//   into verify.sh step 4) fails the gate on any drift.
//
// Run this ONLY after a deliberate change: a dependency bump, or a restore
// from scripts/restore-ocr-assets.sh that legitimately changed bytes.
//   bun scripts/gen_asset_manifest.ts

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const PUBLIC = join(ROOT, 'public');
const VENDORED_DIRS = ['pdfjs', 'ocr', 'fonts']; // nothing else under public/ is vendored

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** node_modules copy this file must be byte-identical to (lockfile authority),
 * or null for vendored-only files with no npm origin (system fonts, eng data). */
function sourceFor(rel: string): string | null {
  if (rel === 'pdfjs/pdf.worker.min.mjs') return 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs';
  if (rel.startsWith('pdfjs/cmaps/')) return `node_modules/pdfjs-dist/${rel.slice('pdfjs/'.length)}`;
  if (rel.startsWith('pdfjs/standard_fonts/'))
    return `node_modules/pdfjs-dist/${rel.slice('pdfjs/'.length)}`;
  if (rel.startsWith('ocr/worker.min.js')) return `node_modules/tesseract.js/dist/${rel.slice('ocr/'.length)}`;
  if (rel.startsWith('ocr/core/')) return `node_modules/tesseract.js-core/${rel.slice('ocr/core/'.length)}`;
  return null; // fonts/*.ttf (copied from the OS font set) and ocr/lang/eng.traineddata.gz
}

function sha256File(path: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(path));
  return hash.digest('hex');
}

const files = VENDORED_DIRS.flatMap((d) => walk(join(PUBLIC, d)))
  .map((abs) => ({ abs, rel: relative(PUBLIC, abs).split('\\').join('/') }))
  .sort((a, b) => (a.rel < b.rel ? -1 : 1))
  .map(({ abs, rel }) => {
    const source = sourceFor(rel);
    if (source && !statSync(join(ROOT, source)).isFile()) {
      console.error(`ERROR: declared source missing: ${source} (file ${rel})`);
      process.exit(1);
    }
    return {
      path: rel,
      bytes: statSync(abs).size,
      sha256: sha256File(abs),
      ...(source ? { source } : {}),
    };
  });

const manifest = {
  comment:
    'Integrity manifest for vendored runtime assets (tech-debt #19). ' +
    'Checked by scripts/check_vendored_assets.ts in verify.sh step 4. ' +
    'Regenerate ONLY after a deliberate dependency bump / asset restore: bun scripts/gen_asset_manifest.ts',
  algorithm: 'sha256',
  files,
};

const out = join(ROOT, 'docs', 'asset-integrity.json');
writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
const withSource = files.filter((f) => f.source).length;
console.log(`asset manifest: ${files.length} files (${withSource} npm-sourced, ${files.length - withSource} vendor-only) -> docs/asset-integrity.json`);
