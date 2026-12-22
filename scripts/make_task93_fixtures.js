// Task 93 fixtures — browser-E2E inputs for the reading batch.
// Run: bun scripts/make_task93_fixtures.js
//   public/qa-reading.pdf — 6-page text document (two-page spread + reflow
//                           targets: real embedded text, multi-page)
//   public/qa-book.epub   — compliant EPUB 3 (mimetype stored first,
//                           container.xml, OPF spine of 4 chapters, nav.xhtml
//                           + toc.ncx, cover PNG). Chapter 1 carries a
//                           <script> tag + onclick attr (sanitizer target),
//                           an internal spine link, an external https link
//                           and an embedded image (blob: URL target).
// (qa fixtures are never tracked — the push allowlist drops them.)
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import fs from 'node:fs';

const PARA = (n) =>
  `Reflow paragraph ${n}. The page canvas remains the WYSIWYG source of truth ` +
  `for editing and export; this column is a reading aid that reflows the same ` +
  `embedded text at a comfortable size. Paragraph wrapping happens at the ` +
  `sentence boundaries and short-line shapes the extraction heuristic detects, ` +
  `so long PDF lines break into readable sentences without losing words. ` +
  `Reading a forty-page scanned agreement should not need a magnifier.`;

(async () => {
  // ---- qa-reading.pdf --------------------------------------------------------
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < 6; p++) {
    const page = pdf.addPage([595, 842]);
    page.drawText(`qa-reading — page ${p + 1} of 6`, { x: 60, y: 780, size: 15, font, color: rgb(0.1, 0.1, 0.4) });
    for (let i = 0; i < 5; i++) {
      page.drawText(`Page ${p + 1} line ${i + 1}. Two-page view pairs pages side by side`, {
        x: 60, y: 740 - i * 30, size: 12, font, color: rgb(0.05, 0.05, 0.05),
      });
      page.drawText(`with the cover alone and book pairs after it (task 93).`, {
        x: 60, y: 726 - i * 30, size: 12, font, color: rgb(0.05, 0.05, 0.05),
      });
    }
    page.drawText(PARA(1 + p), { x: 60, y: 480, size: 11, font, color: rgb(0.05, 0.05, 0.05), maxWidth: 470 });
    page.drawText(PARA(21 + p), { x: 60, y: 380, size: 11, font, color: rgb(0.05, 0.05, 0.05), maxWidth: 470 });
  }
  const pdfBytes = await pdf.save();
  fs.writeFileSync('public/qa-reading.pdf', pdfBytes);
  console.log('wrote public/qa-reading.pdf', pdfBytes.length, 'bytes');

  // ---- qa-book.epub -----------------------------------------------------------
  // Minimal 8-bit RGB PNG cover (20x14 solid blue) — a REAL image the reader
  // must resolve to a blob: URL. Built by hand (no canvas in Node).
  const { deflateSync } = await import('node:zlib');
  const w = 20, h = 14;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 0x33; raw[o + 1] = 0x77; raw[o + 2] = 0xcc;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crcTable = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
    let crc = 0xffffffff;
    for (const b of body) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const crcB = Buffer.alloc(4); crcB.writeUInt32BE(crc);
    return Buffer.concat([len, body, crcB]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);

  const zip = new JSZip();
  // mimetype MUST be the first entry, STOREd (uncompressed) — EPUB §OCF
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);

  const chapters = [
    {
      file: 'ch1.xhtml', title: 'Chapter One — The Beginning',
      body: `<h1>Chapter One</h1>
<p>An opening paragraph that the reader must render with its <em>emphasis</em> and <strong>strength</strong> intact.</p>
<script>window.__epubXssFired = true;</script>
<p onclick="__epubAttrXssFired = true">A paragraph with an inline handler that must be dropped by the allowlist walker.</p>
<p>A link into the book: <a href="ch2.xhtml">read on in chapter two</a>, and a link out: <a href="https://example.com/outside">external reference</a>.</p>
<figure><img src="images/cover.png" alt="Blue cover tile" width="20" height="14"/><figcaption>The cover tile</figcaption></figure>
<blockquote>A quoted line that should carry the reader's own quote styling.</blockquote>`,
    },
    { file: 'ch2.xhtml', title: 'Chapter Two — Two-Page Thinking', body: `<h1>Chapter Two</h1><p>Second chapter body. Navigation between chapters is spine order, exactly as the OPF lists it.</p><p>Wrapped lines in this paragraph are long on purpose: the reader column must wrap them at the column width, never the book's own stylesheet.</p>` },
    { file: 'ch3.xhtml', title: 'Chapter Three — Lists & Tables', body: `<h1>Chapter Three</h1><ol start="3"><li>Numbered item three</li><li>Numbered item four</li></ol><table><tr><th>K</th><th>V</th></tr><tr><td>pages</td><td>6</td></tr></table>` },
    { file: 'ch4.xhtml', title: 'Chapter Four — The End', body: `<h1>Chapter Four</h1><p>Final chapter. The footer position readout should say chapter 4 of 4 here.</p>` },
  ];

  const manifest = chapters.map((c, i) =>
    `    <item id="ch${i + 1}" href="${c.file}" media-type="application/xhtml+xml"/>`,
  ).join('\n');
  const spine = chapters.map((c, i) => `    <itemref idref="ch${i + 1}"/>`).join('\n');

  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:qa-book-task93</dc:identifier>
    <dc:title>QA Book — Task 93 Reading</dc:title>
    <dc:creator>PdfEditor Harness</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-12-22T00:00:00Z</meta>
  </metadata>
  <manifest>
${manifest}
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover" href="images/cover.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`);

  const navList = chapters.map((c, i) =>
    `        <li><a href="${c.file}">${c.title}</a></li>`,
  ).join('\n');
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body>
  <nav epub:type="toc">
    <h1>Contents</h1>
    <ol>
${navList}
    </ol>
  </nav>
</body>
</html>`);

  const ncxPoints = chapters.map((c, i) => `    <navPoint id="np${i + 1}" playOrder="${i + 1}">
      <navLabel><text>${c.title}</text></navLabel>
      <content src="${c.file}"/>
    </navPoint>`).join('\n');
  zip.file('OEBPS/toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:qa-book-task93"/></head>
  <docTitle><text>QA Book — Task 93 Reading</text></docTitle>
  <navMap>
${ncxPoints}
  </navMap>
</ncx>`);

  for (const c of chapters) {
    zip.file(`OEBPS/${c.file}`, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${c.title}</title><link rel="stylesheet" href="style.css" type="text/css"/></head>
<body>
${c.body}
</body>
</html>`);
  }
  zip.file('OEBPS/style.css', 'body { background: red; font-size: 99px; } /* must be IGNORED by the reader */');
  zip.file('OEBPS/images/cover.png', png);

  // mimetype first + STORE — rewrite the archive with JSZip options respected:
  // JSZip preserves insertion order, and 'STORE' keeps mimetype uncompressed.
  const epubBytes = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
  });
  fs.writeFileSync('public/qa-book.epub', epubBytes);
  console.log('wrote public/qa-book.epub', epubBytes.length, 'bytes,', chapters.length, 'chapters, png', png.length, 'bytes');
})();
