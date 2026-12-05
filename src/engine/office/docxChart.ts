// Chart XML parsing + honest vector rendering for DOCX→PDF (tech-debt #11).
// DOCX charts live in their own package part (word/charts/chartN.xml,
// referenced by w:drawing → a:graphic → c:chart @r:id). We support the three
// most common plot kinds — c:barChart, c:lineChart, c:pieChart — drawn with
// plain pdf-lib primitives on the page the converter already owns:
//   bar  → filled rects + axis/grid lines + category labels
//          (clustered side-by-side, stacked cumulative, horizontal for
//          c:barDir val="bar")
//   line → polyline (drawLine segments) + circle markers
//   pie  → filled wedges (arcs approximated with bézier segments — pdf-lib
//          has no arc primitive) + a right-hand legend
// All numbers come from the CACHED data Word writes into the part
// (c:numCache / c:strCache / *Lit variants) — never from an external source
// (offline-first, 100% client-side). Any other plot kind (c:areaChart,
// c:scatterChart, …) parses to null so the converter keeps its old skip
// behavior instead of drawing a fake.

import { rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { sanitizeForWinAnsi } from './winAnsi';

export interface ChartSeriesData {
  name: string;
  /** values aligned with the chart categories by c:pt idx; null = missing/invalid */
  values: (number | null)[];
}

export interface ParsedBarChart {
  kind: 'bar';
  direction: 'col' | 'bar';
  stacked: boolean;
  percentStacked: boolean;
  categories: string[];
  series: ChartSeriesData[];
}

export interface ParsedLineChart {
  kind: 'line';
  categories: string[];
  series: ChartSeriesData[];
}

export interface ParsedPieChart {
  kind: 'pie';
  slices: { label: string; value: number }[];
}

export type ParsedChart = ParsedBarChart | ParsedLineChart | ParsedPieChart;

/** Reserved extent box in page coords — y is the BOTTOM edge. */
export interface ChartRenderBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChartRenderFonts {
  regular: PDFFont;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function firstEl(scope: Element | Document, tag: string): Element | null {
  const el = scope.getElementsByTagName(tag)[0];
  return el ?? null;
}

interface RawSeries {
  name: string;
  cats: (string | null)[];
  vals: (number | null)[];
}

// c:strCache / c:numCache (and the c:strLit / c:numLit variants) share one
// shape: an optional c:ptCount plus sparse c:pt @idx entries with a c:v child.
function cachePoints(cache: Element): (string | null)[] {
  const ptCount = parseInt(firstEl(cache, 'c:ptCount')?.getAttribute('val') || '0', 10);
  // Bug-Hunt C9 — c:pt @idx used to grow the array unboundedly (`while (out.length
  // <= idx) out.push(null)`), so a crafted idx="99999999" allocated ~100M slots
  // on the main thread. Clamp to the part's own c:ptCount — itself capped, a
  // lying ptCount must not allocate either — and ignore points beyond it.
  const ceiling = Math.min(ptCount > 0 ? ptCount : 10000, 10000);
  const out: (string | null)[] = new Array(Math.max(0, ceiling)).fill(null);
  const pts = cache.getElementsByTagName('c:pt');
  for (let i = 0; i < pts.length; i++) {
    const idx = parseInt(pts[i].getAttribute('idx') || '-1', 10);
    const v = firstEl(pts[i], 'c:v');
    if (idx >= 0 && idx < ceiling && v) {
      out[idx] = v.textContent || '';
    }
  }
  return out;
}

function parseSeries(ser: Element): RawSeries {
  const tx = firstEl(ser, 'c:tx');
  const name = (tx ? firstEl(tx, 'c:v')?.textContent : '') || '';

  let cats: (string | null)[] = [];
  const catRef = firstEl(ser, 'c:cat');
  if (catRef) {
    // c:multiLvlStrRef (multi-level categories) is out of scope — such
    // series fall back to positional numbering in finishSeries().
    const strCache = firstEl(catRef, 'c:strCache') || firstEl(catRef, 'c:strLit');
    const numCache = firstEl(catRef, 'c:numCache') || firstEl(catRef, 'c:numLit');
    if (strCache) cats = cachePoints(strCache);
    else if (numCache) cats = cachePoints(numCache);
  }

  const vals: (number | null)[] = [];
  const valRef = firstEl(ser, 'c:val');
  if (valRef) {
    const numCache = firstEl(valRef, 'c:numCache') || firstEl(valRef, 'c:numLit');
    if (numCache) {
      for (const raw of cachePoints(numCache)) {
        const n = raw === null ? Number.NaN : parseFloat(raw);
        vals.push(Number.isFinite(n) ? n : null);
      }
    }
  }
  return { name, cats, vals };
}

function seriesOf(plot: Element): RawSeries[] {
  const out: RawSeries[] = [];
  const sers = plot.getElementsByTagName('c:ser');
  for (let i = 0; i < sers.length; i++) out.push(parseSeries(sers[i]));
  return out;
}

// Union of series categories (first non-empty wins), with positional number
// fallback when no cache carries labels; values padded/aligned by index.
function finishSeries(series: RawSeries[]): { categories: string[]; data: ChartSeriesData[] } {
  let categories: string[] = [];
  for (const s of series) {
    if (s.cats.some((c) => c !== null && c.trim() !== '')) {
      categories = s.cats.map((c, i) => (c && c.trim() !== '' ? c.trim() : String(i + 1)));
      break;
    }
  }
  if (categories.length === 0) {
    const n = series.reduce((acc, s) => Math.max(acc, s.vals.length), 0);
    categories = Array.from({ length: n }, (_, i) => String(i + 1));
  }
  const data = series.map((s) => ({
    name: s.name,
    values: Array.from({ length: categories.length }, (_, i) => s.vals[i] ?? null),
  }));
  return { categories, data };
}

/**
 * Parses a word/charts/chartN.xml part. Returns null for unsupported plot
 * kinds (the converter keeps its previous skip behavior — no fake charts).
 */
export function parseChartXml(chartXml: string): ParsedChart | null {
  const doc = new DOMParser().parseFromString(chartXml, 'application/xml');
  const plotArea = firstEl(doc, 'c:plotArea');
  if (!plotArea) return null;

  const barChart = firstEl(plotArea, 'c:barChart');
  if (barChart) {
    const dir = firstEl(barChart, 'c:barDir')?.getAttribute('val') || 'col';
    const grouping = firstEl(barChart, 'c:grouping')?.getAttribute('val') || 'clustered';
    const { categories, data } = finishSeries(seriesOf(barChart));
    if (categories.length === 0 || data.length === 0) return null;
    if (data.every((s) => s.values.every((v) => v === null))) return null;
    return {
      kind: 'bar',
      direction: dir === 'bar' ? 'bar' : 'col',
      stacked: grouping === 'stacked' || grouping === 'percentStacked',
      percentStacked: grouping === 'percentStacked',
      categories,
      series: data,
    };
  }

  const lineChart = firstEl(plotArea, 'c:lineChart');
  if (lineChart) {
    const { categories, data } = finishSeries(seriesOf(lineChart));
    if (categories.length === 0 || data.length === 0) return null;
    if (data.every((s) => s.values.every((v) => v === null))) return null;
    return { kind: 'line', categories, series: data };
  }

  const pieChart = firstEl(plotArea, 'c:pieChart');
  if (pieChart) {
    // a pie is single-series by definition — extra c:ser blocks are ignored
    const sers = pieChart.getElementsByTagName('c:ser');
    if (sers.length === 0) return null;
    const { categories, data } = finishSeries([parseSeries(sers[0])]);
    const slices = categories
      .map((label, i) => ({ label, value: data[0].values[i] ?? 0 }))
      .filter((s) => s.value > 0); // zero/negative slices have no wedge
    if (slices.length === 0) return null;
    return { kind: 'pie', slices };
  }

  return null; // unsupported plot kind
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const CHART_COLORS: RGB[] = [
  rgb(0.23, 0.51, 0.88),
  rgb(0.9, 0.45, 0.13),
  rgb(0.3, 0.69, 0.31),
  rgb(0.6, 0.35, 0.83),
  rgb(0.86, 0.28, 0.3),
  rgb(0.16, 0.63, 0.6),
  rgb(0.72, 0.53, 0.04),
  rgb(0.49, 0.18, 0.55),
];
const seriesColor = (i: number): RGB => CHART_COLORS[i % CHART_COLORS.length];
const AXIS_COLOR: RGB = rgb(0.3, 0.3, 0.3);
const GRID_COLOR: RGB = rgb(0.85, 0.85, 0.85);
const LABEL_COLOR: RGB = rgb(0.35, 0.35, 0.35);

function f2(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function fmtValue(n: number): string {
  return String(Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 100) / 100);
}

// Round the axis maximum up to a readable 1/2/2.5/5×10^k bucket.
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const base = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / base;
  const bucket = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return bucket * base;
}

/**
 * Truncates a label with a trailing "..." until it fits the given width.
 * Shared with docxSmartArt (which stacks labeled boxes the same way).
 */
export function fitTextToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (maxWidth <= 0 || font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > maxWidth) t = t.slice(0, -1);
  return `${t}...`;
}

function drawLabel(
  page: PDFPage,
  raw: string,
  x: number,
  y: number,
  size: number,
  font: PDFFont,
  color: RGB,
  maxWidth?: number,
): void {
  // chart labels are arbitrary user data — sanitize like every other run
  const text = sanitizeForWinAnsi(raw);
  if (!text.trim()) return;
  const fitted = maxWidth === undefined ? text : fitTextToWidth(text, font, size, maxWidth);
  page.drawText(fitted, { x, y, size, font, color });
}

function maxOf(series: ChartSeriesData[]): number {
  let m = 0;
  for (const s of series) for (const v of s.values) if (v !== null && v > m) m = v;
  return m;
}

// percentStacked: every category stacks to 100% of its own category total
function normalized(chart: ParsedBarChart): ChartSeriesData[] {
  return chart.series.map((s) => ({
    name: s.name,
    values: s.values.map((v, i) => {
      const total = chart.series.reduce((a, t) => a + (t.values[i] ?? 0), 0);
      return v === null || total <= 0 ? null : (v / total) * 100;
    }),
  }));
}

interface ColumnFrame {
  px0: number;
  px1: number;
  py0: number;
  py1: number;
  slot: number;
}

// Shared plot frame for vertical bars + lines: horizontal gridlines, y tick
// labels (0 / mid / max), darker axis lines on the left and bottom.
function drawColumnFrame(
  page: PDFPage,
  box: ChartRenderBox,
  fonts: ChartRenderFonts,
  yMax: number,
  nCats: number,
): ColumnFrame {
  const px0 = box.x + 42;
  const px1 = Math.max(px0 + 20, box.x + box.width - 6);
  const py1 = box.y + box.height - 10;
  const py0 = Math.min(py1 - 20, box.y + 18);

  const div = 4;
  for (let i = 0; i <= div; i++) {
    const gy = py0 + ((py1 - py0) * i) / div;
    page.drawLine({ start: { x: px0, y: gy }, end: { x: px1, y: gy }, thickness: 0.5, color: GRID_COLOR });
    if (i === 0 || i === div / 2 || i === div) {
      const label = fmtValue((yMax * i) / div);
      const w = fonts.regular.widthOfTextAtSize(label, 7);
      drawLabel(page, label, px0 - 4 - w, gy - 2.5, 7, fonts.regular, LABEL_COLOR);
    }
  }
  page.drawLine({ start: { x: px0, y: py0 }, end: { x: px1, y: py0 }, thickness: 1, color: AXIS_COLOR });
  page.drawLine({ start: { x: px0, y: py0 }, end: { x: px0, y: py1 }, thickness: 1, color: AXIS_COLOR });
  return { px0, px1, py0, py1, slot: (px1 - px0) / Math.max(1, nCats) };
}

function drawCategoryLabels(
  page: PDFPage,
  categories: string[],
  frame: ColumnFrame,
  labelY: number,
  fonts: ChartRenderFonts,
): void {
  for (let i = 0; i < categories.length; i++) {
    const cx = frame.px0 + frame.slot * (i + 0.5);
    const fitted = fitTextToWidth(sanitizeForWinAnsi(categories[i]), fonts.regular, 7, frame.slot - 4);
    const w = fonts.regular.widthOfTextAtSize(fitted, 7);
    drawLabel(page, fitted, cx - w / 2, labelY, 7, fonts.regular, LABEL_COLOR);
  }
}

// One top row of color swatches for multi-series plots — names truncate
// rather than wrap, and series that no longer fit share the axis colors.
function drawSeriesLegend(page: PDFPage, box: ChartRenderBox, names: string[], fonts: ChartRenderFonts): void {
  let lx = box.x + 6;
  const ly = box.y + box.height - 8;
  for (let i = 0; i < names.length; i++) {
    if (lx > box.x + box.width - 40) break;
    page.drawRectangle({ x: lx, y: ly - 1, width: 7, height: 7, color: seriesColor(i) });
    const label = fitTextToWidth(sanitizeForWinAnsi(names[i] || `Series ${i + 1}`), fonts.regular, 7, 80);
    page.drawText(label, { x: lx + 10, y: ly, size: 7, font: fonts.regular, color: LABEL_COLOR });
    lx += 10 + fonts.regular.widthOfTextAtSize(label, 7) + 12;
  }
}

function drawBarChart(page: PDFPage, chart: ParsedBarChart, box: ChartRenderBox, fonts: ChartRenderFonts): void {
  if (chart.direction === 'bar') {
    drawBarChartHorizontal(page, chart, box, fonts);
    return;
  }

  const series = chart.percentStacked ? normalized(chart) : chart.series;
  const yMax = chart.percentStacked ? 100 : niceMax(maxOf(series));
  const frame = drawColumnFrame(page, box, fonts, yMax, chart.categories.length);
  if (series.length > 1) {
    drawSeriesLegend(page, box, series.map((s) => s.name), fonts);
  }
  drawCategoryLabels(page, chart.categories, frame, box.y + 6, fonts);

  const plotH = frame.py1 - frame.py0;
  if (chart.stacked) {
    const barW = Math.min(frame.slot * 0.5, 36);
    for (let i = 0; i < chart.categories.length; i++) {
      let cum = 0;
      for (let s = 0; s < series.length; s++) {
        const v = series[s].values[i];
        if (v === null || v <= 0) continue; // negatives have no honest bar from a zero baseline
        const h = (v / yMax) * plotH;
        page.drawRectangle({
          x: frame.px0 + frame.slot * (i + 0.5) - barW / 2,
          y: frame.py0 + cum,
          width: Math.max(1, barW),
          height: h,
          color: seriesColor(s),
        });
        cum += h;
      }
    }
  } else {
    const barW = Math.min((frame.slot * 0.7) / Math.max(1, series.length), 36);
    for (let i = 0; i < chart.categories.length; i++) {
      const cx = frame.px0 + frame.slot * (i + 0.5);
      for (let s = 0; s < series.length; s++) {
        const v = series[s].values[i];
        if (v === null || v <= 0) continue;
        page.drawRectangle({
          x: cx - (barW * series.length) / 2 + s * barW,
          y: frame.py0,
          width: Math.max(1, barW - 1),
          height: (v / yMax) * plotH,
          color: seriesColor(s),
        });
      }
    }
  }
}

// c:barDir val="bar" — category axis vertical, value axis horizontal.
function drawBarChartHorizontal(page: PDFPage, chart: ParsedBarChart, box: ChartRenderBox, fonts: ChartRenderFonts): void {
  const series = chart.percentStacked ? normalized(chart) : chart.series;
  const px0 = box.x + 70; // room for category labels on the left
  const px1 = Math.max(px0 + 20, box.x + box.width - 10);
  const py1 = box.y + box.height - 10;
  const py0 = Math.min(py1 - 20, box.y + 20);
  const plotW = px1 - px0;
  const slotH = (py1 - py0) / Math.max(1, chart.categories.length);
  const yMax = chart.percentStacked ? 100 : niceMax(maxOf(series));

  const div = 4;
  for (let i = 0; i <= div; i++) {
    const gx = px0 + (plotW * i) / div;
    page.drawLine({ start: { x: gx, y: py0 }, end: { x: gx, y: py1 }, thickness: 0.5, color: GRID_COLOR });
    if (i === 0 || i === div / 2 || i === div) {
      const label = fmtValue((yMax * i) / div);
      const w = fonts.regular.widthOfTextAtSize(label, 7);
      drawLabel(page, label, gx - w / 2, py0 - 10, 7, fonts.regular, LABEL_COLOR);
    }
  }
  page.drawLine({ start: { x: px0, y: py0 }, end: { x: px1, y: py0 }, thickness: 1, color: AXIS_COLOR });
  page.drawLine({ start: { x: px0, y: py0 }, end: { x: px0, y: py1 }, thickness: 1, color: AXIS_COLOR });

  for (let i = 0; i < chart.categories.length; i++) {
    const cy = py1 - slotH * (i + 0.5);
    const fitted = fitTextToWidth(sanitizeForWinAnsi(chart.categories[i]), fonts.regular, 7, 60);
    const w = fonts.regular.widthOfTextAtSize(fitted, 7);
    drawLabel(page, fitted, px0 - 5 - w, cy - 2.5, 7, fonts.regular, LABEL_COLOR);
  }

  if (chart.stacked) {
    const barH = Math.min(slotH * 0.5, 22);
    for (let i = 0; i < chart.categories.length; i++) {
      const cy = py1 - slotH * (i + 0.5);
      let cum = 0;
      for (let s = 0; s < series.length; s++) {
        const v = series[s].values[i];
        if (v === null || v <= 0) continue;
        const w = (v / yMax) * plotW;
        page.drawRectangle({ x: px0 + cum, y: cy - barH / 2, width: w, height: Math.max(1, barH), color: seriesColor(s) });
        cum += w;
      }
    }
  } else {
    const barH = Math.min((slotH * 0.6) / Math.max(1, series.length), 22);
    for (let i = 0; i < chart.categories.length; i++) {
      const cy = py1 - slotH * (i + 0.5);
      for (let s = 0; s < series.length; s++) {
        const v = series[s].values[i];
        if (v === null || v <= 0) continue;
        page.drawRectangle({
          x: px0,
          y: cy - (barH * series.length) / 2 + s * barH,
          width: (v / yMax) * plotW,
          height: Math.max(1, barH - 1),
          color: seriesColor(s),
        });
      }
    }
  }
}

function drawLineChart(page: PDFPage, chart: ParsedLineChart, box: ChartRenderBox, fonts: ChartRenderFonts): void {
  const yMax = niceMax(maxOf(chart.series));
  const frame = drawColumnFrame(page, box, fonts, yMax, chart.categories.length);
  if (chart.series.length > 1) {
    drawSeriesLegend(page, box, chart.series.map((s) => s.name), fonts);
  }
  drawCategoryLabels(page, chart.categories, frame, box.y + 6, fonts);

  const plotH = frame.py1 - frame.py0;
  for (let s = 0; s < chart.series.length; s++) {
    const ser = chart.series[s];
    const col = seriesColor(s);
    let prev: { x: number; y: number } | null = null;
    for (let i = 0; i < chart.categories.length; i++) {
      const v = ser.values[i];
      if (v === null) {
        prev = null; // gap in the data — break the polyline honestly
        continue;
      }
      const pt = { x: frame.px0 + frame.slot * (i + 0.5), y: frame.py0 + (v / yMax) * plotH };
      if (prev) page.drawLine({ start: prev, end: pt, thickness: 1.5, color: col });
      page.drawCircle({ x: pt.x, y: pt.y, size: 1.8, color: col });
      prev = pt;
    }
  }
}

// Closed wedge: M center → L arc-start → bézier arc segments → Z (back to
// center). Local coords are SVG-style y-DOWN (pdf-lib maps them with a
// 1 0 0 -1 cm flip), so a math point (cos a, sin a) is emitted as
// (cos a, -sin a) and angles run clockwise on the page.
function wedgePath(radius: number, a0: number, a1: number): string {
  let d = `M 0 0 L ${f2(radius * Math.cos(a0))} ${f2(-radius * Math.sin(a0))}`;
  // each bézier segment covers ≤ 90° (kappa tangent handles stay accurate)
  const segs = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2)));
  const step = (a1 - a0) / segs;
  for (let i = 0; i < segs; i++) {
    const sa = a0 + step * i;
    const sb = sa + step;
    const k = (4 / 3) * Math.tan((sb - sa) / 4);
    const c1x = radius * (Math.cos(sa) - k * Math.sin(sa));
    const c1y = radius * (Math.sin(sa) + k * Math.cos(sa));
    const c2x = radius * (Math.cos(sb) + k * Math.sin(sb));
    const c2y = radius * (Math.sin(sb) - k * Math.cos(sb));
    d += ` C ${f2(c1x)} ${f2(-c1y)} ${f2(c2x)} ${f2(-c2y)} ${f2(radius * Math.cos(sb))} ${f2(-radius * Math.sin(sb))}`;
  }
  return `${d} Z`;
}

