// textEdit engine — powers "Edit existing text" (Sejda/Acrobat-style, B4).
// pdf.js gives us glyph runs with transforms; we reconstruct display-space
// LINES (same baseline, adjacent advances), hit-test them, and detect style
// (size, family, weight, color, background) so replacements visually match.
//
// Honest-scope note (docs gap analysis B4): the original glyph stream is
// covered with a background-matched whiteout and re-drawn — visually
// identical for solid backgrounds, and fully undoable/redoable.

import type { PdfDocumentProxy } from './pdfRenderer';
import { getPdfJs } from './pdfRenderer';
import type { FontFamilyKey, Rotation } from '@/state/types';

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

export interface TextLine {
  text: string;
  /** Display-space bbox, top-left origin, PDF user units (zoom-independent). */
  rect: { x: number; y: number; width: number; height: number };
  baselineY: number;
  fontSize: number; // PDF user units
  fontFamily: FontFamilyKey;
  bold: boolean;
  italic: boolean;
}

interface RawRun {
  text: string;
  x: number;
  baselineY: number;
  advance: number; // along text direction
  fontSize: number;
  dirX: number;
  dirY: number; // text advance direction (display space, normalized-ish)
  upX: number;
  upY: number; // ascent direction
  fontName: string;
}

function familyFromName(name: string): FontFamilyKey {
  const n = name.toLowerCase();
  // Named families first (order matters: DejaVu Serif must beat the generic
  // serif bucket; squashed PDF names like 'LiberationSans' / 'ArialMT' handled
  // with whitespace-tolerant patterns).
  if (/calibri|carlito/.test(n)) return 'calibri';
  // 'garamond' was removed from the shipped font set — legacy documents
  // embedding EB Garamond/similar degrade to 'times', the closest shipped serif.
  if (/garamond/.test(n)) return 'times';
  if (/georgia|gelasio|dejavu[\s_-]*serif/.test(n)) return 'georgia';
  if (/times|tinos|liberation[\s_-]*serif/.test(n)) return 'times';
  if (/palatino|book antiqua|bookman/.test(n)) return 'times';
  if (/arial|liberation[\s_-]*sans/.test(n)) return 'arial';
  if (/helvetica/.test(n)) return 'helvetica';
  if (/verdana|dejavu[\s_-]*sans/.test(n)) return 'verdana';
  // Generic buckets (legacy)
  if (/serif|book|roman|minion|cambria/.test(n)) return 'serif';
  if (/courier|mono|consolas|menlo|roboto.?mono/i.test(n)) return 'mono';
  if (/script|cursive|hand|signatra|dancing/i.test(n)) return 'cursive';
  return 'inter';
}

/**
 * Family for one run. The original font name (when recoverable) is the most
 * specific signal; familyFromName's 'inter' return means NOTHING matched —
 * only then do we fall back to pdf.js's own generic classification from
 * getTextContent().styles ('serif' | 'sans-serif' | 'monospace'), which is
 * available even for opaque subset ids like 'g_d0_f1'. Task 41: legal docs
 * with embedded subsets used to degrade to Inter (sans) and the replacement
 * text visibly clashed with the serif body.
 */
function familyFromRun(
  fontName: string,
  realName: string,
  generic: string | undefined,
): FontFamilyKey {
  const fromName = familyFromName(realName || fontName);
  if (fromName !== 'inter') return fromName;
  if (generic === 'serif') return 'times';
  if (generic === 'sans-serif') return 'arial';
  if (generic === 'monospace') return 'mono';
  return 'inter';
}

function styleFromName(name: string): { bold: boolean; italic: boolean } {
  return {
    bold: /bold|black|heavy|semibold|demibold/i.test(name),
    italic: /italic|oblique/i.test(name),
  };
}

interface TextItem {
  str: string;
  width: number;
  height: number;
  transform: number[];
  fontName: string;
  hasEOL?: boolean;
}

/**
 * Extract editable text lines for one page, in DISPLAY space (top-left
 * origin, y-down, after effective rotation) — same coordinate system
 * annotations use.
 */
