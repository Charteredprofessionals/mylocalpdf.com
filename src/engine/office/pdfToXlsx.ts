// PDF → Excel (.xlsx) export — OOXML SpreadsheetML packaged with JSZip
// (already a repo dependency via the images export; ADR-0001 holds: no new
// third-party package). Task 91.
//
// Per page: positioned text items (pdf.js text layer, display-space clustering
// exactly like pdfToDocx — viewport transform applied, y negated) with an
// automatic OCR fallback for scanned pages (performPageOcr, same engine as the
// Word/EPUB converters). Items cluster into ROWS (baseline tolerance) and then
// into CELL COLUMNS (gap > 1em split — prose never gaps that wide, the same
// threshold Task 90's table-cell Edit Text uses), numeric-looking cells are
// typed as numbers, and the first row of every sheet is written bold (header).
// One worksheet per page, named "Page N".

import JSZip from 'jszip';
import type { PdfDocumentProxy } from '../pdfRenderer';
import type { Rotation } from '@/state/types';
import { performPageOcr, terminateOcrWorker } from '@/engine/ocrRecognize';
import { renderPageToCanvasEl } from './render';

export interface XlsxConvertOptions {
  useOcr?: boolean;
  ocrLanguage?: string;
  onProgress?: (p: number, status: string) => void;
}

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  fontSize: number;
  width: number;
}

interface Cell {
  value: string;
  numeric: number | null;
  bold: boolean;
}

interface GridRow {
  y: number;
  cells: Array<{ x: number; cell: Cell }>;
}

/** pdf.js Util.transform equivalent — 3x2 matrix multiply m1 * m2. */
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

function hasTextLayer(items: Array<{ str?: string }>): boolean {
  return items.map((i) => i.str || '').join('').trim().length > 0;
}

/** Currency/percent signs are stripped; thousands commas validated positionally
 *  against the INTEGER part only (Indian grouping 4,57,334 is valid). */
