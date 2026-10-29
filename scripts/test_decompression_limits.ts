// Decompression-ceiling harness (tech-debt #18 / audit SEC-B4).
// Run: bun scripts/test_decompression_limits.ts
//
// Covers the three guard layers added in src/engine/limits.ts:
//   (a) declared-size guards on zip containers — a hand-crafted ZIP whose
//       central-directory uncompressed size LIES (0x30000000 = 768 MB) while
//       the real payload is a few bytes must be refused by the same
//       loadAsync → assertZipTotal / assertDeclaredSize flow unzipEntries()
//       uses; a real JSZip-generated archive must sail through untouched;
//   (b) inflateWithCeiling — a zlib flate bomb (600 MB of zeros, ~1 KB
//       compressed) must throw DecompressionLimitError mid-stream, a normal
//       payload must inflate byte-identical to node:zlib, the deflate-raw
//       retry must recover raw-deflate payloads, and corrupt data must still
//       throw (never silently return);
//   (c) the assertDeclaredSize / assertActualSize / assertZipTotal units,
//       including the exact-ceiling boundary (only strictly-greater trips) and
//       the undefined-means-unknown pass-through.
// Exit code is non-zero when any check fails. Self-contained: no DOM, no app
// state, no fixtures on disk.

import { deflateSync, inflateSync, deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  UNCOMPRESSED_CEIL_BYTES,
  DecompressionLimitError,
  assertDeclaredSize,
  assertActualSize,
  assertZipTotal,
  inflateWithCeiling,
} from '../src/engine/limits';
import { applyTrueRedaction } from '../src/engine/redact';

// ---------------------------------------------------------------------------
// tiny harness
// ---------------------------------------------------------------------------

let pass = 0;
let fail = 0;

function ok(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function okAsync(name: string, cond: boolean, detail = ''): Promise<void> {
  ok(name, cond, detail);
}

/** Expect fn() to throw (optionally of the given class) — returns the error. */
function catchThrow(fn: () => unknown): { threw: boolean; error: unknown } {
  try {
    fn();
    return { threw: false, error: undefined };
  } catch (error) {
    return { threw: true, error };
  }
}

async function catchThrowAsync(fn: () => Promise<unknown>): Promise<{ threw: boolean; error: unknown }> {
  try {
    await fn();
    return { threw: false, error: undefined };
  } catch (error) {
    return { threw: true, error };
  }
}

function isLimitError(error: unknown): boolean {
  return error instanceof DecompressionLimitError;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---------------------------------------------------------------------------
// (a) hand-crafted ZIP with a lying central directory
// ---------------------------------------------------------------------------

function u16(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff];
}

function u32(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

function concat(...parts: Array<Uint8Array | number[]>): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(new Uint8Array(Array.isArray(p) ? p : p), off);
    off += p.length;
  }
  return out;
}

function ascii(s: string): number[] {
  return Array.from(s).map((c) => c.charCodeAt(0));
}

const CRC32_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal single-entry zip: local file header + deflate payload + central
 * directory + EOCD. The CENTRAL directory's uncompressed-size field carries
 * the lie (JSZip trusts it); the local header stays honest.
 */
function buildLyingZip(real: Uint8Array, compressed: Uint8Array, lieUncompressed: number): Uint8Array {
  const name = ascii('word/document.xml');
  const crc = crc32(real);

  const local = concat(
    u32(0x04034b50), u16(20), u16(0), u16(8), u16(0), u16(0x21),
    u32(crc), u32(compressed.length), u32(real.length),
    u16(name.length), u16(0),
    name, compressed,
  );

  const centralStart = local.length;
  const central = concat(
    u32(0x02014b50), u16(20), u16(20), u16(0), u16(8), u16(0), u16(0x21),
    u32(crc), u32(compressed.length), u32(lieUncompressed),
    u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(0), // local header sits at offset 0
    name,
  );

  const eocd = concat(
    u32(0x06054b50), u16(0), u16(0), u16(1), u16(1),
    u32(central.length), u32(centralStart), u16(0),
  );

  return concat(local, central, eocd);
}

/**
 * Mirror of convert.ts unzipEntries' guard flow (the function itself is
 * module-private by design): loadAsync → declared-size list → total check →
 * per-entry check before entry.async('string').
 */