export async function getPageTextLines(
  pdfDoc: PdfDocumentProxy,
  originalIndex: number,
  rotation: Rotation,
): Promise<TextLine[]> {
  const page = await pdfDoc.getPage(originalIndex + 1);
  const viewport = page.getViewport({ scale: 1, rotation });
  const content = await page.getTextContent();

  // pdf.js's own generic classification per font id (works even when the
  // original font name is an opaque subset id like 'g_d0_f1').
  const genericFamily = new Map<string, string>();
  for (const [id, st] of Object.entries(content.styles ?? {})) {
    const fam = (st as { fontFamily?: string } | undefined)?.fontFamily;
    if (fam) genericFamily.set(id, fam);
  }

  const runs: RawRun[] = [];
  for (const raw of content.items) {
    const item = raw as unknown as TextItem;
    if (!item.str || !item.str.trim()) continue;
    if (!item.transform || item.width === undefined) continue;
    const tx = mulTransform(viewport.transform as unknown as number[], item.transform);
    const fontSize = Math.hypot(tx[2], tx[3]);
    if (fontSize < 1 || fontSize > 400) continue;
    // advance direction in display space
    let dx = tx[0];
    let dy = tx[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    // Skip strongly skewed/vertical-glyph text (rare, non-editable reliably)
    if (Math.abs(dy) > 0.02 && Math.abs(dx) > 0.02) continue;
    const upX = dy;
    const upY = -dx;
    runs.push({
      text: item.str,
      x: tx[4],
      baselineY: tx[5],
      advance: item.width,
      fontSize,
      dirX: dx,
      dirY: dy,
      upX,
      upY,
      fontName: item.fontName ?? '',
    });
  }
  if (!runs.length) return [];

  // Resolve real font names + style flags where possible (populated after
  // first render). The exported font object carries `bold`/`italic` flags
  // that are far more reliable than parsing the (often subset-prefixed or
  // missing) name.
  interface FontMeta {
    real: string;
    bold: boolean | null;
    italic: boolean | null;
  }
  const fontMeta = new Map<string, FontMeta>();
  for (const run of runs) {
    if (fontMeta.has(run.fontName)) continue;
    let real = '';
    let bold: boolean | null = null;
    let italic: boolean | null = null;
    try {
      const obj = (page as unknown as {
        commonObjs?: { get?: (k: string) => { name?: string; loadedName?: string; bold?: boolean; italic?: boolean } };
      }).commonObjs?.get?.(run.fontName);
      real = obj?.name ?? obj?.loadedName ?? '';
      if (typeof obj?.bold === 'boolean') bold = obj.bold;
      if (typeof obj?.italic === 'boolean') italic = obj.italic;
    } catch {
      // font object not resolved — fall back to the internal id
    }
    fontMeta.set(run.fontName, { real, bold, italic });
  }

  /** Gap (in em, of the current run's font size) at which a baseline stops
   * being one line and becomes separate table-cell boxes (Task 90). Prose
   * word gaps stay well under 0.7em even justified; a table column gutter is
   * wider than 1em by construction — numbers are right-aligned away from the
   * label column. 1.0em ≈ 3–4 space widths. */
  const COLUMN_GAP_SPLIT_EM = 1.0;

  // Group runs into lines: same perpendicular offset (up axis), tolerance
  // scaled by font size. Iterate runs sorted along the up axis.
  const groups: Array<{ key: number; runs: RawRun[] }> = [];
  const upCoord = (r: RawRun) => r.x * r.upX + r.baselineY * r.upY;
  const sorted = [...runs].sort((a, b) => upCoord(a) - upCoord(b));
  for (const run of sorted) {
    const tol = Math.max(1.5, run.fontSize * 0.45);
    const g = groups.find((grp) => Math.abs(grp.key - upCoord(run)) <= tol);
    if (g) {
      g.runs.push(run);
      g.key = (g.key * (g.runs.length - 1) + upCoord(run)) / g.runs.length;
    } else {
      groups.push({ key: upCoord(run), runs: [run] });
    }
  }

  const lines: TextLine[] = [];
  for (const g of groups) {
    if (!g.runs.length) continue;
    // Sort along the text direction and merge into line boxes
    const along = (r: RawRun) => r.x * r.dirX + r.baselineY * r.dirY;
    g.runs.sort((a, b) => along(a) - along(b));

    // Task 90 — split the baseline into SEGMENTS at table-column gaps. A
    // balance-sheet row is ONE baseline: the old builder merged every cell of
    // the row into a single wide line box, and the live editor for that box
    // visually overlapped the neighbouring rows. Prose never gaps this wide
    // (a double space after a sentence is ~0.6em), while table column
    // gutters routinely are — so a gap wider than COLUMN_GAP_SPLIT_EM closes
    // the current cell box and opens the next one, and each cell edits
    // independently. The 0.22em word-gap rule below is unchanged.
    interface Seg {
      text: string;
      prevEnd: number;
      baselineY: number;
      minX: number; minY: number; maxX: number; maxY: number;
      fontSize: number;
      dominant: RawRun | null;
    }
    const freshSeg = (): Seg => ({
      text: '',
      prevEnd: 0,
      baselineY: 0,
      minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity,
      fontSize: 0,
      dominant: null,
    });
    let seg: Seg | null = null;
    const segs: Seg[] = [];
    for (const run of g.runs) {
      if (seg) {
        const gap = along(run) - seg.prevEnd;
        if (gap > run.fontSize * COLUMN_GAP_SPLIT_EM) {
          segs.push(seg);
          seg = null;
        } else if (gap > run.fontSize * 0.22 && !/\s$/.test(seg.text) && !/^\s/.test(run.text)) {
          seg.text += ' ';
        }
      }
      if (!seg) {
        seg = freshSeg();
        seg.baselineY = run.baselineY;
      }
      seg.text += run.text;
      seg.prevEnd = along(run) + run.advance;
      seg.fontSize = Math.max(seg.fontSize, run.fontSize);
      if (!seg.dominant || run.advance > seg.dominant.advance) seg.dominant = run;

      // corners of this run's box (baseline start/end + ascent/descent)
      const asc = run.fontSize * 0.92;
      const desc = run.fontSize * 0.28;
      const sx = run.x, sy = run.baselineY;
      const ex = run.x + run.dirX * run.advance, ey = run.baselineY + run.dirY * run.advance;
      for (const [px, py] of [
        [sx, sy], [ex, ey],
        [sx + run.upX * asc, sy + run.upY * asc],
        [ex + run.upX * asc, ey + run.upY * asc],
        [sx - run.upX * desc, sy - run.upY * desc],
        [ex - run.upX * desc, ey - run.upY * desc],
      ]) {
        seg.minX = Math.min(seg.minX, px); seg.minY = Math.min(seg.minY, py);
        seg.maxX = Math.max(seg.maxX, px); seg.maxY = Math.max(seg.maxY, py);
      }
    }
    if (seg) segs.push(seg);

    for (const s of segs) {
      if (!s.text.trim()) continue;
      const meta = s.dominant ? fontMeta.get(s.dominant.fontName) : undefined;
      const fontName = meta?.real || s.dominant?.fontName || '';
      const style = styleFromName(fontName);
      lines.push({
        text: s.text,
        rect: {
          x: s.minX,
          y: s.minY,
          width: Math.max(2, s.maxX - s.minX),
          height: Math.max(s.fontSize, s.maxY - s.minY),
        },
        baselineY: s.baselineY,
        fontSize: s.fontSize,
        fontFamily: familyFromRun(
          s.dominant?.fontName ?? '',
          meta?.real ?? '',
          s.dominant ? genericFamily.get(s.dominant.fontName) : undefined,
        ),
        bold: meta?.bold ?? style.bold,
        italic: meta?.italic ?? style.italic,
      });
    }
  }
  return lines;
}

// ---------- OpenAcro-style paragraph blocks (Task 42) ----------

/**
 * A semantic paragraph block: the lines that belong to one logical unit —
 * a numbered clause, a paragraph, an isolated heading. OpenAcro frames these
 * with one emerald dashed box (instead of one box per line) and opens the
 * editor on the nearest line when the user clicks anywhere inside the box.
 */
export interface TextBlock {
  lines: TextLine[];
  /** Union of member line rects, expanded by BLOCK_PAD on every side. */
  rect: { x: number; y: number; width: number; height: number };
  kind: 'paragraph' | 'list' | 'heading';
}

/** Geometric padding around a block's line union (OpenAcro parity). */
const BLOCK_PAD = 2.5;
/** Hanging-indent tolerance: a continuation line may start up to 45pt left
 *  or right of the previous line without breaking the block (legal clauses
 *  with "(1)" markers, first-line text indents, dedents at a list's end). */
const HANGING_INDENT_PT = 45;
/** Length cap for the isolated-heading rule ("AND", "WHEREAS:", titles). */
const HEADING_MAX_CHARS = 32;

/**
 * A line that OPENS a list item — numbered legal clauses "(1)" / "(2)",
 * letters "A." / "B.", decimals "1." / "2)", romanettes "i." / "iv." and
 * bullets. Such a line always starts a NEW block even when the leading to
 * the previous line is tight: a clause header glued to the previous
 * paragraph's last line is still a new clause.
 */
export function isListItemStart(line: TextLine): boolean {
  const t = line.text.trimStart();
  if (!t) return false;
  if (/^\(\s*\d{1,3}\s*[.)]/.test(t)) return true; // (1) (2. (12)
  if (/^\(\s*[a-zA-Z]\s*[.)]/.test(t)) return true; // (a) (B.
  if (/^\d{1,3}\s*[.)]\s/.test(t)) return true; // 1. / 2) + space
  if (/^[•▪◦‣·*]\s/.test(t)) return true; // bullet
  if (/^[-–—]\s/.test(t)) return true; // dash bullet
  if (/^[A-Z]\s*[.)]\s/.test(t)) return true; // A. / B) + space
  if (/^(?:i{1,3}|iv|v|vi{1,3}|ix|x)\s*[.)]\s/i.test(t)) return true; // i. / iv.
  return false;
}

