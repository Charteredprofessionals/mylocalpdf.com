/**
 * ≥100 MB streaming-export fixture (Task 65, v3.17.0) — N pages, every page a
 * full-bleed 1275×1650 gradient PNG (US-Letter at 150 dpi), tinted per page so
 * NO two pages share bytes (copyPages batching has real, distinct work).
 * Deflate level 1 keeps generation fast; gradients still land ~1.5-2.5 MB/page
 * → ~110-150 MB total for 60 pages. Output: scratch/stream-fixture.pdf
 * (regenerable, gitignored dir).
 *
 * Run: bun scripts/make_stream_fixture.mjs [pages]
 */
import { PDFDocument } from 'pdf-lib';
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const W = 1275;
const H = 1650;
const PAGES = Number(process.argv[2] ?? 60);
const OUT = 'scratch/stream-fixture.pdf';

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
  const idat = deflateSync(raw, { level: 1 });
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
console.log(`stream fixture: ${OUT} — ${PAGES} pages, ${(bytes.length / 1048576).toFixed(1)} MB`);
