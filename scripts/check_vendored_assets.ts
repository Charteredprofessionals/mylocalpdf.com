// check_vendored_assets.ts — verify vendored runtime assets against the
// committed integrity manifest (tech-debt #19, audit SEC-A3/A4 follow-up).
// Wired into verify.sh step 4; exits non-zero on any drift:
//
//   1. every manifest file exists and its sha256 matches (tamper/corruption);
//   2. files with a `source` are byte-compared against their node_modules
//      copy — the lockfile-pinned authority — so a dependency bump that
//      silently changed bytes cannot ship unreviewed;
//   3. nothing unmanifested may appear under public/{pdfjs,ocr,fonts}/.
//
// Missing node_modules sources (e.g. slim checkout before restore) skip the
// source-compare only — the manifest hash check still applies.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const PUBLIC = join(ROOT, 'public');
const VENDORED_DIRS = ['pdfjs', 'ocr', 'fonts'];

interface Entry {
  path: string;
  bytes: number;
  sha256: string;
  source?: string;
}

const manifestPath = join(ROOT, 'docs', 'asset-integrity.json');
const manifest: { files: Entry[] } = JSON.parse(readFileSync(manifestPath, 'utf8'));

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

let ok = 0;
let skippedSource = 0;
let fail = 0;

for (const entry of manifest.files) {
  const abs = join(PUBLIC, entry.path);
  if (!existsSync(abs)) {
    console.error(`FAIL missing: ${entry.path}`);
    fail++;
    continue;
  }
  const hash = sha256File(abs);
  if (hash !== entry.sha256) {
    console.error(`FAIL hash: ${entry.path} (manifest ${entry.sha256.slice(0, 12)}… != actual ${hash.slice(0, 12)}…)`);

    fail++;
    continue;
  }
  if (entry.source) {
    const srcAbs = join(ROOT, entry.source);
    if (!existsSync(srcAbs)) {
      skippedSource++;
      continue;
    }
    const srcHash = sha256File(srcAbs);
    if (srcHash !== hash) {
      console.error(`FAIL source-drift: ${entry.path} != ${entry.source}`);
      console.error('  → dependency bytes changed. Re-run scripts/restore-ocr-assets.sh for OCR cores,');
      console.error('    or — after a REVIEWED dependency bump — regenerate: bun scripts/gen_asset_manifest.ts');

      fail++;
      continue;
    }
  }
  ok++;
}

// Nothing unmanifested may live in the vendored dirs.
const declared = new Set(manifest.files.map((f) => f.path));
const strays: string[] = [];
for (const dir of VENDORED_DIRS) {
  const d = join(PUBLIC, dir);
  if (!existsSync(d)) continue;
  for (const abs of walk(d)) {
    const rel = relative(PUBLIC, abs).split('\\').join('/');
    if (!declared.has(rel)) strays.push(rel);
  }
}
for (const s of strays) {
  console.error(`FAIL unmanifested file in vendored dir: ${s}`);
  fail++;
}

const srcChecked = ok - skippedSource;
console.log(
  `vendored assets: ${ok}/${manifest.files.length} verified` +
    ` (source-compared ${srcChecked}, node_modules absent for ${skippedSource})` +
    `${strays.length ? `, strays ${strays.length}` : ''}`,
);
if (fail > 0) {
  console.error('If OCR cores are missing after a slim checkout: bash scripts/restore-ocr-assets.sh');
  process.exit(1);
}
console.log('vendored assets: OK');