/**
 * A short standalone keyword / section heading — a centered "AND", a
 * "WHEREAS:" opener, an all-caps title line. Must read as visually isolated
 * (centered relative to the text column, indented, or much narrower than
 * the column) so ordinary short sentence lines never split their paragraph.
 */
export function isHeadingOrShortKeyword(
  line: TextLine,
  content: { left: number; right: number },
): boolean {
  const t = line.text.trim();
  if (!t || t.length > HEADING_MAX_CHARS) return false;
  const letters = t.replace(/[^A-Za-z]/g, '');
  const caps = letters.length > 0 && letters === letters.toUpperCase();
  const colon = /[:：]\s*$/.test(t);
  if (!caps && !colon) return false;
  const contentWidth = Math.max(1, content.right - content.left);
  const lineCenter = line.rect.x + line.rect.width / 2;
  const contentCenter = content.left + contentWidth / 2;
  const centered = Math.abs(lineCenter - contentCenter) < contentWidth * 0.1;
  const indented = line.rect.x - content.left > Math.max(12, line.fontSize * 2);
  const narrow = line.rect.width < contentWidth * 0.45;
  return centered || indented || narrow;
}

/**
 * OpenAcro paragraph clustering (Task 42). Groups extracted lines into
 * semantic blocks with three boundary rule families:
 *  - semantic starts: `isListItemStart` and `isHeadingOrShortKeyword` always
 *    break (and a heading line also ends the block before it);
 *  - adaptive leading: a vertical gap between consecutive line rects larger
 *    than max(5, fontSize × 0.7) breaks (plain body leading ≈ 1-2pt never
 *    does — paragraph spacing always does);
 *  - geometry: indent jumps beyond the 45pt hanging tolerance, font-size
 *    jumps > 30% (headings/captions) and deep out-dents break.
 * Known scope: single-column documents (legal agreements, letters). The
 * y-then-x sort makes multi-column pages degrade to per-line blocks — never
 * to WRONG groupings.
 */
