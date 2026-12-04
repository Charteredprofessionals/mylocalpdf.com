/**
 * Image-heavy large-doc fixture (tech-debt #15 close-out, Task 62) — a
 * 24-page PDF whose every page is a full-bleed 1275×1650 gradient PNG
 * (US-Letter at 150 dpi), synthesized deterministically with node zlib (no
 * canvas needed). Realistic scanned-document weight (~1 MB/page) while the
 * per-page pixel dimensions stay large: this is the class Task 58 never
 * benchmarked — image-dense documents where per-page render + JPEG encode
 * dominates export/convert latency, unlike the text-only 150-page fixture.
 *
 * Output: scratch/image-heavy-bench.pdf (regenerable, gitignored dir).
 *
 * Run: bun scripts/make_image_heavy_fixture.mjs
 */
import { PDFDocument } from 'pdf-lib';
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const W = 1275;
const H = 1650;
const PAGES = 24;
const OUT = 'scratch/image-heavy-bench.pdf';

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

/** Deterministic gradient PNG, tinted per page so pages are distinct. */
function pngBytes(seed) {
  const raw = Buffer.alloc(H * (1 + W * 4));
  let o = 0;
  for (let y = 0; y < H; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      raw[o++] = Math.round((x * 255) / (W - 1));
      raw[o++] = Math.round((y * 255) / (H - 1));
      raw[o++] = (seed * 37 + ((x + y) % 16)) % 256;
      raw[o++] = 255;
    }
  }
  const idat = deflateSync(raw, { level: 6 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('scratch', { recursive: true });
const doc = await PDFDocument.create();
for (let i = 0; i < PAGES; i++) {
  const img = await doc.embedPng(pngBytes(i));
  const page = doc.addPage([612, 792]);
  page.drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
}
const bytes = await doc.save({ useObjectStreams: true });
writeFileSync(OUT, bytes);
console.log(`image-heavy fixture: ${OUT} — ${PAGES} pages, ${(bytes.length / 1024 / 1024).toFixed(1)} MB`);
