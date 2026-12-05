// DOCX → PDF renderer — ported from the reference engine
// (upload/engine_extracted/docxToPdfRenderer.ts). Parses the OOXML package
// into a visual document model (paragraph runs with styling, tables with
// shading/borders, embedded images) and typesets it into a multi-page PDF
// with pagination, alignment, bullets and footers.
// Rich content (tech-debt #11): OOXML charts are rendered as honest vector
// charts (docxChart.ts), OMML equations linearized to readable text
// (docxOmml.ts) and SmartArt diagrams to labeled node boxes
// (docxSmartArt.ts) — unsupported constructs keep the old skip behavior.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import { sanitizeForWinAnsi } from './winAnsi';
import { parseChartXml, drawChartVector, type ParsedChart } from './docxChart';
import { extractSmartArtNodeTexts, drawSmartArtVector, smartArtMinHeight } from './docxSmartArt';
import { linearizeOmml } from './docxOmml';
import { assertDeclaredSize, assertZipTotal } from '../limits';
import { wrapText } from '../geometry';
import { logAction } from '../audit';

/** Defensive read of JSZip's private central-directory size (may be absent). */
function zipEntryDeclaredSize(entry: unknown): number | undefined {
  return (entry as { _data?: { uncompressedSize?: number } } | undefined)?._data?.uncompressedSize;
}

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

export interface DocxChart {
  type: 'chart';
  width: number; // pt — reserved from the drawing's wp:extent (EMU → pt)
  height: number;
  alignment: 'left' | 'center' | 'right';
  chart: ParsedChart;
}

export interface DocxSmartArt {
  type: 'smartart';
  width: number; // pt — reserved from the drawing's wp:extent (EMU → pt)
  height: number; // grown when the node stack needs more room (see docxSmartArt)
  alignment: 'left' | 'center' | 'right';
  nodes: string[]; // node texts in document order
}

export type DocxBlock = DocxParagraph | DocxTable | DocxImage | DocxChart | DocxSmartArt;

export interface DocxDocumentModel {
  title: string;
  pageWidth: number;
  pageHeight: number;
  marginTop: number;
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
    return { r: Number.isNaN(r) ? 0.15 : r, g: Number.isNaN(g) ? 0.15 : g, b: Number.isNaN(b) ? 0.15 : b };
  }
  return { r: 0.15, g: 0.15, b: 0.15 };
}

/**
 * Parses a Microsoft Word (.docx) package into a high-fidelity visual
 * document model.
 */