async function unzipStyleGuard(
  zipBytes: Uint8Array,
  match: (path: string) => boolean,
): Promise<Map<string, string>> {
  const zip = await JSZip.loadAsync(zipBytes);
  const declaredOf = (entry: unknown): number | undefined =>
    (entry as { _data?: { uncompressedSize?: number } } | undefined)?._data?.uncompressedSize;
  const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
  assertZipTotal(paths.map((p) => ({ name: p, declared: declaredOf(zip.files[p]) })));
  const result = new Map<string, string>();
  for (const path of paths) {
    if (match(path)) {
      assertDeclaredSize(path, declaredOf(zip.files[path]));
      result.set(path, await zip.files[path].async('string'));
    }
  }
  return result;
}

async function testZipDeclaredGuards(): Promise<void> {
  console.log('(a) zip declared-size guards');

  const real = Buffer.from('<w:document xmlns:w="urn:x"/><w:body><w:p/></w:body>');
  const compressed = deflateSync(real);
  const LIE = 0x30000000; // 768 MB — above the 512 MB ceiling

  // loadAsync itself succeeds (JSZip only parses the central directory here)…
  const lyingZip = buildLyingZip(real, compressed, LIE);
  const loaded = await JSZip.loadAsync(lyingZip);
  const entry = loaded.files['word/document.xml'] as unknown as { _data?: { uncompressedSize?: number } };
  const declared = entry?._data?.uncompressedSize;
  await okAsync('JSZip exposes the lying central-directory size', declared === LIE, `got ${declared}`);
  ok('lying zip is otherwise tiny', lyingZip.length < 4096, `${lyingZip.length} bytes`);

  // …but the unzip-style guard must refuse it at the TOTAL check…
  const totalRun = await catchThrowAsync(() => unzipStyleGuard(lyingZip, () => true));
  ok('unzip-style guard throws DecompressionLimitError (total)', totalRun.threw && isLimitError(totalRun.error));
  if (isLimitError(totalRun.error)) {
    ok('refusal names the zip archive context', (totalRun.error as Error).message.includes('zip archive'));
  }

  // …and at the PER-ENTRY check (independent of the sum).
  const perEntry = catchThrow(() => assertDeclaredSize('word/document.xml', LIE));
  ok('assertDeclaredSize throws on the lying entry alone', perEntry.threw && isLimitError(perEntry.error));

  // Control: a REAL JSZip-built archive passes untouched.
  const honest = new JSZip();
  honest.file('word/document.xml', real.toString('latin1'));
  honest.file('docProps/app.xml', '<Properties/>');
  const honestBytes = await honest.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const guardRun = await catchThrowAsync(() => unzipStyleGuard(honestBytes, (p) => p === 'word/document.xml'));
  const got = guardRun.error === undefined && !guardRun.threw ? await unzipStyleGuard(honestBytes, (p) => p === 'word/document.xml') : null;
  ok('honest zip passes the guard flow', got !== null && got.get('word/document.xml') === real.toString('latin1'));
}

// ---------------------------------------------------------------------------
// (b) inflateWithCeiling
// ---------------------------------------------------------------------------

