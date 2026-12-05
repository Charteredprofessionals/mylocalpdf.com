// PDF → EPUB 3.0 e-book converter — ported from the reference engine
// (upload/engine_extracted/epubConverter.ts), wired to the in-house OCR
// pipeline so scanned books convert as well.
//
// Produces a compliant EPUB 3: mimetype (stored, first entry), container.xml,
// one XHTML chapter per page, stylesheet, nav.xhtml (epub:type toc) + toc.ncx
// + content.opf spine.

import JSZip from 'jszip';
import type { PdfDocumentProxy } from '../pdfRenderer';
import type { Rotation } from '@/state/types';
import { performPageOcr, terminateOcrWorker } from '@/engine/ocrRecognize';
import { renderPageToCanvasEl } from './render';
import { escapeXml } from './winAnsi';

export interface EpubConversionOptions {
  bookTitle?: string;
  bookAuthor?: string;
  bookLanguage?: string;
  /** Force OCR even on pages with a text layer. */
  useOcr?: boolean;
  ocrLanguage?: string;
  onProgress?: (progress: number, status: string) => void;
}

/** Book-level metadata for the package builder (plain data across the worker boundary). */
export interface EpubBookMeta {
  bookTitle: string;
  bookAuthor: string;
  bookLanguage: string;
}

interface PageParagraphItem {
  str: string;
  // pdf.js text items carry a 6-element transform, NOT a `y` field — baseline
  // is transform[5] (same convention as the docx converter). Bug-Hunt A5:
  // reading it.y collapsed every page into one paragraph.
  transform?: number[];
}

/** pdf.js Util.transform equivalent — 3x2 matrix multiply m1 * m2 (Bug-Hunt C6). */
function mulTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Assemble the EPUB container from per-page paragraph lists — Task 65
 * (v3.17.0) worker split: chapter XHTML, toc.ncx, content.opf and the JSZip
 * archive compression are pure string/zip work and run OFF the main thread
 * via exportOps.buildEpubPackage ('epubpack' op); this module holds the
 * identical core (ADR-0010: ONE algorithm source). Input is plain data
 * (string[][] paragraphs per page) produced by the extraction half, which
 * must stay on the main thread (pdf.js text layer + canvas OCR).
 *
 * Moved verbatim from the former fused convertPdfToEpub: one XHTML chapter
 * per page (including blank pages → chapter with just the heading),
 * mimetype stored first, container.xml, stylesheet, nav.xhtml (EPUB3 toc) +
 * toc.ncx + content.opf.
 */
export async function buildEpubPackage(
  paragraphsPerPage: string[][],
  meta: EpubBookMeta,
): Promise<Uint8Array> {
  const { bookTitle, bookAuthor, bookLanguage } = meta;
  const zip = new JSZip();

  // 1. mimetype — must be the first entry, uncompressed
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  const chapters: { id: string; title: string; html: string }[] = [];

  for (let n = 0; n < paragraphsPerPage.length; n++) {
    const pageParagraphs = paragraphsPerPage[n] ?? [];
    const pageNum = n + 1;

    const chapterId = `page_${pageNum}`;
    const chapterTitle = `Page ${pageNum}`;
    const chapterHtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(bookLanguage)}">
<head>
  <title>${chapterTitle}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <section class="chapter">
    <h2>${chapterTitle}</h2>
    ${pageParagraphs.map((p) => `<p>${escapeXml(p)}</p>`).join('\n    ')}
  </section>
</body>
</html>`;

    chapters.push({ id: chapterId, title: chapterTitle, html: chapterHtml });
    zip.file(`OEBPS/${chapterId}.xhtml`, chapterHtml);
  }

  // 4. stylesheet
  zip.file(
    'OEBPS/style.css',
    `body {
  font-family: "Georgia", "Times New Roman", serif;
  margin: 5%;
  line-height: 1.6;
  color: #1a1a1a;
  background-color: #ffffff;
}
h1, h2, h3 {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #111827;
  margin-top: 1.5em;
  margin-bottom: 0.5em;
}
h2 {
  font-size: 1.4em;
  border-bottom: 1px solid #e5e7eb;
  padding-bottom: 0.3em;
}
p {
  margin: 0 0 1em 0;
  text-align: justify;
}
`,
  );

  // 5. nav.xhtml — the EPUB3 nav document is REQUIRED (EPUB3 §3.4.7.2; the
  // legacy toc.ncx alone made the package invalid for EPUB3 checkers).
  // Same chapter list as the NCX, same XHTML style as the chapters.
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(bookLanguage)}">
<head>
  <title>Table of Contents</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h2>Table of Contents</h2>
    <ol>
      ${chapters.map((ch) => `<li><a href="${ch.id}.xhtml">${escapeXml(ch.title)}</a></li>`).join('\n      ')}
    </ol>
  </nav>
</body>
</html>`,
  );

  // 6. toc.ncx
  const bookUuid = `urn:uuid:${Math.random().toString(36).substring(2, 15)}-${Date.now()}`;
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${bookUuid}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle>
    <text>${escapeXml(bookTitle)}</text>
  </docTitle>
  <navMap>
    ${chapters
      .map(
        (ch, idx) => `
    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(ch.title)}</text></navLabel>
      <content src="${ch.id}.xhtml"/>
    </navPoint>`,
      )
      .join('')}
  </navMap>
