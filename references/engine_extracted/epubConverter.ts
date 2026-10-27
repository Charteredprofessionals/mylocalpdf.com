import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import { performPageOcr } from './ocrEngine';

export interface EpubConversionOptions {
  bookTitle?: string;
  bookAuthor?: string;
  bookLanguage?: string;
  useOcr?: boolean;
  ocrLanguage?: string;
  onProgress?: (progress: number, status: string) => void;
}

/**
 * Converts a PDF Document (Digital or Scanned) to a compliant EPUB 3.0 e-book file.
 */
export async function convertPdfToEpub(
  fileBytes: Uint8Array,
  options: EpubConversionOptions = {}
): Promise<Uint8Array> {
  const {
    bookTitle = 'Untitled Book',
    bookAuthor = 'PdfEditor Author',
    bookLanguage = 'en',
    useOcr = false,
    ocrLanguage = 'eng',
    onProgress,
  } = options;

  if (onProgress) onProgress(0.1, 'Parsing PDF pages and chapters...');
  const loadingTask = pdfjsLib.getDocument({ data: fileBytes.slice() });
  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;

  const zip = new JSZip();

  // 1. mimetype (Must be first, uncompressed string)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  zip.file('META-INF/container.xml', containerXml);

  // 3. Extract text/chapters page by page
  const chapters: { id: string; title: string; html: string }[] = [];

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    if (onProgress) {
      onProgress(
        0.1 + (pageNum / numPages) * 0.75,
        `Extracting Chapter / Page ${pageNum} of ${numPages}...`
      );
    }

    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const digitalText = (textContent.items as any[])
      .map((it) => it.str || '')
      .join('')
      .trim();
    const isScanned = digitalText.length === 0;

    let pageParagraphs: string[] = [];

    if (isScanned || useOcr) {
      // Scanned PDF — OCR extraction
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');

      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const ocrItems = await performPageOcr(
          canvas,
          pageNum - 1,
          1.5,
          (prog, status) => {
            if (onProgress) {
              const overall = 0.1 + ((pageNum - 1 + prog) / numPages) * 0.75;
              onProgress(overall, `[Page ${pageNum}] ${status}`);
            }
          },
          ocrLanguage
        );

        ocrItems.sort((a, b) => a.y - b.y || a.x - b.x);
        pageParagraphs = ocrItems.map((it) => it.str);
      }
    } else {
      // Digital PDF — Extract text items
      const items = textContent.items as any[];
      let currentLineY = -999;
      let currentLineText = '';

      for (const it of items) {
        const str = it.str;
        if (!str) continue;

        const y = Math.round(it.transform[5]);
        if (Math.abs(y - currentLineY) > 8 && currentLineText.trim()) {
          pageParagraphs.push(currentLineText.trim());
          currentLineText = str;
          currentLineY = y;
        } else {
          currentLineText += (currentLineText ? ' ' : '') + str;
          currentLineY = y;
        }
      }

      if (currentLineText.trim()) {
        pageParagraphs.push(currentLineText.trim());
      }
    }

    const chapterId = `page_${pageNum}`;
    const chapterTitle = `Page ${pageNum}`;

    const chapterHtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${bookLanguage}">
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

  // 4. OEBPS/style.css
  const styleCss = `
body {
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
`;
  zip.file('OEBPS/style.css', styleCss);

  // 5. OEBPS/toc.ncx
  const bookUuid = `urn:uuid:${Math.random().toString(36).substring(2, 15)}-${Date.now()}`;
  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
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
    </navPoint>`
      )
      .join('')}
  </navMap>
</ncx>`;
  zip.file('OEBPS/toc.ncx', tocNcx);

  // 6. OEBPS/content.opf
  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${bookUuid}</dc:identifier>
    <dc:title>${escapeXml(bookTitle)}</dc:title>
    <dc:creator>${escapeXml(bookAuthor)}</dc:creator>
    <dc:language>${bookLanguage}</dc:language>
    <dc:date>${new Date().toISOString().split('T')[0]}</dc:date>
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="style" href="style.css" media-type="text/css"/>
    ${chapters.map((ch) => `<item id="${ch.id}" href="${ch.id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${chapters.map((ch) => `<itemref idref="${ch.id}"/>`).join('\n    ')}
  </spine>
</package>`;
  zip.file('OEBPS/content.opf', contentOpf);

  if (onProgress) onProgress(0.95, 'Compressing EPUB archive package...');
  const outBytes = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
  });

  if (onProgress) onProgress(1.0, 'EPUB e-book conversion complete!');
  return outBytes;
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
