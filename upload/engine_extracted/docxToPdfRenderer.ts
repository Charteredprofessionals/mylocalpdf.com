import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import { sanitizeForWinAnsi } from './docToPdfConverter';

export interface DocxTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSize: number; // points
  color: { r: number; g: number; b: number };
  highlight?: string;
}

export interface DocxParagraph {
  type: 'paragraph';
  alignment: 'left' | 'center' | 'right' | 'justify';
  spacingBefore: number; // pt
  spacingAfter: number; // pt
  lineHeight: number; // pt
  indentLeft: number; // pt
  isHeading?: number; // 1, 2, 3
  isBullet?: boolean;
  bulletChar?: string;
  runs: DocxTextRun[];
}

export interface DocxTableCell {
  width: number; // pt
  bgColor?: { r: number; g: number; b: number };
  borderColor?: { r: number; g: number; b: number };
  borderWidth?: number;
  paragraphs: DocxParagraph[];
}

export interface DocxTableRow {
  cells: DocxTableCell[];
}

export interface DocxTable {
  type: 'table';
  alignment: 'left' | 'center' | 'right';
  colWidths: number[];
  rows: DocxTableRow[];
}

export interface DocxImage {
  type: 'image';
  data: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  width: number; // pt
  height: number; // pt
  alignment: 'left' | 'center' | 'right';
}

export type DocxBlock = DocxParagraph | DocxTable | DocxImage;

export interface DocxDocumentModel {
  title: string;
  pageWidth: number; // default 595.28 (A4)
  pageHeight: number; // default 841.89 (A4)
  marginTop: number; // pt
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  blocks: DocxBlock[];
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  if (!hex || hex === 'auto' || hex === 'none') {
    return { r: 0.15, g: 0.15, b: 0.15 };
  }
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    return { r: isNaN(r) ? 0.15 : r, g: isNaN(g) ? 0.15 : g, b: isNaN(b) ? 0.15 : b };
  }
  return { r: 0.15, g: 0.15, b: 0.15 };
}

/**
 * Parses Microsoft Word (.docx) package into a high-fidelity visual Document Model.
 */
