// AUDIT VERIFICATION: encrypted source -> savePdfNow path produces corrupt PDF?
// Simulates exactly what store.openWithPassword + savePdfNow do:
//   1. fileBytes = ENCRYPTED bytes (openBytes stores raw bytes after unlock)
//   2. exportModifiedPdf loads them with ignoreEncryption:true and copies pages
//   3. Round-trip the output through pdf.js WITH the correct password (should fail)
import { PDFDocument } from '@cantoo/pdf-lib';
import { readFile } from 'node:fs/promises';

const encBytes = new Uint8Array(await readFile('/home/z/my-project/upload/test-encrypted.pdf'));
console.log('[1] source is encrypted, bytes:', encBytes.length);

// Step: what exportModifiedPdf does with an encrypted sourceBytes
const source = await PDFDocument.load(encBytes, { ignoreEncryption: true });
console.log('[2] pdf-lib loaded with ignoreEncryption, isEncrypted =', source.isEncrypted);

const target = await PDFDocument.create();
const indices = source.getPageIndices();
const copied = await target.copyPages(source, indices);
copied.forEach((p) => target.addPage(p));
const out = await target.save({ useObjectStreams: true });
console.log('[3] export produced bytes:', out.length, 'header:', String.fromCharCode(...out.slice(0, 8)));

// Round-trip: does the exported PDF open with the password it was protected with?
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
let opened = false, err = null;
try {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(out), password: 'test123' }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  opened = true;
  console.log('[4] exported PDF opens WITH password:', true, '| page1 text:', JSON.stringify(tc.items.map(i => i.str).join(' ').slice(0, 60)));
} catch (e) {
  err = e;
  console.log('[4] exported PDF opens WITH password: FALSE —', e.name + ':', String(e.message).slice(0, 120));
}
// also try without password (should also fail if content intact-but-encrypted, or produce garbage)
try {
  const doc2 = await pdfjs.getDocument({ data: new Uint8Array(out) }).promise;
  const page2 = await doc2.getPage(1);
  const tc2 = await page2.getTextContent();
  console.log('[5] exported PDF opens WITHOUT password — text:', JSON.stringify(tc2.items.map(i => i.str).join(' ').slice(0, 60)));
} catch (e) {
  console.log('[5] exported PDF opens WITHOUT password: FALSE —', e.name + ':', String(e.message).slice(0, 120));
}
console.log(opened ? 'RESULT: export from encrypted source WORKS' : 'RESULT: CONFIRMED BUG — corrupt export');
