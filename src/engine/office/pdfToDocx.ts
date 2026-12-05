// PDF → Microsoft Word (.docx) converter — ported from the reference engine
// (upload/engine_extracted/docxConverter.ts) and wired to the in-house OCR
// pipeline (engine/ocrRecognize.ts) so scanned pages convert too.
//
// Digital pages keep their real text layer, clustered into lines/paragraphs
// with heading + bold/italic detection and table-grid reconstruction.

import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, BorderStyle } from 'docx';
import type { PdfDocumentProxy } from '../pdfRenderer';
import type { Rotation } from '@/state/types';
import { performPageOcr, terminateOcrWorker } from '@/engine/ocrRecognize';
import { renderPageToCanvasEl } from './render';
import { sanitizeForWinAnsi } from './winAnsi';

export interface OfficeConvertOptions {
  /** Force OCR even on pages that already have a text layer. */
  useOcr?: boolean;
  ocrLanguage?: string;
  onProgress?: (progress: number, status: string) => void;
}

export interface MappedItem {
  str: string;
  x: number;
  y: number;
  fontSize: number;
  isBoldFont: boolean;
  isItalicFont: boolean;
  width: number;
}

/** Per page: extracted word list, or null for a blank page (page break only). */
export type DocxPageWords = Array<MappedItem[] | null>;

function hasTextLayer(items: unknown[]): boolean {
  return items
    .map((it) => (it as { str?: string }).str || '')
    .join('')
    .trim().length > 0;
}

/**
 * Assemble the Word document from per-page extracted words — Task 65
 * (v3.17.0) worker split: clustering, line/table reconstruction and the
 * OOXML zip packaging (docx Packer) are pure JS and run OFF the main thread
 * via exportOps.buildDocxPackage ('docxpack' op); this module holds the
 * identical core (ADR-0010: ONE algorithm source — the worker adapts the
 * environment, never the algorithm). Input is plain data (MappedItem[]),
 * produced by the extraction half which must stay on the main thread
 * (pdf.js text layer + canvas OCR).
 *
 * Moved verbatim from the former fused convertPdfToDocx loop: page n>0 opens
 * with a page-break paragraph; a null/empty page contributes nothing else;
 * an all-empty document degrades to a single 'Empty document' paragraph.
 */