export async function parseDocxDocument(
  arrayBuffer: ArrayBuffer,
  fileName: string
): Promise<DocxDocumentModel> {
  const zip = await JSZip.loadAsync(arrayBuffer);

  const documentXmlFile = zip.file('word/document.xml');
  if (!documentXmlFile) {
    throw new Error('Invalid DOCX format: word/document.xml missing');
  }

  // Load relationship map for embedded media (images)
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const mediaMap: Record<string, string> = {};
  if (relsFile) {
    try {
      const relsText = await relsFile.async('text');
      const parser = new DOMParser();
      const relsDoc = parser.parseFromString(relsText, 'application/xml');
      const rels = relsDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < rels.length; i++) {
        const id = rels[i].getAttribute('Id') || '';
        const target = rels[i].getAttribute('Target') || '';
        if (id && target) {
          mediaMap[id] = target.startsWith('media/') ? `word/${target}` : target.startsWith('word/') ? target : `word/${target}`;
        }
      }
    } catch (e) {
      console.warn('Could not parse document rels:', e);
    }
  }

  const xmlContent = await documentXmlFile.async('text');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlContent, 'application/xml');

  // Default Page Settings: A4 (595.28 x 841.89 pt) with standard 1 inch margins (72 pt)
  let pageWidth = 595.28;
  let pageHeight = 841.89;
  let marginTop = 54;
  let marginBottom = 54;
  let marginLeft = 54;
  let marginRight = 54;

  const sectPr = xmlDoc.getElementsByTagName('w:sectPr')[0];
  if (sectPr) {
    const pgSz = sectPr.getElementsByTagName('w:pgSz')[0];
    if (pgSz) {
      const wTwips = parseInt(pgSz.getAttribute('w:w') || '11906');
      const hTwips = parseInt(pgSz.getAttribute('w:h') || '16838');
      if (wTwips) pageWidth = wTwips / 20;
      if (hTwips) pageHeight = hTwips / 20;
    }

    const pgMar = sectPr.getElementsByTagName('w:pgMar')[0];
    if (pgMar) {
      const topTwips = parseInt(pgMar.getAttribute('w:top') || '1440');
      const bottomTwips = parseInt(pgMar.getAttribute('w:bottom') || '1440');
      const leftTwips = parseInt(pgMar.getAttribute('w:left') || '1440');
      const rightTwips = parseInt(pgMar.getAttribute('w:right') || '1440');
      if (topTwips) marginTop = Math.min(100, Math.max(30, topTwips / 20));
      if (bottomTwips) marginBottom = Math.min(100, Math.max(30, bottomTwips / 20));
      if (leftTwips) marginLeft = Math.min(100, Math.max(30, leftTwips / 20));
      if (rightTwips) marginRight = Math.min(100, Math.max(30, rightTwips / 20));
    }
  }

  const body = xmlDoc.getElementsByTagName('w:body')[0];
  if (!body) throw new Error('DOCX document body is missing');

  const blocks: DocxBlock[] = [];
  const contentWidth = pageWidth - marginLeft - marginRight;

  // Helper to parse paragraph element into DocxParagraph
  const parseParagraph = (pEl: Element): DocxParagraph | DocxImage | null => {
    // Check if paragraph contains an embedded drawing / image
    const drawing = pEl.getElementsByTagName('w:drawing')[0];
    if (drawing) {
      const blip = drawing.getElementsByTagName('a:blip')[0];
      const embedId = blip?.getAttribute('r:embed');
      const extent = drawing.getElementsByTagName('wp:extent')[0];

      if (embedId && mediaMap[embedId]) {
        const mediaPath = mediaMap[embedId];
        const imgFile = zip.file(mediaPath);

        if (imgFile) {
          // Calculate dimensions from EMUs (1 pt = 12,700 EMUs)
          let imgW = 240;
          let imgH = 160;
          if (extent) {
            const cx = parseInt(extent.getAttribute('cx') || '0');
            const cy = parseInt(extent.getAttribute('cy') || '0');
            if (cx > 0 && cy > 0) {
              imgW = cx / 12700;
              imgH = cy / 12700;
              // Clamp to page content width
              if (imgW > contentWidth) {
                const ratio = contentWidth / imgW;
                imgW = contentWidth;
                imgH = imgH * ratio;
              }
            }
          }

          const isPng = mediaPath.toLowerCase().endsWith('.png');
          return {
            type: 'image',
            data: new Uint8Array(), // populated async below
            mimeType: isPng ? 'image/png' : 'image/jpeg',
            width: Math.round(imgW),
            height: Math.round(imgH),
            alignment: 'center',
          };
        }
      }
    }

    const pPr = pEl.getElementsByTagName('w:pPr')[0];
    let alignment: 'left' | 'center' | 'right' | 'justify' = 'left';
    let spacingBefore = 0;
    let spacingAfter = 4;
    let lineHeight = 15;
    let indentLeft = 0;
    let isHeading: number | undefined;
    let isBullet = false;

    if (pPr) {
      const jc = pPr.getElementsByTagName('w:jc')[0]?.getAttribute('w:val');
      if (jc === 'center') alignment = 'center';
      else if (jc === 'right') alignment = 'right';
      else if (jc === 'both') alignment = 'justify';

      const pStyle = pPr.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') || '';
      if (/heading\s*1|title/i.test(pStyle)) isHeading = 1;
      else if (/heading\s*2|subtitle/i.test(pStyle)) isHeading = 2;
      else if (/heading\s*3/i.test(pStyle)) isHeading = 3;

      if (pPr.getElementsByTagName('w:numPr').length > 0) {
        isBullet = true;
      }

      const spacing = pPr.getElementsByTagName('w:spacing')[0];
      if (spacing) {
        const before = parseInt(spacing.getAttribute('w:before') || '0');
        const after = parseInt(spacing.getAttribute('w:after') || '0');
        if (before) spacingBefore = before / 20;
        if (after) spacingAfter = after / 20;
      }

      const ind = pPr.getElementsByTagName('w:ind')[0];
      if (ind) {
        const left = parseInt(ind.getAttribute('w:left') || '0');
        if (left) indentLeft = left / 20;
      }
    }

    if (isHeading === 1) {
      spacingBefore = Math.max(spacingBefore, 12);
      spacingAfter = Math.max(spacingAfter, 6);
      lineHeight = 22;
    } else if (isHeading === 2) {
      spacingBefore = Math.max(spacingBefore, 8);
      spacingAfter = Math.max(spacingAfter, 4);
      lineHeight = 18;
    }

    // Parse Text Runs
    const runs: DocxTextRun[] = [];
    const rNodes = pEl.getElementsByTagName('w:r');

    for (let r = 0; r < rNodes.length; r++) {
      const rEl = rNodes[r];
      const tEl = rEl.getElementsByTagName('w:t')[0];
      if (!tEl) continue;

      const rawText = tEl.textContent || '';
      const text = sanitizeForWinAnsi(rawText);
      if (!text) continue;

      const rPr = rEl.getElementsByTagName('w:rPr')[0];
      let bold = isHeading === 1 || isHeading === 2;
      let italic = false;
      let underline = false;
      let strike = false;
      let fontSize = isHeading === 1 ? 16 : isHeading === 2 ? 13 : isHeading === 3 ? 12 : 11;
      let color = { r: 0.15, g: 0.15, b: 0.15 };

      if (rPr) {
        if (rPr.getElementsByTagName('w:b').length > 0) bold = true;
        if (rPr.getElementsByTagName('w:i').length > 0) italic = true;
        if (rPr.getElementsByTagName('w:u').length > 0) underline = true;
        if (rPr.getElementsByTagName('w:strike').length > 0) strike = true;

        const sz = rPr.getElementsByTagName('w:sz')[0]?.getAttribute('w:val');
        if (sz) {
          const pt = parseInt(sz) / 2;
          if (pt >= 7 && pt <= 48) fontSize = pt;
        }

        const colorVal = rPr.getElementsByTagName('w:color')[0]?.getAttribute('w:val');
        if (colorVal) {
          color = hexToRgb(colorVal);
        }
      }

      runs.push({
        text,
        bold,
        italic,
        underline,
        strike,
        fontSize,
        color,
      });
    }

    if (runs.length === 0) {
      return {
        type: 'paragraph',
        alignment,
        spacingBefore: 0,
        spacingAfter: 6,
        lineHeight: 12,
        indentLeft,
        runs: [{ text: '', fontSize: 11, color: { r: 0.15, g: 0.15, b: 0.15 } }],
      };
    }

    return {
      type: 'paragraph',
      alignment,
      spacingBefore,
      spacingAfter,
      lineHeight,
      indentLeft,
      isHeading,
      isBullet,
      runs,
    };
  };

  // Iterate top-level children in body (<w:p> and <w:tbl>)
  const bodyChildren = Array.from(body.childNodes).filter(
    (n) => n.nodeType === Node.ELEMENT_NODE
  ) as Element[];

  for (const node of bodyChildren) {
    const tagName = node.tagName.toLowerCase();

    if (tagName === 'w:p') {
      const parsed = parseParagraph(node);
      if (parsed) {
        if (parsed.type === 'image') {
          // Load image binary data from zip
          const drawing = node.getElementsByTagName('w:drawing')[0];
          const blip = drawing?.getElementsByTagName('a:blip')[0];
          const embedId = blip?.getAttribute('r:embed');
          if (embedId && mediaMap[embedId]) {
            const imgFile = zip.file(mediaMap[embedId]);
            if (imgFile) {
              const u8 = await imgFile.async('uint8array');
              parsed.data = u8;
            }
          }
        }
        blocks.push(parsed);
      }
    } else if (tagName === 'w:tbl') {
      // Parse Table Structure
      const tblGrid = node.getElementsByTagName('w:tblGrid')[0];
      const gridCols = tblGrid ? Array.from(tblGrid.getElementsByTagName('w:gridCol')) : [];
      let colWidths: number[] = [];

      if (gridCols.length > 0) {
        colWidths = gridCols.map((c) => {
          const w = parseInt(c.getAttribute('w:w') || '1440');
          return Math.max(20, w / 20);
        });

        // Normalize table width to fit page content width
        const totalW = colWidths.reduce((a, b) => a + b, 0);
        if (totalW > contentWidth && totalW > 0) {
          const scaleRatio = contentWidth / totalW;
          colWidths = colWidths.map((w) => w * scaleRatio);
        }
      }

      const trNodes = Array.from(node.getElementsByTagName('w:tr'));
      const rows: DocxTableRow[] = [];

      for (const tr of trNodes) {
        const tcNodes = Array.from(tr.getElementsByTagName('w:tc'));
        const cells: DocxTableCell[] = [];

        for (let cIdx = 0; cIdx < tcNodes.length; cIdx++) {
          const tc = tcNodes[cIdx];
          const tcPr = tc.getElementsByTagName('w:tcPr')[0];

          let bgColor: { r: number; g: number; b: number } | undefined;
          if (tcPr) {
            const shd = tcPr.getElementsByTagName('w:shd')[0];
            const fill = shd?.getAttribute('w:fill');
            if (fill && fill !== 'auto' && fill !== 'none' && fill !== 'FFFFFF') {
              bgColor = hexToRgb(fill);
            }
          }

          let cellWidth = colWidths[cIdx] || (contentWidth / Math.max(1, tcNodes.length));
          const pNodes = Array.from(tc.getElementsByTagName('w:p'));
          const cellParagraphs: DocxParagraph[] = [];

          for (const p of pNodes) {
            const parsedP = parseParagraph(p);
            if (parsedP && parsedP.type === 'paragraph') {
              cellParagraphs.push(parsedP);
            }
          }

          cells.push({
            width: cellWidth,
            bgColor,
            borderColor: { r: 0.75, g: 0.75, b: 0.75 },
            borderWidth: 0.75,
            paragraphs: cellParagraphs.length > 0 ? cellParagraphs : [
              {
                type: 'paragraph',
                alignment: 'left',
                spacingBefore: 0,
                spacingAfter: 0,
                lineHeight: 12,
                indentLeft: 0,
                runs: [{ text: '', fontSize: 10, color: { r: 0.15, g: 0.15, b: 0.15 } }],
              }
            ],
          });
        }

        if (cells.length > 0) {
          rows.push({ cells });
        }
      }

      if (rows.length > 0) {
        if (colWidths.length === 0) {
          const maxCols = Math.max(...rows.map((r) => r.cells.length));
          colWidths = Array(maxCols).fill(contentWidth / Math.max(1, maxCols));
        }

        blocks.push({
          type: 'table',
          alignment: 'left',
          colWidths,
          rows,
        });
      }
    }
  }

  return {
    title: fileName.replace(/\.[^/.]+$/, ''),
    pageWidth,
    pageHeight,
    marginTop,
    marginBottom,
    marginLeft,
    marginRight,
    blocks,
  };
}