function parseNumeric(raw: string): number | null {
  const s = raw.trim().replace(/[₹$€£%\s]/g, '');
  if (!s || !/^[+\-]?[\d,]+(\.\d+)?$/.test(s)) return null;
  const clean = s.replace(/,/g, '');
  const intPart = s.split('.')[0].replace(/^[+\-]/, '');
  if (intPart.includes(',') && !/^\d{1,3}(,\d{2,3})*$/.test(intPart)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

/** Cluster positioned items into rows, then split rows into cell columns. */
function buildGrid(items: PositionedItem[]): GridRow[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x); // top → bottom
  const rows: Array<{ y: number; items: PositionedItem[] }> = [];
  for (const it of sorted) {
    const tol = Math.max(2.5, it.fontSize * 0.7);
    const row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (row) {
      row.items.push(it);
    } else {
      rows.push({ y: it.y, items: [it] });
    }
  }

  const grid: GridRow[] = [];
  for (const row of rows) {
    const sortedRow = row.items.sort((a, b) => a.x - b.x);
    const cells: Array<{ x: number; cell: Cell }> = [];
    // merge runs into cells: a new cell starts at a gap > 1em (Task 90 rule)
    for (const it of sortedRow) {
      const text = it.str.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const oneEm = Math.max(4, it.fontSize);
      const prev = cells[cells.length - 1];
      const gap = prev ? it.x - (prev.x + prev.cell.value.length * it.fontSize * 0.5) : Infinity;
      const numeric = parseNumeric(text);
      if (prev && gap <= oneEm) {
        // same visual cell — append (preserve raw spacing for prose)
        const raw = prev.cell.value + (it.str.startsWith(' ') ? ' ' : '') + text;
        prev.cell = { value: raw, numeric: parseNumeric(raw), bold: prev.cell.bold };
      } else {
        cells.push({ x: it.x, cell: { value: text, numeric, bold: false } });
      }
    }
    if (cells.length > 0) grid.push({ y: row.y, cells });
  }
  return grid;
}

function colLetter(n: number): string {
  let s = '';
  let v = n;
  while (v >= 0) {
    s = String.fromCharCode(65 + (v % 26)) + s;
    v = Math.floor(v / 26) - 1;
  }
  return s;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // strip control chars XML 1.0 forbids (tab/newline preserved as spaces)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
}

const MAX_ROWS = 1048575;
const MAX_COLS = 16383;

function sheetXml(grid: GridRow[], headerBold: boolean): string {
  const rowsXml: string[] = [];
  const limit = Math.min(grid.length, MAX_ROWS);
  for (let r = 0; r < limit; r++) {
    const row = grid[r];
    const cellsXml: string[] = [];
    const colLimit = Math.min(row.cells.length, MAX_COLS);
    for (let c = 0; c < colLimit; c++) {
      const { cell } = row.cells[c];
      const ref = `${colLetter(c)}${r + 1}`;
      const style = headerBold && r === 0 ? ' s="1"' : '';
      if (cell.numeric !== null) {
        cellsXml.push(`<c r="${ref}"${style}><v>${cell.numeric}</v></c>`);
      } else {
        cellsXml.push(`<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(cell.value)}</t></is></c>`);
      }
    }
    rowsXml.push(`<row r="${r + 1}">${cellsXml.join('')}</row>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml.join('')}</sheetData></worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`;

/**
 * Convert the (exported) document to an .xlsx workbook — one worksheet per
 * page, first row bold per sheet, numeric cells typed. Scanned pages are
 * OCR-recognized automatically.
 */
export async function convertPdfToXlsx(
  pdfDoc: PdfDocumentProxy,
  pageInfos: Array<{ originalIndex: number; rotation: Rotation; isBlank?: boolean }>,
  options: XlsxConvertOptions = {},
): Promise<Uint8Array> {
  const { useOcr = false, ocrLanguage = 'eng', onProgress } = options;
  const numPages = pageInfos.length;
  const sheets: Array<{ name: string; grid: GridRow[] }> = [];

  for (let n = 0; n < numPages; n++) {
    const info = pageInfos[n];
    onProgress?.((n / numPages) * 0.85, `Extracting page ${n + 1} of ${numPages}…`);
    let items: PositionedItem[] = [];

    if (!info.isBlank) {
      const page = await pdfDoc.getPage(info.originalIndex + 1);
      const textContent = await page.getTextContent();
      const tcItems = textContent.items as Array<{ str?: string; transform?: number[]; width?: number }>;

      if (hasTextLayer(tcItems) && !useOcr) {
        // display-space mapping (same discipline as pdfToDocx / textEdit.ts):
        // raw transforms live in unrotated user space
        const viewport = page.getViewport({ scale: 1, rotation: info.rotation });
        const vpTransform = viewport.transform as unknown as number[];
        items = tcItems
          .filter((it) => (it.str ?? '').trim())
          .map((it) => {
            const tx = mulTransform(vpTransform, it.transform ?? [1, 0, 0, 1, 0, 0]);
            const fontSize = Math.round(Math.hypot(tx[0], tx[1])) || 11;
            return {
              str: it.str ?? '',
              x: tx[4],
              y: -tx[5],
              fontSize,
              width: it.width ?? (it.str ?? '').length * fontSize * 0.5,
            };
          });
      } else {
        // scanned page — recognize the rendered raster (Word/EPUB parity)
        const { canvas, scale } = await renderPageToCanvasEl(pdfDoc, info.originalIndex, info.rotation, 1600);
        const { words } = await performPageOcr(
          canvas,
          info.originalIndex,
          scale,
          (p, status) => onProgress?.(((n + p) / numPages) * 0.85, `[Page ${n + 1}] ${status}`),
          ocrLanguage,
        );
        items = words.map((w) => ({
          str: w.str,
          x: w.x,
          y: -w.y,
          fontSize: w.fontSize,
          width: w.width,
        }));
      }
    }

    sheets.push({ name: `Page ${n + 1}`, grid: buildGrid(items) });
  }

  onProgress?.(0.92, 'Packaging Excel workbook (.xlsx)…');
  const zip = new JSZip();
  const isSheet = (n: number) => `xl/worksheets/sheet${n}.xml`;

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...sheets.map(
      (_, i) =>
        `<Override PartName="/${isSheet(i + 1)}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
    '</Types>',
  ].join('');
  zip.file('[Content_Types].xml', contentTypes);
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  const sheetTags = sheets
    .map((s, i) => `<sheet name="${xmlEscape(s.name.slice(0, 28))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file('xl/styles.xml', STYLES_XML);
  sheets.forEach((s, i) => {
    zip.file(isSheet(i + 1), sheetXml(s.grid, s.grid.length > 0));
  });

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  onProgress?.(1, 'Excel conversion complete');
  await terminateOcrWorker(ocrLanguage);
  return bytes;
}