</ncx>`,
  );

  // 7. content.opf
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${bookUuid}</dc:identifier>
    <dc:title>${escapeXml(bookTitle)}</dc:title>
    <dc:creator>${escapeXml(bookAuthor)}</dc:creator>
    <dc:language>${escapeXml(bookLanguage)}</dc:language>
    <dc:date>${new Date().toISOString().split('T')[0]}</dc:date>
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="style" href="style.css" media-type="text/css"/>
    ${chapters.map((ch) => `<item id="${ch.id}" href="${ch.id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n    ')}
  </manifest>
  <spine toc="ncx">
    <itemref idref="nav"/>
    ${chapters.map((ch) => `<itemref idref="${ch.id}"/>`).join('\n    ')}
  </spine>
</package>`,
  );

  const outBytes = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
  });
  return outBytes;
}

export async function convertPdfToEpub(
  pdfDoc: PdfDocumentProxy,
  pageInfos: Array<{ originalIndex: number; rotation: Rotation; isBlank?: boolean }>,
  options: EpubConversionOptions = {},
): Promise<Uint8Array> {
  const {
    bookTitle = 'Untitled Book',
    bookAuthor = 'PdfEditor',
    bookLanguage = 'en',
    useOcr = false,
    ocrLanguage = 'eng',
    onProgress,
  } = options;

  const numPages = pageInfos.length;
  // Task 65 worker split: the extraction half stays main-thread (pdf.js text
  // layer + canvas OCR) and collects PLAIN paragraph strings per page; the
  // container assembly (chapter XHTML + toc + opf + zip compression) runs
  // off-thread (exportOps.buildEpubPackage, 'epubpack' op) with this module's
  // core as the identical synchronous fallback.
  const paragraphsPerPage: string[][] = [];

  for (let n = 0; n < numPages; n++) {
    const info = pageInfos[n];
    const pageNum = n + 1;
    onProgress?.(0.05 + (n / numPages) * 0.8, `Extracting chapter / page ${pageNum} of ${numPages}…`);

    const pageParagraphs: string[] = [];

    if (!info.isBlank) {
      const page = await pdfDoc.getPage(info.originalIndex + 1);
      const textContent = await page.getTextContent();
      const items = textContent.items as unknown as PageParagraphItem[];
      const digitalText = items.map((it) => it.str || '').join('').trim();

      if (!digitalText || useOcr) {
        // Scanned page — OCR the rendered raster.
        const { canvas, scale } = await renderPageToCanvasEl(pdfDoc, info.originalIndex, info.rotation, 1600);
        const { words } = await performPageOcr(
          canvas,
          info.originalIndex,
          scale,
          (p, status) => onProgress?.(
            0.05 + ((n + p) / numPages) * 0.8,
            `[Page ${pageNum}] ${status}`,
          ),
          ocrLanguage,
        );
        // Group words into paragraph-ish lines by vertical proximity.
        let currentLine = '';
        let currentY = -999;
        for (const w of words) {
          if (Math.abs(w.y - currentY) > w.height * 0.8 && currentLine.trim()) {
            pageParagraphs.push(currentLine.trim());
            currentLine = w.str;
            currentY = w.y;
          } else {
            currentLine += (currentLine ? ' ' : '') + w.str;
            currentY = w.y;
          }
        }
        if (currentLine.trim()) pageParagraphs.push(currentLine.trim());
      } else {
        // Digital page — group text items into lines by baseline.
        // Bug-Hunt C6 — raw transform[5] is unrotated user space: on
        // /Rotate 90/180/270 pages the baseline key collapsed lines (visual y
        // lives in user x). Map through the page viewport exactly like
        // textEdit.ts so grouping uses VISUAL y (display frame, y-down).
        const viewport = page.getViewport({ scale: 1, rotation: info.rotation });
        const vpTransform = viewport.transform as unknown as number[];
        let currentLineY = -999;
        let currentLineText = '';
        for (const it of items) {
          const str = it.str;
          if (!str) continue;
          const y = Math.round(mulTransform(vpTransform, it.transform ?? [1, 0, 0, 1, 0, 0])[5]);
          if (Math.abs(y - currentLineY) > 8 && currentLineText.trim()) {
            pageParagraphs.push(currentLineText.trim());
            currentLineText = str;
            currentLineY = y;
          } else {
            currentLineText += (currentLineText ? ' ' : '') + str;
            currentLineY = y;
          }
        }
        if (currentLineText.trim()) pageParagraphs.push(currentLineText.trim());
      }
    }

    paragraphsPerPage.push(pageParagraphs);
  }

  onProgress?.(0.95, 'Compressing EPUB archive package…');
  const { buildEpubPackage: buildPkg } = await import('../exportOps');
  const outBytes = await buildPkg(paragraphsPerPage, { bookTitle, bookAuthor, bookLanguage });
  onProgress?.(1, 'EPUB e-book conversion complete');
  await terminateOcrWorker(ocrLanguage);
  return outBytes;
}