/**
 * Renders the parsed DocxDocumentModel into a pixel-perfect, multi-page PDF Document with full visual fidelity.
 */
export async function renderDocxModelToPdf(
  model: DocxDocumentModel,
  onProgress?: (progress: number) => void
): Promise<Uint8Array> {
  const outputDoc = await PDFDocument.create();

  // Load standard fonts
  const fontRegular = await outputDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await outputDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await outputDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontBoldItalic = await outputDoc.embedFont(StandardFonts.HelveticaBoldOblique);

  const getFont = (bold?: boolean, italic?: boolean) => {
    if (bold && italic) return fontBoldItalic;
    if (bold) return fontBold;
    if (italic) return fontItalic;
    return fontRegular;
  };

  const { pageWidth, pageHeight, marginTop, marginBottom, marginLeft, marginRight, blocks } = model;
  const contentWidth = pageWidth - marginLeft - marginRight;

  let currentPage = outputDoc.addPage([pageWidth, pageHeight]);
  let currentY = pageHeight - marginTop;

  const checkPageBreak = (neededHeight: number) => {
    if (currentY - neededHeight < marginBottom) {
      currentPage = outputDoc.addPage([pageWidth, pageHeight]);
      currentY = pageHeight - marginTop;
      return true;
    }
    return false;
  };

  const totalBlocks = blocks.length;

  for (let bIdx = 0; bIdx < totalBlocks; bIdx++) {
    const block = blocks[bIdx];

    if (onProgress && bIdx % 5 === 0) {
      onProgress(Math.round((bIdx / totalBlocks) * 85));
      await new Promise((r) => setTimeout(r, 0));
    }

    if (block.type === 'paragraph') {
      currentY -= block.spacingBefore;
      checkPageBreak(block.lineHeight + block.spacingAfter);

      // Break paragraph runs into lines based on contentWidth
      const wordsWithStyles: { text: string; run: DocxTextRun }[] = [];
      for (const run of block.runs) {
        const parts = run.text.split(' ');
        for (let p = 0; p < parts.length; p++) {
          const w = parts[p];
          if (w) wordsWithStyles.push({ text: w, run });
        }
      }

      if (wordsWithStyles.length === 0) {
        currentY -= block.lineHeight + block.spacingAfter;
        continue;
      }

      let currentLineWords: { text: string; run: DocxTextRun }[] = [];
      let currentLineWidth = 0;
      const bulletOffset = block.isBullet ? 14 : 0;
      const availableW = contentWidth - block.indentLeft - bulletOffset;

      const drawLine = (lineWords: { text: string; run: DocxTextRun }[], isFirstLine: boolean) => {
        checkPageBreak(block.lineHeight);

        let startX = marginLeft + block.indentLeft + (isFirstLine ? bulletOffset : 0);

        // Alignment adjustment
        if (block.alignment === 'center') {
          const lineW = lineWords.reduce((acc, item) => {
            const f = getFont(item.run.bold, item.run.italic);
            return acc + f.widthOfTextAtSize(item.text + ' ', item.run.fontSize);
          }, 0);
          startX = marginLeft + (contentWidth - lineW) / 2;
        } else if (block.alignment === 'right') {
          const lineW = lineWords.reduce((acc, item) => {
            const f = getFont(item.run.bold, item.run.italic);
            return acc + f.widthOfTextAtSize(item.text + ' ', item.run.fontSize);
          }, 0);
          startX = pageWidth - marginRight - lineW;
        }

        // Draw bullet point if first line
        if (block.isBullet && isFirstLine) {
          currentPage.drawText('-', {
            x: marginLeft + block.indentLeft + 4,
            y: currentY,
            size: lineWords[0]?.run.fontSize || 11,
            font: fontBold,
            color: rgb(0.2, 0.4, 0.8),
          });
        }

        let currX = startX;
        for (let w = 0; w < lineWords.length; w++) {
          const item = lineWords[w];
          const f = getFont(item.run.bold, item.run.italic);
          const wordText = w === lineWords.length - 1 ? item.text : `${item.text} `;
          const wordW = f.widthOfTextAtSize(wordText, item.run.fontSize);

          currentPage.drawText(wordText, {
            x: currX,
            y: currentY,
            size: item.run.fontSize,
            font: f,
            color: rgb(item.run.color.r, item.run.color.g, item.run.color.b),
          });

          // Draw underline
          if (item.run.underline) {
            currentPage.drawLine({
              start: { x: currX, y: currentY - 2 },
              end: { x: currX + wordW - (w < lineWords.length - 1 ? 3 : 0), y: currentY - 2 },
              thickness: 0.75,
              color: rgb(item.run.color.r, item.run.color.g, item.run.color.b),
            });
          }

          currX += wordW;
        }

        currentY -= block.lineHeight;
      };

      let isFirst = true;
      for (let i = 0; i < wordsWithStyles.length; i++) {
        const item = wordsWithStyles[i];
        const f = getFont(item.run.bold, item.run.italic);
        const wordW = f.widthOfTextAtSize(item.text + ' ', item.run.fontSize);

        if (currentLineWidth + wordW > availableW && currentLineWords.length > 0) {
          drawLine(currentLineWords, isFirst);
          isFirst = false;
          currentLineWords = [item];
          currentLineWidth = wordW;
        } else {
          currentLineWords.push(item);
          currentLineWidth += wordW;
        }
      }

      if (currentLineWords.length > 0) {
        drawLine(currentLineWords, isFirst);
      }

      currentY -= block.spacingAfter;
    } else if (block.type === 'table') {
      currentY -= 8;
      checkPageBreak(40);

      for (const row of block.rows) {
        // Calculate required row height
        let maxCellHeight = 24;
        for (const cell of row.cells) {
          let cellLines = 0;
          for (const p of cell.paragraphs) {
            const words = p.runs.map((r) => r.text).join(' ').split(' ').filter(Boolean);
            cellLines += Math.max(1, Math.ceil((words.length * 40) / (cell.width || 100)));
          }
          const h = Math.max(22, cellLines * 14 + 10);
          if (h > maxCellHeight) maxCellHeight = h;
        }

        checkPageBreak(maxCellHeight);

        let cellX = marginLeft;
        for (let c = 0; c < row.cells.length; c++) {
          const cell = row.cells[c];
          const cellW = cell.width;

          // Draw Background Shading if any
          if (cell.bgColor) {
            currentPage.drawRectangle({
              x: cellX,
              y: currentY - maxCellHeight,
              width: cellW,
              height: maxCellHeight,
              color: rgb(cell.bgColor.r, cell.bgColor.g, cell.bgColor.b),
            });
          }

          // Draw Cell Border
          currentPage.drawRectangle({
            x: cellX,
            y: currentY - maxCellHeight,
            width: cellW,
            height: maxCellHeight,
            borderColor: rgb(0.75, 0.75, 0.75),
            borderWidth: 0.75,
          });

          // Draw Inner Paragraphs
          let pY = currentY - 14;
          for (const p of cell.paragraphs) {
            let pText = p.runs.map((r) => r.text).join(' ');
            if (pText) {
              const run = p.runs[0] || { fontSize: 10, bold: false, italic: false, color: { r: 0.15, g: 0.15, b: 0.15 } };
              const f = getFont(run.bold, run.italic);
              
              // Simple text truncate/wrap
              const maxChars = Math.floor(cellW / 6);
              if (pText.length > maxChars) {
                pText = pText.substring(0, maxChars - 3) + '...';
              }

              currentPage.drawText(pText, {
                x: cellX + 6,
                y: pY,
                size: Math.min(10, run.fontSize),
                font: f,
                color: rgb(run.color.r, run.color.g, run.color.b),
              });
              pY -= 12;
            }
          }

          cellX += cellW;
        }

        currentY -= maxCellHeight;
      }

      currentY -= 10;
    } else if (block.type === 'image') {
      if (block.data && block.data.length > 0) {
        checkPageBreak(block.height + 16);
        currentY -= 8;

        try {
          const img = block.mimeType === 'image/png'
            ? await outputDoc.embedPng(block.data)
            : await outputDoc.embedJpg(block.data);

          let imgX = marginLeft;
          if (block.alignment === 'center') {
            imgX = marginLeft + (contentWidth - block.width) / 2;
          } else if (block.alignment === 'right') {
            imgX = pageWidth - marginRight - block.width;
          }

          currentPage.drawImage(img, {
            x: imgX,
            y: currentY - block.height,
            width: block.width,
            height: block.height,
          });

          currentY -= block.height + 12;
        } catch (imgErr) {
          console.warn('Could not embed DOCX image into PDF:', imgErr);
        }
      }
    }
  }

  // Draw footer page numbers
  const totalPages = outputDoc.getPageCount();
  for (let i = 0; i < totalPages; i++) {
    const page = outputDoc.getPage(i);
    const footerText = `Page ${i + 1} of ${totalPages}`;
    const textW = fontRegular.widthOfTextAtSize(footerText, 9);
    page.drawText(footerText, {
      x: (pageWidth - textW) / 2,
      y: marginBottom / 2,
      size: 9,
      font: fontRegular,
      color: rgb(0.5, 0.5, 0.5),
    });
  }

  if (onProgress) onProgress(100);
  return await outputDoc.save({ useObjectStreams: true });
}

