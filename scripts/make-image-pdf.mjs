// Create a PDF with an embedded image for extract-images E2E test
import { PDFDocument, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';

// build a small PNG (red square with blue diagonal) via raw encoding
const W = 120, H = 90;
// minimal PNG encoder using zlib
import { deflateSync } from 'node:zlib';
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  const row = y * (1 + W * 3);
  raw[row] = 0;
  for (let x = 0; x < W; x++) {
    const o = row + 1 + x * 3;
    const diag = Math.abs(x - (y * W) / H) < 6;
    raw[o] = diag ? 30 : 220; raw[o + 1] = diag ? 90 : 40; raw[o + 2] = diag ? 220 : 60;
  }
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]);

const doc = await PDFDocument.create();
const page = doc.addPage([612, 792]);
const img = await doc.embedPng(png);
page.drawImage(img, { x: 200, y: 400, width: img.width, height: img.height });
page.drawRectangle({ x: 100, y: 100, width: 200, height: 120, color: rgb(0.9, 0.9, 0.5) });
page.drawText('Image extraction test page', { x: 72, y: 720, size: 16 });
const bytes = await doc.save();
writeFileSync('/home/z/my-project/upload/test-images.pdf', bytes);
console.log('created test-images.pdf', bytes.length, 'bytes');
