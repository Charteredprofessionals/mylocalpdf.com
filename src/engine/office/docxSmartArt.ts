// SmartArt (Office diagrams) for DOCX→PDF (tech-debt #11). The drawing
// references its data part via dgm:relIds @r:dm → word/diagrams/dataN.xml;
// user content lives in dgm:pt "node" points (dgm:t → a:p/a:r/a:t runs).
// We extract node texts in document order and render them as a stack of
// labeled rounded boxes inside the reserved extent box. This is deliberately
// NOT the original diagram geometry — it keeps every node readable and
// extractable instead of dropping the drawing (the old behavior) or faking
// the real SmartArt layout.

import { rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { sanitizeForWinAnsi } from './winAnsi';
import { fitTextToWidth } from './docxChart';

/** Reserved extent box in page coords — y is the BOTTOM edge. */
export interface SmartArtRenderBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SmartArtRenderFonts {
  regular: PDFFont;
}

/**
 * Extracts SmartArt node texts (document order) from a diagrams/dataN.xml
 * part. doc/pres/parTrans/sibTrans points are layout plumbing, not user
 * content — only "node" (and "asst" assistant) points carry text, and node
 * points may omit the type attribute entirely (it defaults to "node").
 */
export function extractSmartArtNodeTexts(dataXml: string): string[] {
  const doc = new DOMParser().parseFromString(dataXml, 'application/xml');
  const out: string[] = [];
  const pts = doc.getElementsByTagName('dgm:pt');
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    const type = pt.getAttribute('type');
    if (type && type !== 'node' && type !== 'asst') continue;

    // join runs within a paragraph directly, paragraphs with a space
    const paras = pt.getElementsByTagName('a:p');
    const parts: string[] = [];
    for (let p = 0; p < paras.length; p++) {
      const ts = paras[p].getElementsByTagName('a:t');
      let line = '';
      for (let t = 0; t < ts.length; t++) line += ts[t].textContent || '';
      const cleaned = sanitizeForWinAnsi(line).replace(/\s+/g, ' ').trim();
      if (cleaned) parts.push(cleaned);
    }
    if (parts.length > 0) out.push(parts.join(' '));
  }
  return out;
}

// Minimum box height for n stacked rows (12pt padding + ≤22pt rows + 6pt
// gaps) — the parser grows the reserved extent with this when the node list
// cannot fit inside the declared wp:extent (honest content beats box
// fidelity; pagination still applies).
export function smartArtMinHeight(nodeCount: number): number {
  return nodeCount > 0 ? 12 + nodeCount * 22 + Math.max(0, nodeCount - 1) * 6 : 20;
}

const BOX_FILL: RGB = rgb(0.93, 0.95, 0.98);
const BOX_BORDER: RGB = rgb(0.62, 0.68, 0.78);
const TEXT_COLOR: RGB = rgb(0.15, 0.15, 0.15);
const FRAME_COLOR: RGB = rgb(0.8, 0.82, 0.86);

// Rounded rect as an SVG path (local coords, y-down, origin top-left) —
// pdf-lib drawRectangle has no corner radius and no arc primitive.
function roundedRectPath(w: number, h: number, r: number): string {
  const k = 0.5523 * r; // bézier constant for a 90° corner
  return [
    `M ${f2(r)} 0`,
    `L ${f2(w - r)} 0`,
    `C ${f2(w - r + k)} 0 ${f2(w)} ${f2(r - k)} ${f2(w)} ${f2(r)}`,
    `L ${f2(w)} ${f2(h - r)}`,
    `C ${f2(w)} ${f2(h - r + k)} ${f2(w - r + k)} ${f2(h)} ${f2(w - r)} ${f2(h)}`,
    `L ${f2(r)} ${f2(h)}`,
    `C ${f2(r - k)} ${f2(h)} 0 ${f2(h - r + k)} 0 ${f2(h - r)}`,
    `L 0 ${f2(r)}`,
    `C 0 ${f2(r - k)} ${f2(r - k)} 0 ${f2(r)} 0`,
    'Z',
  ].join(' ');
}

function f2(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * Draws the node list as stacked labeled rounded boxes inside the reserved
 * extent box. If the box is too small even at minimum row height (possible
 * only when the grown block hit the page-height clamp), rows are skipped and
 * a "+N more" marker keeps the truncation honest.
 */
export function drawSmartArtVector(page: PDFPage, nodes: string[], box: SmartArtRenderBox, fonts: SmartArtRenderFonts): void {
  // light outer frame marks the reserved extent box
  page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: box.height, borderColor: FRAME_COLOR, borderWidth: 0.75 });

  const gap = 6;
  const rowH = Math.min(22, Math.max(12, (box.height - 12 - gap * Math.max(0, nodes.length - 1)) / Math.max(1, nodes.length)));
  const rowW = Math.max(40, box.width - 24);
  const rowX = box.x + Math.max(12, (box.width - rowW) / 2);

  let rowTop = box.y + box.height - 6 - rowH;
  let drawn = 0;
  for (; drawn < nodes.length; drawn++) {
    if (rowTop - rowH < box.y + 2) break;
    page.drawSvgPath(roundedRectPath(rowW, rowH, Math.min(4, rowH / 2)), {
      x: rowX,
      y: rowTop,
      color: BOX_FILL,
      borderColor: BOX_BORDER,
      borderWidth: 0.75,
    });
    const label = fitTextToWidth(nodes[drawn], fonts.regular, 9, rowW - 16);
    const tw = fonts.regular.widthOfTextAtSize(label, 9);
    page.drawText(label, {
      x: rowX + (rowW - tw) / 2,
      y: rowTop + rowH / 2 - 3,
      size: 9,
      font: fonts.regular,
      color: TEXT_COLOR,
    });
    rowTop -= rowH + gap;
  }
  if (drawn < nodes.length) {
    const more = `+${nodes.length - drawn} more node(s)`;
    const mw = fonts.regular.widthOfTextAtSize(more, 7);
    page.drawText(more, { x: box.x + (box.width - mw) / 2, y: box.y + 4, size: 7, font: fonts.regular, color: TEXT_COLOR });
  }
}