export function clusterParagraphs(lines: TextLine[]): TextBlock[] {
  if (!lines.length) return [];
  const sorted = [...lines].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  let left = Infinity;
  let right = -Infinity;
  for (const ln of sorted) {
    left = Math.min(left, ln.rect.x);
    right = Math.max(right, ln.rect.x + ln.rect.width);
  }
  const content = { left, right };

  const blocks: TextBlock[] = [];
  let cur: TextLine[] = [];
  let curKind: TextBlock['kind'] = 'paragraph';
  const flush = () => {
    if (!cur.length) return;
    let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity;
    for (const ln of cur) {
      x = Math.min(x, ln.rect.x);
      y = Math.min(y, ln.rect.y);
      r = Math.max(r, ln.rect.x + ln.rect.width);
      b = Math.max(b, ln.rect.y + ln.rect.height);
    }
    blocks.push({
      lines: [...cur],
      rect: {
        x: x - BLOCK_PAD,
        y: y - BLOCK_PAD,
        width: r - x + BLOCK_PAD * 2,
        height: b - y + BLOCK_PAD * 2,
      },
      kind: curKind,
    });
    cur = [];
  };

  for (const ln of sorted) {
    if (!cur.length) {
      cur.push(ln);
      curKind = isHeadingOrShortKeyword(ln, content) ? 'heading' : isListItemStart(ln) ? 'list' : 'paragraph';
      continue;
    }
    const prev = cur[cur.length - 1];
    const startsList = isListItemStart(ln);
    const startsHeading = isHeadingOrShortKeyword(ln, content);
    const gap = ln.rect.y - (prev.rect.y + prev.rect.height);
    const gapBreak = gap > Math.max(5, Math.max(prev.fontSize, ln.fontSize) * 0.7);
    const dx = ln.rect.x - prev.rect.x;
    const indentBreak = dx > HANGING_INDENT_PT || dx < -HANGING_INDENT_PT;
    const sizeBreak =
      Math.abs(ln.fontSize - prev.fontSize) > Math.max(1, Math.max(prev.fontSize, ln.fontSize) * 0.3);
    if (startsList || startsHeading || curKind === 'heading' || gapBreak || indentBreak || sizeBreak) {
      flush();
      cur.push(ln);
      curKind = startsHeading ? 'heading' : startsList ? 'list' : 'paragraph';
    } else {
      cur.push(ln);
    }
  }
  flush();
  return blocks;
}

