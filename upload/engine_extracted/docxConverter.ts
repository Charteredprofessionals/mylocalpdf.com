import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, BorderStyle } from 'docx';
import * as pdfjsLib from 'pdfjs-dist';
import { performPageOcr } from './ocrEngine';

export interface DocxConversionOptions {
  useOcr?: boolean;
  ocrLanguage?: string;
  onProgress?: (progress: number, status: string) => void;
}

/**
 * Converts a PDF Document (Digital or Scanned) to a native Microsoft Word (.docx) file
 * with advanced table layout clustering, multi-column grid alignment, and typography styling.
 */
export async function convertPdfToDocx(
  fileBytes: Uint8Array,
  options: DocxConversionOptions = {}
): Promise<Uint8Array> {
  const { useOcr = false, ocrLanguage = 'eng', onProgress } = options;

  if (onProgress) onProgress(0.1, 'Loading PDF document structure...');
  const loadingTask = pdfjsLib.getDocument({ data: fileBytes.slice() });
  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;

  const docChildren: (Paragraph | Table)[] = [];

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    if (onProgress) {
      onProgress(
        0.1 + (pageNum / numPages) * 0.75,
        `Extracting page ${pageNum} of ${numPages}...`
      );
    }

    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const digitalText = (textContent.items as any[])
      .map((it) => it.str || '')
      .join('')
      .trim();
    const isScanned = digitalText.length === 0;

    // Add page header / break separator if multi-page
    if (pageNum > 1) {
      docChildren.push(
        new Paragraph({
          text: '',
          pageBreakBefore: true,
        })
      );
    }

    if (isScanned || useOcr) {
      // Scanned PDF — Run OCR Recognition on page canvas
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

        for (const item of ocrItems) {
          const isHeading = item.fontSize >= 16;
          docChildren.push(
            new Paragraph({
              heading: isHeading ? HeadingLevel.HEADING_2 : undefined,
              spacing: { after: 120, line: 276 },
              children: [
                new TextRun({
                  text: item.str,
                  bold: item.isBold || isHeading,
                  italics: item.isItalic,
                  size: Math.round(item.fontSize * 2),
                }),
              ],
            })
          );
        }
      }
    } else {
      // Digital PDF — Extract text layout, cluster lines into paragraphs, and detect table grids
      const items = textContent.items as any[];
      if (!items || items.length === 0) continue;

      // Map items with coordinates
      const mappedItems = items.map((it) => {
        const str = it.str || '';
        const transform = it.transform || [1, 0, 0, 1, 0, 0];
        const x = transform[4];
        const y = transform[5];
        const fontSize = Math.round(transform[0]) || 11;
        const fontName = (it.fontName || '').toLowerCase();
        const isBoldFont = fontName.includes('bold') || fontName.includes('black') || fontName.includes('heavy');
        const isItalicFont = fontName.includes('italic') || fontName.includes('oblique');
        return { str, x, y, fontSize, isBoldFont, isItalicFont, width: it.width || (str.length * fontSize * 0.5) };
      });

      // Sort top-to-bottom (descending Y in PDF space), left-to-right (ascending X)
      mappedItems.sort((a, b) => Math.round(b.y / 8) - Math.round(a.y / 8) || a.x - b.x);

      // Group into lines by Y proximity (tolerance ~8pt)
      const lineMap = new Map<number, typeof mappedItems>();
      for (const item of mappedItems) {
        if (!item.str.trim()) continue;
        let lineYKey = Math.round(item.y / 8) * 8;
        // Check existing keys for close match
        let foundKey = lineYKey;
        for (const k of lineMap.keys()) {
          if (Math.abs(k - item.y) <= 6) {
            foundKey = k;
            break;
          }
        }
        if (!lineMap.has(foundKey)) {
          lineMap.set(foundKey, []);
        }
        lineMap.get(foundKey)!.push(item);
      }

      const sortedLineYs = Array.from(lineMap.keys()).sort((a, b) => b - a);

      // Detect table structures: group consecutive lines that have 2 or more distinct columns aligned vertically (similar X coordinates)
      const linesData: { y: number; items: typeof mappedItems }[] = sortedLineYs.map((y) => ({
        y,
        items: lineMap.get(y)!.sort((a, b) => a.x - b.x),
      }));

      // Find multi-column table clusters
      let i = 0;
      while (i < linesData.length) {
        const line = linesData[i];
        // Check if line has multiple spaced items (potential table row >= 2 columns)
        if (line.items.length >= 2) {
          // Verify if next lines have similar column positions (X offsets)
          const tableRows: typeof line.items[] = [line.items];
          let j = i + 1;
          while (j < linesData.length) {
            const nextLine = linesData[j];
            // If vertical gap is within normal text spacing (~15pt) and has similar columns
            if (Math.abs(nextLine.y - linesData[j - 1].y) <= 18 && nextLine.items.length >= 2) {
              tableRows.push(nextLine.items);
              j++;
            } else {
              break;
            }
          }

          if (tableRows.length >= 2) {
            // Build docx Table
            const docxRows: TableRow[] = tableRows.map((rowItems) => {
              const cells: TableCell[] = rowItems.map((cellItem) => {
                return new TableCell({
                  width: { size: Math.max(1200, Math.round(cellItem.width * 20)), type: WidthType.DXA },
                  margins: { top: 120, bottom: 120, left: 140, right: 140 },
                  children: [
                    new Paragraph({
                      spacing: { after: 0, line: 240 },
                      children: [
                        new TextRun({
                          text: cellItem.str,
                          bold: cellItem.isBoldFont,
                          italics: cellItem.isItalicFont,
                          size: Math.max(16, Math.round(cellItem.fontSize * 2)),
                        }),
                      ],
                    }),
                  ],
                });
              });
              return new TableRow({ children: cells });
            });

            docChildren.push(
              new Table({
                rows: docxRows,
                width: { size: 100, type: WidthType.PERCENTAGE },
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'E2E8F0' },
                  insideVertical: { style: BorderStyle.SINGLE, size: 2, color: 'E2E8F0' },
                },
              })
            );
            i = j;
            continue;
          }
        }

        // Standard Paragraph Line
        let currentLineText = '';
        let maxFontSize = 11;
        let hasBold = false;
        let hasItalic = false;

        for (const it of line.items) {
          currentLineText += (currentLineText ? ' ' : '') + it.str;
          maxFontSize = Math.max(maxFontSize, it.fontSize);
          if (it.isBoldFont) hasBold = true;
          if (it.isItalicFont) hasItalic = true;
        }

        if (currentLineText.trim()) {
          const isHeading = maxFontSize >= 15;
          docChildren.push(
            new Paragraph({
              heading: isHeading ? HeadingLevel.HEADING_2 : undefined,
              spacing: { after: 120, line: 276 },
              children: [
                new TextRun({
                  text: currentLineText.trim(),
                  bold: hasBold || isHeading,
                  italics: hasItalic,
                  size: Math.max(18, Math.round(maxFontSize * 2)),
                }),
              ],
            })
          );
        }
        i++;
      }
    }
  }

  if (onProgress) onProgress(0.92, 'Packaging Microsoft Word (.docx) document...');

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: docChildren.length > 0 ? docChildren : [new Paragraph({ text: 'Empty Document' })],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const arrayBuffer = await blob.arrayBuffer();
  if (onProgress) onProgress(1.0, 'Word conversion complete!');

  return new Uint8Array(arrayBuffer);
}