/**
 * Converts DocxDocumentModel into styled HTML for high-fidelity in-browser document preview.
 */
export function docxModelToHtmlPreview(model: DocxDocumentModel): string {
  const parts: string[] = [];

  for (const block of model.blocks) {
    if (block.type === 'paragraph') {
      const alignStyle = `text-align: ${block.alignment};`;
      const isH1 = block.isHeading === 1;
      const isH2 = block.isHeading === 2;
      const isH3 = block.isHeading === 3;

      let innerHtml = '';
      if (block.isBullet) {
        innerHtml += '<span style="color: #3b82f6; margin-right: 6px; font-weight: bold;">•</span>';
      }

      for (const run of block.runs) {
        let spanStyle = `font-size: ${run.fontSize}pt; color: rgb(${Math.round(run.color.r * 255)}, ${Math.round(run.color.g * 255)}, ${Math.round(run.color.b * 255)});`;
        if (run.bold) spanStyle += ' font-weight: bold;';
        if (run.italic) spanStyle += ' font-style: italic;';
        if (run.underline) spanStyle += ' text-decoration: underline;';
        if (run.strike) spanStyle += ' text-decoration: line-through;';

        innerHtml += `<span style="${spanStyle}">${escapeHtml(run.text)}</span> `;
      }

      if (isH1) {
        parts.push(`<h1 style="${alignStyle} font-size: 20pt; font-weight: 800; margin: 16px 0 8px 0; color: #0f172a;">${innerHtml}</h1>`);
      } else if (isH2) {
        parts.push(`<h2 style="${alignStyle} font-size: 16pt; font-weight: 700; margin: 14px 0 6px 0; color: #1e293b;">${innerHtml}</h2>`);
      } else if (isH3) {
        parts.push(`<h3 style="${alignStyle} font-size: 13pt; font-weight: 600; margin: 10px 0 4px 0; color: #334155;">${innerHtml}</h3>`);
      } else {
        parts.push(`<p style="${alignStyle} margin: 4px 0; line-height: 1.5;">${innerHtml || '&nbsp;'}</p>`);
      }
    } else if (block.type === 'table') {
      let tblHtml = '<table style="width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 10pt;">';
      for (const row of block.rows) {
        tblHtml += '<tr>';
        for (const cell of row.cells) {
          const bgStyle = cell.bgColor ? `background-color: rgb(${Math.round(cell.bgColor.r * 255)}, ${Math.round(cell.bgColor.g * 255)}, ${Math.round(cell.bgColor.b * 255)});` : '';
          tblHtml += `<td style="border: 1px solid #cbd5e1; padding: 8px 10px; ${bgStyle}">`;
          for (const p of cell.paragraphs) {
            const cellText = p.runs.map((r) => r.text).join(' ');
            const isBold = p.runs.some((r) => r.bold);
            tblHtml += `<div style="${isBold ? 'font-weight: bold;' : ''}">${escapeHtml(cellText)}</div>`;
          }
          tblHtml += '</td>';
        }
        tblHtml += '</tr>';
      }
      tblHtml += '</table>';
      parts.push(tblHtml);
    }
  }

  return parts.join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