export async function buildDocxPackage(pagesWords: DocxPageWords): Promise<Uint8Array> {
  const docChildren: Array<Paragraph | Table> = [];
  for (let n = 0; n < pagesWords.length; n++) {
    if (n > 0) {
      docChildren.push(new Paragraph({ text: '', pageBreakBefore: true }));
    }
    const pageWords = pagesWords[n];

    if (pageWords && pageWords.length) {
      // Cluster into lines by Y proximity, then detect table grids.
      const mapped = pageWords.slice().sort((a, b) => Math.round(b.y / 8) - Math.round(a.y / 8) || a.x - b.x);
      const lineMap = new Map<number, MappedItem[]>();
      for (const item of mapped) {
        if (!item.str.trim()) continue;
        let foundKey = Math.round(item.y / 8) * 8;
        for (const k of lineMap.keys()) {
          if (Math.abs(k - item.y) <= 6) {
            foundKey = k;
            break;
          }
        }
        if (!lineMap.has(foundKey)) lineMap.set(foundKey, []);
        lineMap.get(foundKey)!.push(item);
      }

      const linesData = Array.from(lineMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([y, items]) => ({ y, items: items.sort((a, b) => a.x - b.x) }));

      let i = 0;
      while (i < linesData.length) {
        const line = linesData[i];
        if (line.items.length >= 2) {
          const tableRows: MappedItem[][] = [line.items];
          let j = i + 1;
          while (j < linesData.length) {
            const nextLine = linesData[j];
            if (Math.abs(nextLine.y - linesData[j - 1].y) <= 18 && nextLine.items.length >= 2) {
              tableRows.push(nextLine.items);
              j++;
            } else break;
          }

          if (tableRows.length >= 2) {
            const docxRows: TableRow[] = tableRows.map((rowItems) => {
              const cells: TableCell[] = rowItems.map((cellItem) => new TableCell({
                width: { size: Math.max(1200, Math.round(sanitizeForWinAnsi(cellItem.str).length * cellItem.fontSize * 10)), type: WidthType.DXA },
                margins: { top: 120, bottom: 120, left: 140, right: 140 },
                children: [
                  new Paragraph({
                    spacing: { after: 0, line: 240 },
                    children: [
                      new TextRun({
                        text: sanitizeForWinAnsi(cellItem.str),
                        bold: cellItem.isBoldFont,
                        italics: cellItem.isItalicFont,
                        size: Math.max(16, Math.round(cellItem.fontSize * 2)),
                      }),
                    ],
                  }),
                ],
              }));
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
              }),
            );
            i = j;
            continue;
          }
        }

        // Standard paragraph line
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
          const clean = sanitizeForWinAnsi(currentLineText.trim());
          const isHeading = maxFontSize >= 15;
          docChildren.push(
            new Paragraph({
              heading: isHeading ? HeadingLevel.HEADING_2 : undefined,
              spacing: { after: 120, line: 276 },
              children: [
                new TextRun({
                  text: clean,
                  bold: hasBold || isHeading,
                  italics: hasItalic,
                  size: Math.max(18, Math.round(maxFontSize * 2)),
                }),
              ],
            }),
          );
        }
        i++;
      }
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: docChildren.length > 0 ? docChildren : [new Paragraph({ text: 'Empty document' })],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const arrayBuffer = await blob.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

export async function convertPdfToDocx(
  pdfDoc: PdfDocumentProxy,
  pageInfos: Array<{ originalIndex: number; rotation: Rotation; isBlank?: boolean }>,
  options: OfficeConvertOptions = {},
): Promise<Uint8Array> {
  const { useOcr = false, ocrLanguage = 'eng', onProgress } = options;
  const numPages = pageInfos.length;
  // Task 65 worker split: the extraction half stays main-thread (pdf.js text
  // layer + canvas OCR) and collects PLAIN word data per page; clustering +
  // OOXML packaging runs off-thread (exportOps.buildDocxPackage, 'docxpack'
  // op) with this module's core as the identical synchronous fallback.
  const pagesWords: DocxPageWords = [];

  for (let n = 0; n < numPages; n++) {
    const info = pageInfos[n];
    onProgress?.(0.05 + (n / numPages) * 0.8, `Extracting page ${n + 1} of ${numPages}…`);

    let pageWords: MappedItem[] | null = null;

    if (!info.isBlank) {
      const page = await pdfDoc.getPage(info.originalIndex + 1);
      const textContent = await page.getTextContent();
      const items = textContent.items as Array<{ str?: string; transform?: number[]; width?: number; fontName?: string }>;

      if (hasTextLayer(items) && !useOcr) {
        pageWords = items
          .filter((it) => (it.str ?? '').trim())
          .map((it) => {
            const transform = it.transform ?? [1, 0, 0, 1, 0, 0];
            const fontSize = Math.round(Math.hypot(transform[0], transform[1])) || 11;
            const fontName = (it.fontName ?? '').toLowerCase();
            return {
              str: it.str ?? '',
              x: transform[4],
              y: transform[5],
              fontSize,
              isBoldFont: /bold|black|heavy/.test(fontName),
              isItalicFont: /italic|oblique/.test(fontName),
              width: it.width ?? (it.str ?? '').length * fontSize * 0.5,
            };
          });
      } else {
        // Scanned page (or OCR forced) — recognize the rendered raster.
        const { canvas, scale } = await renderPageToCanvasEl(pdfDoc, info.originalIndex, info.rotation, 1600);
        const { words } = await performPageOcr(
          canvas,
          info.originalIndex,
          scale,
          (p, status) => onProgress?.(
            0.05 + ((n + p) / numPages) * 0.8,
            `[Page ${n + 1}] ${status}`,
          ),
          ocrLanguage,
        );
        pageWords = words.map((w) => ({
          str: w.str,
          x: w.x,
          // group top-down: OCR y is top-down; feed negative so the shared
          // sorter (descending y) orders correctly
          y: -w.y,
          fontSize: w.fontSize,
          isBoldFont: w.isBold,
          isItalicFont: w.isItalic,
          width: w.width,
        }));
      }
    }

    pagesWords.push(pageWords);
  }

  onProgress?.(0.92, 'Packaging Microsoft Word (.docx) document…');
  const { buildDocxPackage: packageDocx } = await import('../exportOps');
  const bytes = await packageDocx(pagesWords);
  onProgress?.(1, 'Word conversion complete');
  await terminateOcrWorker(ocrLanguage);
  return bytes;
}