export async function parseDocxDocument(
  arrayBuffer: ArrayBuffer,
  fileName: string,
): Promise<DocxDocumentModel> {
  const zip = await JSZip.loadAsync(arrayBuffer);

  // Decompression ceilings (tech-debt #18 / audit SEC-B4): OOXML parts are
  // inflated lazily by JSZip and it trusts the zip central directory, so a
  // lying header would expand gigabytes inside entry.async(). Bound the
  // declared sizes for the WHOLE package once, before any part is decoded.
  const zipPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
  assertZipTotal(zipPaths.map((p) => ({ name: p, declared: zipEntryDeclaredSize(zip.files[p]) })));

  const documentXmlFile = zip.file('word/document.xml');
  if (!documentXmlFile) {
    throw new Error('Invalid DOCX format: word/document.xml missing');
  }

  // Relationship map for embedded media (images)
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const mediaMap: Record<string, string> = {};
  if (relsFile) {
    // Declared-size assert sits OUTSIDE the lenient try below on purpose: a
    // limit refusal must propagate, not degrade to the console.warn path.
    assertDeclaredSize('word/_rels/document.xml.rels', zipEntryDeclaredSize(relsFile));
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

  // Main document part — the largest legit XML in the package and therefore
  // the prize target for a lying central-directory header: check its declared
  // size immediately before the decode.
  assertDeclaredSize('word/document.xml', zipEntryDeclaredSize(documentXmlFile));
  const xmlContent = await documentXmlFile.async('text');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlContent, 'application/xml');

  // Default page settings: A4 (595.28 x 841.89 pt), 54pt margins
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
  // Bug-Hunt C3 — count text runs the WinAnsi sanitizer fully blanked
  // (Cyrillic/CJK/Arabic → spaces): the layout survives, the text is honestly
  // empty. Embedding DejaVu in this renderer is out of scope (the searchable-
  // OCR path in ocrLayer.ts does embed it) — one audit row per conversion
  // keeps the loss visible instead of silent.
  let winansiBlankedRuns = 0;

  // wp:extent reserves a drawing's box — EMUs → points (1pt = 12700 EMU),
  // clamped to the content width / usable page height like the image path.
  const drawingExtentPt = (drawing: Element): { width: number; height: number } => {
    let width = 320;
    let height = 200; // sane defaults when the extent is missing/zero
    const extent = drawing.getElementsByTagName('wp:extent')[0];
    if (extent) {
      const cx = parseInt(extent.getAttribute('cx') || '0');
      const cy = parseInt(extent.getAttribute('cy') || '0');
      if (cx > 0) width = cx / 12700;
      if (cy > 0) height = cy / 12700;
    }
    if (width > contentWidth) {
      height = height * (contentWidth / width);
      width = contentWidth;
    }
    const maxH = pageHeight - marginTop - marginBottom;
    if (height > maxH) height = maxH;
    return { width, height };
  };

  // One parseParagraph result item — paragraphs are the default; the drawing
  // kinds appear when the paragraph carries an embedded image/chart/SmartArt.
  type ParsedPara = DocxParagraph | DocxImage | DocxChart | DocxSmartArt;

  const parseParagraph = async (pEl: Element): Promise<ParsedPara[]> => {
    // Paragraph properties are read FIRST so sibling-run paragraphs inherit
    // the same styling as the drawing they accompany (Bug-Hunt C8a).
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

    const paragraphFrom = (rs: DocxTextRun[]): DocxParagraph => {
      if (rs.length === 0) {
        // unchanged empty-paragraph shape (a blank line keeps its spacing)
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
        runs: rs,
      };
    };

    // Walk paragraph content in document order — w:r text runs plus m:oMath
    // equations interleaved at their anchor (the old loop only saw w:r, so
    // equations were dropped entirely). Math runs are m:r elements, so the
    // two tag names never collide. Runs are collected BEFORE the drawing
    // early-return below (Bug-Hunt C8a): a paragraph like "see the chart
    // below" used to lose every sibling run the moment the drawing parsed.
    const runsWithPos: Array<{ run: DocxTextRun; idx: number }> = [];
    const flowNodes = Array.from(pEl.getElementsByTagName('*'));
    const drawing = pEl.getElementsByTagName('w:drawing')[0];

    for (let r = 0; r < flowNodes.length; r++) {
      const el = flowNodes[r];
      // runs inside the drawing itself (floating text boxes) render with the
      // drawing's own content — excluding them avoids double-drawn text
      if (drawing && drawing.contains(el)) continue;

      if (el.tagName === 'm:oMath') {
        // OMML equation → linearized text run (readable + extractable, not
        // perfect math layout — see docxOmml.ts). Styled like the default
        // body run the converter uses for surrounding plain text.
        const linearized = linearizeOmml(el);
        if (linearized) {
          runsWithPos.push({ run: { text: linearized, fontSize: 11, color: { r: 0.15, g: 0.15, b: 0.15 } }, idx: r });
        }
        continue;
      }

      if (el.tagName !== 'w:r') continue;

      const rEl = el;
      const tEl = rEl.getElementsByTagName('w:t')[0];
      if (!tEl) continue;

      const rawText = tEl.textContent || '';
      const text = sanitizeForWinAnsi(rawText);
      if (!text) continue;
      // Bug-Hunt C3 — a run whose non-whitespace characters the sanitizer
      // fully blanked (Cyrillic/CJK/Arabic → spaces) keeps its layout slot
      // but the text is honestly empty; counted once for the audit row below.
      if (rawText.trim() && !text.trim()) winansiBlankedRuns++;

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

      runsWithPos.push({ run: { text, bold, italic, underline, strike, fontSize, color }, idx: r });
    }

    const runs = runsWithPos.map((x) => x.run);

    // Embedded drawing / image / chart / SmartArt?
    if (drawing) {
      const blip = drawing.getElementsByTagName('a:blip')[0];
      const embedId = blip?.getAttribute('r:embed');
      const extent = drawing.getElementsByTagName('wp:extent')[0];

      let drawingBlock: DocxImage | DocxChart | DocxSmartArt | null = null;

      if (embedId && mediaMap[embedId]) {
        const mediaPath = mediaMap[embedId];
        const imgFile = zip.file(mediaPath);

        if (imgFile) {
          let imgW = 240;
          let imgH = 160;
          if (extent) {
            const cx = parseInt(extent.getAttribute('cx') || '0');
            const cy = parseInt(extent.getAttribute('cy') || '0');
            if (cx > 0 && cy > 0) {
              imgW = cx / 12700; // EMUs → points
              imgH = cy / 12700;
              if (imgW > contentWidth) {
                const ratio = contentWidth / imgW;
                imgW = contentWidth;
                imgH = imgH * ratio;
              }
            }
          }

          const isPng = mediaPath.toLowerCase().endsWith('.png');
          drawingBlock = {
            type: 'image',
            data: new Uint8Array(), // populated async by the caller
            mimeType: isPng ? 'image/png' : 'image/jpeg',
            width: Math.round(imgW),
            height: Math.round(imgH),
            alignment: 'center',
          };
        }
      }

      // CHART: w:drawing → a:graphic → c:chart @r:id → word/charts/chartN.xml.
      // The extent box is reserved here where the old code skipped it;
      // unsupported plot kinds parse to null and keep the old skip behavior
      // (no placeholder, no fake rendering).
      if (!drawingBlock) {
        const chartRelId = drawing.getElementsByTagName('c:chart')[0]?.getAttribute('r:id');
        if (chartRelId && mediaMap[chartRelId]) {
          const chartPart = zip.file(mediaMap[chartRelId]);
          if (chartPart) {
            assertDeclaredSize(mediaMap[chartRelId], zipEntryDeclaredSize(chartPart));
            const parsed = parseChartXml(await chartPart.async('text'));
            if (parsed) {
              const { width, height } = drawingExtentPt(drawing);
              drawingBlock = { type: 'chart', width, height, alignment: 'center', chart: parsed };
            }
          }
        }
      }

      // SMARTART: dgm:relIds @r:dm → word/diagrams/dataN.xml (dgm:pt nodes).
      if (!drawingBlock) {
        const dmRelId = drawing.getElementsByTagName('dgm:relIds')[0]?.getAttribute('r:dm');
        if (dmRelId && mediaMap[dmRelId]) {
          const dataPart = zip.file(mediaMap[dmRelId]);
          if (dataPart) {
            assertDeclaredSize(mediaMap[dmRelId], zipEntryDeclaredSize(dataPart));
            const nodes = extractSmartArtNodeTexts(await dataPart.async('text'));
            if (nodes.length > 0) {
              const { width, height } = drawingExtentPt(drawing);
              // grow the reserved box when the node stack needs more room
              const heightFit = Math.max(height, smartArtMinHeight(nodes.length));
              drawingBlock = { type: 'smartart', width, height: heightFit, alignment: 'center', nodes };
            }
          }
        }
      }

      if (drawingBlock) {
        // Bug-Hunt C8a — sibling text runs survive the drawing: re-attached
        // around it in document order (runs positioned after the drawing node
        // render after it, runs before it render before it).
        const drawingIdx = flowNodes.indexOf(drawing);
        const out: ParsedPara[] = [];
        const before = runsWithPos.filter((x) => x.idx < drawingIdx).map((x) => x.run);
        const after = runsWithPos.filter((x) => x.idx > drawingIdx).map((x) => x.run);
        if (before.length > 0) out.push(paragraphFrom(before));
        out.push(drawingBlock);
        if (after.length > 0) out.push(paragraphFrom(after));
        return out;
      }
      // unsupported/missing drawing — fall through and keep the text
    }

    return [paragraphFrom(runs)];
  };

  const bodyChildren = Array.from(body.childNodes).filter(
    (n) => n.nodeType === Node.ELEMENT_NODE,
  ) as Element[];

  for (const node of bodyChildren) {
    const tagName = node.tagName.toLowerCase();

    if (tagName === 'w:p') {
      // parseParagraph may return a drawing block WITH its surrounding
      // sibling-run paragraphs (Bug-Hunt C8a) — push every item in order.
      for (const parsed of await parseParagraph(node)) {
        if (parsed.type === 'image') {
          const drawing = node.getElementsByTagName('w:drawing')[0];
          const blip = drawing?.getElementsByTagName('a:blip')[0];
          const embedId = blip?.getAttribute('r:embed');
          if (embedId && mediaMap[embedId]) {
            const imgFile = zip.file(mediaMap[embedId]);
            if (imgFile) {
              // Embedded media is the classic zip-bomb carrier — the declared
              // size is checked before JSZip expands it into memory.
              assertDeclaredSize(mediaMap[embedId], zipEntryDeclaredSize(imgFile));
              const u8 = await imgFile.async('uint8array');
              parsed.data = u8;
            }
          }
        }
        blocks.push(parsed);
      }
    } else if (tagName === 'w:tbl') {
      const tblGrid = node.getElementsByTagName('w:tblGrid')[0];
      const gridCols = tblGrid ? Array.from(tblGrid.getElementsByTagName('w:gridCol')) : [];
      let colWidths: number[] = [];

      if (gridCols.length > 0) {
        colWidths = gridCols.map((c) => Math.max(20, (parseInt(c.getAttribute('w:w') || '1440')) / 20));
        const totalW = colWidths.reduce((a, b) => a + b, 0);
        if (totalW > contentWidth && totalW > 0) {
          const scaleRatio = contentWidth / totalW;
          colWidths = colWidths.map((w) => w * scaleRatio);
        }
      }

      // Bug-Hunt C7 — nested tables: getElementsByTagName('w:tr') pulled INNER
      // tables' rows into the outer grid (duplicated rows, wrong columns).
      // OOXML puts w:tr / w:tc exactly one level below w:tbl / w:tr — walk
      // direct children only, so a nested w:tbl stays its own (unrendered)
      // scope instead of mangling the outer table.
      const trNodes = Array.from(node.childNodes).filter(
        (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName === 'w:tr',
      ) as Element[];
      const rows: DocxTableRow[] = [];

      for (const tr of trNodes) {
        const tcNodes = Array.from(tr.childNodes).filter(
          (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName === 'w:tc',
        ) as Element[];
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

          const cellWidth = colWidths[cIdx] || (contentWidth / Math.max(1, tcNodes.length));
          // Bug-Hunt C7 — direct-child w:p only: getElementsByTagName re-collected
          // a nested table's cell paragraphs into THIS cell (text twice, misaligned).
          const pNodes = Array.from(tc.childNodes).filter(
            (n) => n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName === 'w:p',
          ) as Element[];
          const cellParagraphs: DocxParagraph[] = [];

          for (const p of pNodes) {
            for (const parsedP of await parseParagraph(p)) {
              if (parsedP.type === 'paragraph') {
                cellParagraphs.push(parsedP);
              }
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
              },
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
        blocks.push({ type: 'table', alignment: 'left', colWidths, rows });
      }
    }
  }

  if (winansiBlankedRuns > 0) {
    logAction(
      'winansi-dropped-text',
      fileName,
      `${winansiBlankedRuns} run(s) contained non-WinAnsi characters and were rendered blank`,
    );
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
 * Renders the parsed document model into a multi-page PDF with full layout
 * fidelity (pagination, alignment, bullets, underlines, tables, images).
 */
export async function renderDocxModelToPdf(
  model: DocxDocumentModel,
  onProgress?: (progress: number) => void,
): Promise<Uint8Array> {
  const outputDoc = await PDFDocument.create();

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

          if (cell.bgColor) {
            currentPage.drawRectangle({
              x: cellX,
              y: currentY - maxCellHeight,
              width: cellW,
              height: maxCellHeight,
              color: rgb(cell.bgColor.r, cell.bgColor.g, cell.bgColor.b),
            });
          }

          currentPage.drawRectangle({
            x: cellX,
            y: currentY - maxCellHeight,
            width: cellW,
            height: maxCellHeight,
            borderColor: rgb(0.75, 0.75, 0.75),
            borderWidth: 0.75,
          });

          // Bug-Hunt C8b — wrap cell text to the cell width with the shared
          // geometry helper instead of truncating to cellW/6 chars (long cell
          // text used to collapse to "first six characters…"). Lines that no
          // longer fit the already-computed row height are clipped honestly.
          const cellBottom = currentY - maxCellHeight + 6;
          let pY = currentY - 14;
          for (const p of cell.paragraphs) {
            const pText = p.runs.map((r) => r.text).join(' ').trim();
            if (pText) {
              const run = p.runs[0] || { fontSize: 10, bold: false, italic: false, color: { r: 0.15, g: 0.15, b: 0.15 } };
              const f = getFont(run.bold, run.italic);
              const size = Math.min(10, run.fontSize);

              const wrapped = wrapText(pText, Math.max(24, cellW - 12), (t, fs) => f.widthOfTextAtSize(t, fs), size);
              for (const lineText of wrapped) {
                if (pY < cellBottom) break;
                currentPage.drawText(lineText, {
                  x: cellX + 6,
                  y: pY,
                  size,
                  font: f,
                  color: rgb(run.color.r, run.color.g, run.color.b),
                });
                pY -= 12;
              }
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
    } else if (block.type === 'chart') {
      // reserved extent box → honest vector chart (see docxChart.ts)
      currentY -= 8;
      checkPageBreak(block.height + 16);

      let chartX = marginLeft;
      if (block.alignment === 'center') chartX = marginLeft + (contentWidth - block.width) / 2;
      else if (block.alignment === 'right') chartX = pageWidth - marginRight - block.width;

      // Bug-Hunt C1 — fail open for ONE chart, never for the document: a
      // chart part that still finds an unencodable glyph must not kill the
      // whole DOCX→PDF conversion (the chart is skipped, the text continues).
      try {
        drawChartVector(
          currentPage,
          block.chart,
          { x: chartX, y: currentY - block.height, width: block.width, height: block.height },
          { regular: fontRegular },
        );
      } catch (chartErr) {
        console.warn('Could not draw DOCX chart into PDF:', chartErr);
      }

      currentY -= block.height + 12;
    } else if (block.type === 'smartart') {
      // node list → stacked labeled boxes inside the reserved extent box
      currentY -= 8;
      checkPageBreak(block.height + 16);

      let artX = marginLeft;
      if (block.alignment === 'center') artX = marginLeft + (contentWidth - block.width) / 2;
      else if (block.alignment === 'right') artX = pageWidth - marginRight - block.width;

      drawSmartArtVector(
        currentPage,
        block.nodes,
        { x: artX, y: currentY - block.height, width: block.width, height: block.height },
        { regular: fontRegular },
      );

      currentY -= block.height + 12;
    }
  }

  // Footer page numbers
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
