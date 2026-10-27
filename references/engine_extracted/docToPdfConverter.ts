import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';

export interface DocToPdfOptions {
  fontSize?: number;
  lineHeight?: number;
  margin?: number;
  pageSize?: 'A4' | 'Letter';
  onProgress?: (progressPercent: number) => void;
}

/**
 * Replaces Unicode characters outside standard WinAnsi with clean, readable ASCII equivalents
 * so pdf-lib Helvetica standard fonts never throw encoding errors.
 */
export function sanitizeForWinAnsi(input: string): string {
  if (!input) return '';

  return input
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'") // Smart single quotes
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"') // Smart double quotes
    .replace(/[\u2013\u2014]/g, '-') // En-dash & Em-dash
    .replace(/\u2026/g, '...') // Horizontal ellipsis
    .replace(/[\u2022\u2023\u25E6\u2043\u2219]/g, '* ') // Bullets
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ') // Non-breaking & wide spaces
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '') // Zero-width spaces
    .replace(/\t/g, '    ') // Tabs to 4 spaces
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, (char) => {
      // For other unmapped unicode characters, fall back to safe representation or space
      const code = char.charCodeAt(0);
      if (code >= 0x2190 && code <= 0x21ff) return '->'; // Arrows
      if (code === 0x2713 || code === 0x2714) return '[OK]'; // Checkmarks
      if (code === 0x2717 || code === 0x2718) return '[X]'; // X marks
      return ' ';
    });
}

/**
 * Extracts clean, formatted text from Microsoft Word (.docx) binary files using JSZip and DOMParser.
 */
export async function extractTextFromDocx(arrayBuffer: ArrayBuffer): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const documentXmlFile = zip.file('word/document.xml');
    
    if (!documentXmlFile) {
      throw new Error('word/document.xml not found inside DOCX package');
    }

    const xmlContent = await documentXmlFile.async('text');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlContent, 'application/xml');

    const paragraphs = xmlDoc.getElementsByTagName('w:p');
    const outputLines: string[] = [];

    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i];
      
      // Check if this paragraph is a heading or list item
      const pStyle = p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') || '';
      const isHeading1 = /heading\s*1/i.test(pStyle);
      const isHeading2 = /heading\s*2/i.test(pStyle);
      const isList = p.getElementsByTagName('w:numPr').length > 0;

      const textNodes = p.getElementsByTagName('w:t');
      let pText = '';
      for (let t = 0; t < textNodes.length; t++) {
        pText += textNodes[t].textContent || '';
      }

      const cleanText = pText.trim();
      if (!cleanText) {
        outputLines.push('');
        continue;
      }

      if (isHeading1) {
        outputLines.push(`# ${cleanText}`);
      } else if (isHeading2) {
        outputLines.push(`## ${cleanText}`);
      } else if (isList) {
        outputLines.push(`* ${cleanText}`);
      } else {
        outputLines.push(cleanText);
      }
    }

    return outputLines.join('\n');
  } catch (err) {
    console.warn('DOCX XML parsing error, attempting text fallback:', err);
    throw new Error('Could not parse DOCX file structure. Please ensure it is a valid Word document.');
  }
}

/**
 * Extracts clean text from RTF content by stripping RTF control sequences.
 */
export function extractTextFromRtf(rtfContent: string): string {
  if (!rtfContent) return '';

  let text = rtfContent
    .replace(/\\par[d]?(\s*)/gi, '\n') // Paragraph breaks
    .replace(/\\tab(\s*)/gi, '    ') // Tabs
    .replace(/\\line(\s*)/gi, '\n') // Line breaks
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) // Hex characters
    .replace(/\\u([0-9]{1,5})([?]?)/g, (_, dec) => String.fromCharCode(parseInt(dec, 10))) // Unicode characters
    .replace(/\{\*?\\[^{}]+;?\}/g, '') // Control groups
    .replace(/\\[a-zA-Z]+(-?[0-9]+)? ?/g, '') // Control words
    .replace(/[{}]/g, '') // Braces
    .trim();

  return text;
}