/**
 * OpenAcro block-level hit test: the topmost block whose padded rect
 * contains the point wins, and within it the line whose vertical span is
 * nearest the pointer is returned — a click in the leading BETWEEN lines
 * still opens the editor on the right line (no "must click exactly on the
 * glyphs" misses). Lines the click is horizontally inside of are preferred.
 * Returns null when the point sits inside no block.
 */
export function hitTestBlock(
  blocks: TextBlock[],
  x: number,
  y: number,
): { block: TextBlock; line: TextLine } | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    const r = b.rect;
    if (x < r.x || x > r.x + r.width || y < r.y || y > r.y + r.height) continue;
    let best: TextLine | null = null;
    let bestDist = Infinity;
    for (const ln of b.lines) {
      const cy = ln.rect.y + ln.rect.height / 2;
      const insideX = x >= ln.rect.x - 2 && x <= ln.rect.x + ln.rect.width + 2;
      const d = Math.abs(y - cy) + (insideX ? 0 : 12);
      if (d < bestDist) {
        bestDist = d;
        best = ln;
      }
    }
    if (best) return { block: b, line: best };
  }
  return null;
}

/** Topmost line whose rect contains the point (with small padding). */
export function hitTestLine(lines: TextLine[], x: number, y: number): TextLine | null {
  const pad = 2;
  for (let i = lines.length - 1; i >= 0; i--) {
    const r = lines[i].rect;
    if (x >= r.x - pad && x <= r.x + r.width + pad && y >= r.y - pad && y <= r.y + r.height + pad) {
      return lines[i];
    }
  }
  return null;
}