async function testInflateWithCeiling(): Promise<void> {
  console.log('(b) inflateWithCeiling');

  if (typeof globalThis.DecompressionStream === 'undefined') {
    // Contract: null is reserved for "API missing" — callers then use the sync
    // decode + assertActualSize fallback. Nothing else to verify here.
    console.log('  SKIP DecompressionStream unavailable in this runtime');
    return;
  }

  // 1. Flate bomb: 600 MB of zeros deflates to ~KBs; the streaming loop must
  //    throw once the RUNNING output crosses the ceiling.
  const bombPlain = Buffer.alloc(600 * 1024 * 1024, 0);
  const bomb = new Uint8Array(deflateSync(bombPlain));
  ok('bomb is tiny compressed / huge decompressed', bomb.length < 1024 * 1024 && 600 * 1024 * 1024 > UNCOMPRESSED_CEIL_BYTES, `${bomb.length} compressed`);
  const bombRun = await catchThrowAsync(() => inflateWithCeiling(bomb));
  ok('flate bomb throws DecompressionLimitError', bombRun.threw && isLimitError(bombRun.error));
  if (isLimitError(bombRun.error)) {
    ok('bomb error message carries the ceiling', (bombRun.error as Error).message.includes('512 MB'));
  }

  // 2. Legit payload inflates byte-identical to node:zlib's own inflateSync.
  const sample = new Uint8Array(1024 * 1024);
  for (let i = 0; i < sample.length; i++) sample[i] = (i * 31 + (i >> 7)) & 0xff; // compressible-ish, non-trivial
  const sampleDeflated = new Uint8Array(deflateSync(sample));
  const inflated = await inflateWithCeiling(sampleDeflated);
  await okAsync('normal payload returns a buffer (not null)', inflated !== null);
  if (inflated) {
    ok('normal payload byte-identical to inflateSync', bytesEqual(inflated, inflateSync(sampleDeflated)));
    ok('normal payload byte-identical to the source', bytesEqual(inflated, sample));
  }

  // 3. deflate-raw retry: raw-deflate payloads (no zlib wrapper) recover via
  //    the one-shot 'deflate-raw' retry.
  const rawDeflated = new Uint8Array(deflateRawSync(sample));
  const rawInflated = await inflateWithCeiling(rawDeflated);
  await okAsync('raw-deflate payload recovered via retry', rawInflated !== null && bytesEqual(rawInflated, sample));

  // 4. Corrupt data still throws (never silently returns garbage/null).
  const corrupt = new Uint8Array([0x78, 0x9c, 0x01, 0x02, 0x03, 0x04, 0x05]);
  const corruptRun = await catchThrowAsync(() => inflateWithCeiling(corrupt));
  ok('corrupt flate data throws', corruptRun.threw && !isLimitError(corruptRun.error));

  // 5. Boundary semantics with a small custom ceiling — only strictly-greater
  //    trips, so a payload at EXACTLY the ceiling is legitimate.
  const tiny = new Uint8Array(1024 * 1024).fill(0x41);
  const tinyDeflated = new Uint8Array(deflateSync(tiny));
  const atCeiling = await inflateWithCeiling(tinyDeflated, tiny.length);
  await okAsync('exactly-at-ceiling payload passes', atCeiling !== null && bytesEqual(atCeiling, tiny));
  const overRun = await catchThrowAsync(() => inflateWithCeiling(tinyDeflated, tiny.length - 1));
  ok('one-byte-over-ceiling payload throws', overRun.threw && isLimitError(overRun.error));
}

// ---------------------------------------------------------------------------
// (c) assert units
// ---------------------------------------------------------------------------

function testAssertUnits(): void {
  console.log('(c) assert units');

  const MB = 1024 * 1024;

  // assertDeclaredSize
  ok('declared undefined = unknown = pass-through', !catchThrow(() => assertDeclaredSize('x', undefined)).threw);
  ok('declared small passes', !catchThrow(() => assertDeclaredSize('x', 100)).threw);
  ok('declared exactly at ceiling passes (strictly-greater only)', !catchThrow(() => assertDeclaredSize('x', UNCOMPRESSED_CEIL_BYTES)).threw);
  const dOver = catchThrow(() => assertDeclaredSize('x', UNCOMPRESSED_CEIL_BYTES + 1));
  ok('declared ceiling+1 throws DecompressionLimitError', dOver.threw && isLimitError(dOver.error));
  ok('declared NaN never trips (no guess)', !catchThrow(() => assertDeclaredSize('x', NaN)).threw);

  // assertActualSize
  ok('actual small passes', !catchThrow(() => assertActualSize('y', 100)).threw);
  ok('actual exactly at ceiling passes', !catchThrow(() => assertActualSize('y', UNCOMPRESSED_CEIL_BYTES)).threw);
  const aOver = catchThrow(() => assertActualSize('y', UNCOMPRESSED_CEIL_BYTES + 1));
  ok('actual ceiling+1 throws DecompressionLimitError', aOver.threw && isLimitError(aOver.error));

  // assertZipTotal
  ok('zip total empty passes', !catchThrow(() => assertZipTotal([])).threw);
  ok('zip total ignores unknown (undefined) sizes', !catchThrow(() => assertZipTotal([{ name: 'a', declared: undefined }, { name: 'b', declared: undefined }])).threw);
  ok('zip total at ceiling passes', !catchThrow(() => assertZipTotal([{ name: 'a', declared: 256 * MB }, { name: 'b', declared: 256 * MB }])).threw);
  const zOver = catchThrow(() => assertZipTotal([{ name: 'a', declared: 400 * MB }, { name: 'b', declared: 400 * MB }]));
  ok('zip total over ceiling throws', zOver.threw && isLimitError(zOver.error));
  const zMixed = catchThrow(() => assertZipTotal([{ name: 'a', declared: 300 * MB }, { name: 'b', declared: undefined }, { name: 'c', declared: 300 * MB }]));
  ok('zip total counts known sizes even when mixed with unknown', zMixed.threw && isLimitError(zMixed.error));
  const zCustom = catchThrow(() => assertZipTotal([{ name: 'a', declared: 2 }], 1));
  ok('zip total honors a custom ceiling', zCustom.threw && isLimitError(zCustom.error));

  // error shape (mirrors the errors.ts code convention; message is user-facing)
  const err = catchThrow(() => assertActualSize('shape check', UNCOMPRESSED_CEIL_BYTES + 1)).error as DecompressionLimitError;
  ok('error is an Error with code field', err instanceof Error && err.code === 'DECOMPRESSION_LIMIT_EXCEEDED');
  ok('error name is DecompressionLimitError', err.name === 'DecompressionLimitError');
  ok('error message is user-facing', err.message.startsWith('Document expands beyond the 512 MB decompression safety limit'), err.message);
}