/**
 * Extracts clean text from HTML content while preserving headers and lists.
 */
export function extractTextFromHtml(htmlContent: string): string {
  if (!htmlContent) return '';

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlContent, 'text/html');

    // Remove scripts, styles, head
    const unwanted = doc.querySelectorAll('script, style, head, meta, link');
    unwanted.forEach((el) => el.remove());

    const lines: string[] = [];
    let currentLine = '';

    const blockTags = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TR', 'BR', 'HR']);

    const traverse = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || '';
        currentLine += text;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const tag = el.tagName.toUpperCase();

        if (tag === 'H1') currentLine += '\n# ';
        if (tag === 'H2') currentLine += '\n## ';
        if (tag === 'H3') currentLine += '\n### ';
        if (tag === 'LI') currentLine += '\n* ';

        for (let i = 0; i < el.childNodes.length; i++) {
          traverse(el.childNodes[i]);
        }

        if (blockTags.has(tag)) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = '';
        }
      }
    };

    traverse(doc.body || doc.documentElement);
    if (currentLine.trim()) lines.push(currentLine.trim());

    return lines.join('\n');
  } catch (err) {
    return htmlContent.replace(/<[^>]*>?/gm, '');
  }
}

/**
 * Splits a single word into safe chunks if it exceeds the maximum page content width.
 */
function splitLongWord(word: string, font: any, fontSize: number, maxWidth: number): string[] {
  const chunks: string[] = [];
  let currentChunk = '';

  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const testChunk = currentChunk + char;
    const width = font.widthOfTextAtSize(testChunk, fontSize);

    if (width > maxWidth && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = char;
    } else {
      currentChunk = testChunk;
    }
  }

  if (currentChunk) chunks.push(currentChunk);
  return chunks;
}

/**
 * Converts Text, DOCX, Markdown, CSV, HTML, and RTF documents into standard PDF files.
 * Non-blocking, handles long documents safely with yield breaks.
 */