/**
 * Drawboard Review-tab snapping — every text line whose rect intersects the
 * drag rect becomes one snapped markup bar. `minOverlap` is the fraction of
 * the LINE's own height that must sit inside the drag rect vertically — BUT
 * thin horizontal drags (a single stroke across the middle of a line) are
 * accepted when the drag's vertical center is inside the line rect, matching
 * how people actually swipe across text. Horizontally the bar is trimmed to
 * the intersection (partial-word drags highlight partial words), but never
 * shorter than 6pt so tiny overlaps still read as a hit.
 */
export function collectIntersectedLines(
  lines: TextLine[],
  drag: { x: number; y: number; width: number; height: number },
  minOverlap = 0.4,
): TextLine[] {
  const dx1 = Math.min(drag.x, drag.x + drag.width);
  const dx2 = Math.max(drag.x, drag.x + drag.width);
  const dy1 = Math.min(drag.y, drag.y + drag.height);
  const dy2 = Math.max(drag.y, drag.y + drag.height);
  const cy = (dy1 + dy2) / 2;
  const hits: TextLine[] = [];
  for (const ln of lines) {
    const r = ln.rect;
    const ox = Math.max(0, Math.min(dx2, r.x + r.width) - Math.max(dx1, r.x));
    if (ox < Math.min(6, r.width * 0.1)) continue; // horizontal touch required
    const oy = Math.max(0, Math.min(dy2, r.y + r.height) - Math.max(dy1, r.y));
    const centerInside = cy >= r.y && cy <= r.y + r.height;
    if (oy < r.height * minOverlap && !centerInside) continue;
    hits.push(ln);
  }
  return hits;
}

/**
 * The snapped bar rect for one text line under a drag: full line height
 * (so highlight bars cover ascenders+descenders like Drawboard) with the
 * horizontal extent trimmed to the drag ∩ line intersection.
 */
export function snappedBarRect(
  ln: TextLine,
  drag: { x: number; y: number; width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const dx1 = Math.min(drag.x, drag.x + drag.width);
  const dx2 = Math.max(drag.x, drag.x + drag.width);
  const x = Math.max(ln.rect.x, Math.min(dx1, ln.rect.x + ln.rect.width - 6));
  const x2 = Math.min(ln.rect.x + ln.rect.width, Math.max(dx2, x + 6));
  return { x, y: ln.rect.y, width: Math.max(6, x2 - x), height: ln.rect.height };
}

/**
 * Sample text + background colors for a line rect from the RENDERED page
 * canvas. `deviceScale` is the canvas's DEVICE pixels per PDF user unit
 * (canvas.width / (pageW * zoom) — includes dpr and clampScale). Text color =
 * darkest pixel cluster; background = most common light color at the rect
 * edges. Returns undefined for blank pages / no canvas.
 */
export function sampleLineColors(
  canvas: HTMLCanvasElement | null,
  rect: { x: number; y: number; width: number; height: number },
  deviceScale: number,
): { text: string; background: string } | undefined {
  if (!canvas || !canvas.width || !canvas.height) return undefined;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return undefined;
  const px = Math.max(0, Math.floor(rect.x * deviceScale));
  const py = Math.max(0, Math.floor(rect.y * deviceScale));
  const pw = Math.min(canvas.width - px, Math.max(1, Math.ceil(rect.width * deviceScale)));
  const ph = Math.min(canvas.height - py, Math.max(1, Math.ceil(rect.height * deviceScale)));
  if (pw <= 0 || ph <= 0) return undefined;
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(px, py, pw, ph).data;
  } catch {
    return undefined;
  }
  // darkest pixel = text; brightest quartile average = background
  let darkLum = Infinity;
  const dark = { r: 17, g: 17, b: 17 };
  const lights: Array<{ r: number; g: number; b: number }> = [];
  const step = Math.max(1, Math.floor(Math.sqrt((pw * ph) / 6000)));
  for (let y = 0; y < ph; y += step) {
    for (let x = 0; x < pw; x += step) {
      const i = (y * pw + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum < darkLum) {
        darkLum = lum;
        dark.r = r; dark.g = g; dark.b = b;
      }
      if (lum > 200) lights.push({ r, g, b });
    }
  }
  let background = '#ffffff';
  if (lights.length > 8) {
    const avg = lights.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }), { r: 0, g: 0, b: 0 });
    background = `#${[avg.r, avg.g, avg.b].map((v) => Math.round(v / lights.length).toString(16).padStart(2, '0')).join('')}`;
  }
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return { text: `#${toHex(dark.r)}${toHex(dark.g)}${toHex(dark.b)}`, background };
}