// ---------------------------------------------------------------------------
// (d) engine wiring — redact.ts site 3 end-to-end through applyTrueRedaction
// ---------------------------------------------------------------------------

/** Page whose single content stream is the given raw bytes, Filter=/FlateDecode. */
async function flateContentPageDoc(content: Uint8Array): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  const dict = doc.context.obj({ Length: content.length, Filter: 'FlateDecode' });
  const stream = PDFRawStream.of(dict, content);
  page.node.set(PDFName.of('Contents'), doc.context.register(stream));
  return doc;
}

async function testRedactWiring(): Promise<void> {
  console.log('(d) engine wiring (redact content streams)');

  // Control: a LEGIT flate content stream is decoded by the streaming path and
  // redaction proceeds exactly as before (page processed, no warnings).
  const legit = deflateSync(Buffer.from('BT /F1 12 Tf 10 100 Td (Hi) Tj ET'));
  const legitDoc = await flateContentPageDoc(new Uint8Array(legit));
  const farAway = new Map([[0, [{ x: 150, y: 150, w: 20, h: 20 }]]]);
  const stats = await applyTrueRedaction(legitDoc, farAway);
  ok('legit flate content stream: page processed', stats.pagesProcessed === 1);
  ok('legit flate content stream: no warnings', stats.warnings.length === 0);

  // Bomb: content stream inflates to 600 MB of zeros (tiny compressed). The
  // streaming decode must refuse it mid-flight; applyTrueRedaction must fail
  // closed with the limit message surfaced (page failure → final throw).
  const bomb = new Uint8Array(deflateSync(Buffer.alloc(600 * 1024 * 1024, 0)));
  const bombDoc = await flateContentPageDoc(bomb);
  const somewhere = new Map([[0, [{ x: 0, y: 0, w: 200, h: 200 }]]]);
  const bombRun = await catchThrowAsync(() => applyTrueRedaction(bombDoc, somewhere));
  ok('flate-bomb content stream fails the redaction (fail-closed)', bombRun.threw);
  const bombMsg = bombRun.error instanceof Error ? bombRun.error.message : String(bombRun.error);
  ok('redaction failure surfaces the limit message', bombMsg.includes('512 MB decompression safety limit'), bombMsg.slice(0, 120));
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log(`decompression limits — ceiling = ${UNCOMPRESSED_CEIL_BYTES} bytes (${UNCOMPRESSED_CEIL_BYTES / (1024 * 1024)} MB)`);
  await testZipDeclaredGuards();
  await testInflateWithCeiling();
  testAssertUnits();
  await testRedactWiring();
  console.log(`LIMITS: ${pass} pass / ${fail} fail`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