export async function convertDocToPdf(
  rawContent: string,
  fileName: string,
  options: DocToPdfOptions = {}
): Promise<Uint8Array> {
  const { fontSize = 11, lineHeight = 16, margin = 40, pageSize = 'A4', onProgress } = options;

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = pageSize === 'A4' ? 595.28 : 612;
  const pageHeight = pageSize === 'A4' ? 841.89 : 792;
  const contentWidth = pageWidth - margin * 2;

  // Sanitize text for WinAnsi safely
  const cleanContent = sanitizeForWinAnsi(rawContent);
  const rawLines = cleanContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  let currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let currentY = pageHeight - margin - 20;

  // Add document title header on Page 1
  const sanitizedTitle = sanitizeForWinAnsi(fileName.replace(/\.[^/.]+$/, ''));
  if (sanitizedTitle) {
    currentPage.drawText(sanitizedTitle, {
      x: margin,
      y: currentY,
      size: 16,
      font: boldFont,
      color: rgb(0.1, 0.1, 0.2),
    });
    currentY -= 28;
  }

  const totalLines = rawLines.length;

  for (let lineIdx = 0; lineIdx < totalLines; lineIdx++) {
    // Yield every 100 lines to prevent UI thread lock
    if (lineIdx % 100 === 0 && lineIdx > 0) {
      if (onProgress) onProgress(Math.round((lineIdx / totalLines) * 90));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const rawLine = rawLines[lineIdx];

    // Paragraph gap
    if (!rawLine.trim()) {
      currentY -= lineHeight * 0.75;
      if (currentY < margin + 30) {
        currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
        currentY = pageHeight - margin - 10;
      }
      continue;
    }

    const isHeading1 = rawLine.startsWith('# ');
    const isHeading2 = rawLine.startsWith('## ') || rawLine.startsWith('===');
    const isBullet = rawLine.trim().startsWith('* ') || rawLine.trim().startsWith('- ');

    const cleanLine = isHeading1 || isHeading2
      ? rawLine.replace(/^[#=]+\s*/, '')
      : isBullet
      ? rawLine.replace(/^[\*\-]\s*/, '')
      : rawLine;

    const currentFont = isHeading1 || isHeading2 ? boldFont : font;
    const currentSize = isHeading1 ? 15 : isHeading2 ? 13 : fontSize;
    const currentLineHeight = isHeading1 ? 22 : isHeading2 ? 18 : lineHeight;

    const words = cleanLine.split(' ');
    let currentSegment = '';

    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      if (!word) continue;

      // Check if single word exceeds content width (e.g. long URL)
      const wordWidth = currentFont.widthOfTextAtSize(word, currentSize);
      if (wordWidth > contentWidth) {
        // Draw whatever was in current segment first
        if (currentSegment) {
          if (currentY < margin + 30) {
            currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
            currentY = pageHeight - margin - 10;
          }
          currentPage.drawText(currentSegment, {
            x: isBullet ? margin + 14 : margin,
            y: currentY,
            size: currentSize,
            font: currentFont,
            color: rgb(0.15, 0.15, 0.15),
          });
          currentY -= currentLineHeight;
          currentSegment = '';
        }

        // Split long word into chunks
        const chunks = splitLongWord(word, currentFont, currentSize, contentWidth);
        for (let c = 0; c < chunks.length; c++) {
          if (c === chunks.length - 1) {
            currentSegment = chunks[c];
          } else {
            if (currentY < margin + 30) {
              currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
              currentY = pageHeight - margin - 10;
            }
            currentPage.drawText(chunks[c], {
              x: isBullet ? margin + 14 : margin,
              y: currentY,
              size: currentSize,
              font: currentFont,
              color: rgb(0.15, 0.15, 0.15),
            });
            currentY -= currentLineHeight;
          }
        }
        continue;
      }

      const testSegment = currentSegment ? `${currentSegment} ${word}` : word;
      const segmentWidth = currentFont.widthOfTextAtSize(testSegment, currentSize);

      if (segmentWidth > contentWidth && currentSegment) {
        // Draw currentSegment line
        if (currentY < margin + 30) {
          currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
          currentY = pageHeight - margin - 10;
        }

        currentPage.drawText(currentSegment, {
          x: isBullet ? margin + 14 : margin,
          y: currentY,
          size: currentSize,
          font: currentFont,
          color: rgb(0.15, 0.15, 0.15),
        });

        currentY -= currentLineHeight;
        currentSegment = word;
      } else {
        currentSegment = testSegment;
      }
    }

    // Draw remaining line segment
    if (currentSegment) {
      if (currentY < margin + 30) {
        currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
        currentY = pageHeight - margin - 10;
      }

      currentPage.drawText(currentSegment, {
        x: isBullet ? margin + 14 : margin,
        y: currentY,
        size: currentSize,
        font: currentFont,
        color: rgb(0.15, 0.15, 0.15),
      });

      // Draw safe bullet symbol using hyphen/circle
      if (isBullet) {
        currentPage.drawText('-', {
          x: margin + 4,
          y: currentY,
          size: currentSize,
          font: boldFont,
          color: rgb(0.2, 0.4, 0.8),
        });
      }

      currentY -= currentLineHeight;
    }
  }

  // Draw footer page numbers
  const pageCount = pdfDoc.getPageCount();
  for (let i = 0; i < pageCount; i++) {
    const page = pdfDoc.getPage(i);
    const footerText = `Page ${i + 1} of ${pageCount}`;
    const textW = font.widthOfTextAtSize(footerText, 9);
    page.drawText(footerText, {
      x: (pageWidth - textW) / 2,
      y: margin / 2,
      size: 9,
      font,
      color: rgb(0.5, 0.5, 0.5),
    });
  }

  if (onProgress) onProgress(100);
  return await pdfDoc.save();
}