// ---------- scanned-page detection (Sejda parity) ----------
// A page counts as "scanned" when it carries (almost) no text layer but does
// paint raster images — i.e. the words are pixels, not glyphs. Uses the lazy
// pdf.js module (getPdfJs) so nothing is pulled into the bundle eagerly.

/** Operator ids that paint an image XObject / inline image / image mask. */
let IMAGE_OPS: Set<number> | null = null;
async function imageOps(): Promise<Set<number>> {
  if (!IMAGE_OPS) {
    const { OPS } = await getPdfJs();
    IMAGE_OPS = new Set<number>(
      [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]
        .filter((v) => v !== undefined),
    );
  }
  return IMAGE_OPS;
}

/**
 * A page is "scanned" when it has fewer than {@link SCAN_TEXT_CHARS} non-
 * whitespace text characters (no usable text layer) AND its operator list
 * paints at least one raster image. Result is memoized per document+page.
 */
const SCAN_TEXT_CHARS = 20;
// Bug-Hunt C13b — the cache used to be a plain Map keyed by the pdf.js
// document proxy and was never cleared: every document swap leaked the old
// document's scanned-page sets for the whole session. A WeakMap ties each
// entry's lifetime to the proxy object itself — the GC reclaims it with the
// swapped-out document. (No epoch/document-swap hook exists in this file.)
const scanCache = new WeakMap<PdfDocumentProxy, Set<number>>();

export async function isPageScanned(pdfDoc: PdfDocumentProxy, originalIndex: number): Promise<boolean> {
  let cached = scanCache.get(pdfDoc);
  if (!cached) {
    cached = new Set<number>();
    scanCache.set(pdfDoc, cached);
  }
  if (cached.has(originalIndex)) return true;
  const page = await pdfDoc.getPage(originalIndex + 1);
  const content = await page.getTextContent();
  let chars = 0;
  for (const raw of content.items as Array<{ str?: string }>) {
    chars += (raw.str ?? '').replace(/\s/g, '').length;
    if (chars >= SCAN_TEXT_CHARS) return false; // real text layer — not a scan
  }
  try {
    const ops = await page.getOperatorList();
    const imgOps = await imageOps();
    for (const fn of ops.fnArray) {
      if (imgOps.has(fn)) {
        cached.add(originalIndex);
        return true;
      }
    }
  } catch {
    // operator list unavailable — text heuristic only
  }
  return false;
}

/**
 * Sejda-style file-level detection — but robust against designed covers:
 * a report whose PAGE 1 is a graphic (logo/cover art) with a text body is
 * NOT a scanned document. Sample up to 5 leading pages (concurrently) and
 * call the document scanned only when at least half the sample is scanned.
 */
export async function isDocumentScanned(pdfDoc: PdfDocumentProxy): Promise<boolean> {
  try {
    const sample = Math.min(5, Math.max(1, pdfDoc.numPages));
    const results = await Promise.all(
      Array.from({ length: sample }, (_, i) => isPageScanned(pdfDoc, i).catch(() => false)),
    );
    const scanned = results.filter(Boolean).length;
    return scanned * 2 >= sample;
  } catch {
    return false;
  }
}