function drawPieChart(page: PDFPage, chart: ParsedPieChart, box: ChartRenderBox, fonts: ChartRenderFonts): void {
  const total = chart.slices.reduce((a, s) => a + s.value, 0);
  if (total <= 0) return;

  const legendW = Math.min(100, Math.max(50, box.width * 0.4));
  const cxArea = Math.max(60, box.width - legendW);
  const cx = box.x + cxArea / 2;
  const cy = box.y + box.height / 2;
  const r = Math.max(10, Math.min(cxArea, box.height) / 2 - 6);

  let angle = Math.PI / 2; // start at 12 o'clock, sweep clockwise
  for (let i = 0; i < chart.slices.length; i++) {
    const sweep = (chart.slices[i].value / total) * Math.PI * 2;
    page.drawSvgPath(wedgePath(r, angle, angle - sweep), {
      x: cx,
      y: cy,
      color: seriesColor(i),
      borderColor: rgb(1, 1, 1),
      borderWidth: 0.5,
    });
    angle -= sweep;
  }

  // right-hand legend: swatch + "label (pct%)", truncated to the column
  const legendX = box.x + box.width - legendW + 4;
  let ly = box.y + box.height - 10;
  for (let i = 0; i < chart.slices.length; i++) {
    const pct = Math.round((chart.slices[i].value / total) * 100);
    // Bug-Hunt C1 — the raw category label went into fitTextToWidth, whose
    // widthOfTextAtSize throws "WinAnsi cannot encode …" for non-Latin text
    // and took down the whole DOCX→PDF conversion. Sanitize BEFORE measuring
    // (drawLabel sanitizes again below — harmless idempotence, same as the
    // category/legend labels above).
    const label = fitTextToWidth(sanitizeForWinAnsi(`${chart.slices[i].label} (${pct}%)`), fonts.regular, 7, legendW - 16);
    page.drawRectangle({ x: legendX, y: ly - 1, width: 7, height: 7, color: seriesColor(i) });
    drawLabel(page, label, legendX + 10, ly, 7, fonts.regular, LABEL_COLOR);
    ly -= 12;
    if (ly < box.y + 4 && i < chart.slices.length - 1) {
      drawLabel(page, `+${chart.slices.length - i - 1} more`, legendX, ly, 7, fonts.regular, LABEL_COLOR);
      break;
    }
  }
}

/**
 * Draws a parsed chart into the reserved extent box using plain pdf-lib
 * primitives on the given page (no images, no new dependencies).
 */
export function drawChartVector(page: PDFPage, chart: ParsedChart, box: ChartRenderBox, fonts: ChartRenderFonts): void {
  switch (chart.kind) {
    case 'bar':
      drawBarChart(page, chart, box, fonts);
      break;
    case 'line':
      drawLineChart(page, chart, box, fonts);
      break;
    case 'pie':
      drawPieChart(page, chart, box, fonts);
      break;
  }
}
