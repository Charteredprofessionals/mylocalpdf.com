// pdfExporter — lossless PDF mutation pipeline. Spec: docs/ARCHITECTURE.md §3
// 1. Base PDF loaded into memory  2. pages rebuilt in current order (deleted/
// inserted/reordered respected)  3. rotation set  4. annotations drawn in
// z-order (whiteout, shapes, pen, images, text)  5. real AcroForm widgets,
// link annots, Bates, watermark injected  6. saved as Uint8Array.

import {
  PDFDocument,
  StandardFonts,
  PDFName,
  PDFString,
  degrees,
  rgb,
  LineCapStyle,
  type PDFFont,
  type PDFPage,
  type PDFForm,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { ERROR_CODES, PdfEditError, wrapError } from './errors';
import { logAction } from './audit';
import { isSafeLinkUrl } from './sanitize';
import { applyTrueRedaction, setLastRedactStats, type RedactRect } from './redact';
import { stylizeInk } from './ink';
import {
  displayPointToUser,
  displayRectToUser,
  effectiveDims,
  hexToRgb01,
  wrapText,
} from './geometry';
import {
  FONT_FAMILY_PDF,
  FONT_FAMILY_TTF,
  STAMP_PRESET_MAP,
  type AnyAnnotation,
  type BatesNumberConfig,
  type FontFamilyKey,
  type HeaderFooterConfig,
  type PageInfo,
  type Rotation,
  type WatermarkConfig,
} from '@/state/types';

type FontCache = Map<string, PDFFont>;

// TTF bytes cache — each /fonts/*.ttf is fetched at most once per session.
const ttfBytesCache = new Map<string, ArrayBuffer>();

async function fetchTtf(file: string): Promise<ArrayBuffer> {
  const hit = ttfBytesCache.get(file);
  if (hit) return hit;
  const res = await fetch(`/fonts/${file}`);
  if (!res.ok) throw new Error(`font asset missing: /fonts/${file} (${res.status})`);
  const buf = await res.arrayBuffer();
  ttfBytesCache.set(file, buf);
  return buf;
}

function sanitizeForStandardFont(text: string): string {
  // Standard-14 fonts are WinAnsi; drop anything outside Latin-1 to avoid
  // pdf-lib encode errors (CJK etc.) instead of failing the whole export.
  return text.replace(/[^\u0000-\u00ff\n\r\t]/g, '?');
}

/**
 * pdf-lib cannot DECRYPT encrypted sources. Loading with ignoreEncryption:true
 * copies still-encrypted streams into an unencrypted container, producing a
 * PDF that opens but whose pages render empty (silent data corruption).
 * Guard every mutation entry point and fail loudly instead.
 */
function assertNotEncrypted(doc: PDFDocument, ctx: string): void {
  if (doc.isEncrypted) {
    throw new PdfEditError(
      ERROR_CODES.EXPORT_FAILED,
      `${ctx}: source PDF is still encrypted — open it with its password, then use Protect → “Rebuild decrypted copy” to get an unencrypted copy before saving/merging/splitting`,
    );
  }
}

async function getFont(
  cache: FontCache,
  doc: PDFDocument,
  family: FontFamilyKey,
  bold: boolean,
  italic: boolean,
): Promise<PDFFont> {
  const variant = bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'regular';

  // Named families embed their metric-compatible TrueType face (public/fonts/)
  // so exported text matches the canvas preview 1:1 — Standard-14 only covers
  // Helvetica/Times/Courier shapes. Subset keeps output PDFs small.
  const ttf = FONT_FAMILY_TTF[family]?.[variant];
  const cacheKey = ttf ? `ttf:${ttf}` : FONT_FAMILY_PDF[family][variant];
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const font = ttf
    ? await doc.embedFont(await fetchTtf(ttf), { subset: true })
    : await doc.embedFont(FONT_FAMILY_PDF[family][variant] as StandardFonts);
  cache.set(cacheKey, font);
  return font;
}

function colorOf(hex: string) {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
}

/** Anchor point + rotation for drawing an image that displays at (xd,yd,wd,hd). */
function imageDrawParams(
  xd: number, yd: number, wd: number, hd: number,
  W: number, H: number, rot: Rotation,
): { x: number; y: number; rotate: number } {
  switch (rot) {
    case 90: return { x: yd + hd, y: xd, rotate: 90 };
    case 180: return { x: W - xd, y: H - yd, rotate: 180 };
    case 270: return { x: W - yd - hd, y: H - xd, rotate: 270 };
    default: return { x: xd, y: H - yd - hd, rotate: 0 };
  }
}

function batesPosition(
  position: BatesNumberConfig['position'],
  We: number, He: number, textWidth: number, fontSize: number, margin = 24,
): { xd: number; yd: number } {
  const baseline = fontSize * 0.8;
  const top = margin + baseline;
  const bottom = He - margin;
  switch (position) {
    case 'top-left': return { xd: margin, yd: top };
    case 'top-center': return { xd: (We - textWidth) / 2, yd: top };
    case 'top-right': return { xd: We - margin - textWidth, yd: top };
    case 'bottom-left': return { xd: margin, yd: bottom };
    case 'bottom-center': return { xd: (We - textWidth) / 2, yd: bottom };
    case 'bottom-right': return { xd: We - margin - textWidth, yd: bottom };
  }
}

async function drawAnnotation(
  doc: PDFDocument,
  page: PDFPage,
  pageInfo: PageInfo,
  ann: AnyAnnotation,
  fonts: FontCache,
  form: PDFForm,
  usedFieldNames: Set<string>,
): Promise<void> {
  const W = pageInfo.width;
  const H = pageInfo.height;
  const rot = pageInfo.rotation;

  switch (ann.type) {
    case 'whiteout': {
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      const fill = ann.fill ? colorOf(ann.fill) : rgb(1, 1, 1);
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
        color: fill,
      });
      break;
    }
    case 'shape': {
      const opacity = ann.opacity ?? 1;
      const dash = ann.dashed ? [6, 4] : undefined; // Drawboard dashed-border toggle
      if (ann.shape === 'polyline' || ann.shape === 'polygon') {
        // vertex shapes: one line per edge (rotation-safe at every angle)
        const pts = ann.points ?? [];
        const mapped = pts.map((q) => displayPointToUser(q.x, q.y, W, H, rot));
        const segs = ann.shape === 'polygon' && mapped.length > 2 ? [...mapped, mapped[0]] : mapped;
        for (let i = 1; i < segs.length; i++) {
          page.drawLine({
            start: segs[i - 1], end: segs[i],
            thickness: ann.strokeWidth, color: colorOf(ann.strokeColor),
            opacity, lineCap: LineCapStyle.Round, dashArray: dash,
          });
        }
        // fill via SVG path (display deltas are already y-down like SVG).
        // Verified against pdf.js for rot 0; rotated pages keep the border
        // (honest limit — fill mapping through /Rotate is ambiguous).
        if (ann.shape === 'polygon' && ann.fillColor !== 'transparent' && rot === 0 && pts.length > 2) {
          const minX = Math.min(...pts.map((q) => q.x));
          const minY = Math.min(...pts.map((q) => q.y));
          const anchor = displayPointToUser(minX, minY, W, H, rot);
          const dPath =
            pts.map((q, i) => `${i === 0 ? 'M' : 'L'} ${q.x - minX} ${q.y - minY}`).join(' ') + ' Z';
          page.drawSvgPath(dPath, {
            x: anchor.x, y: anchor.y,
            color: colorOf(ann.fillColor), opacity,
          });
        }
        break;
      }
      if (ann.shape === 'rectangle') {
        const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
        page.drawRectangle({
          x: r.x, y: r.y, width: r.width, height: r.height,
          rotate: degrees(r.rotate),
          color: ann.fillColor !== 'transparent' ? colorOf(ann.fillColor) : undefined,
          opacity,
          borderColor: ann.strokeWidth > 0 ? colorOf(ann.strokeColor) : undefined,
          borderWidth: ann.strokeWidth > 0 ? ann.strokeWidth : undefined,
          borderOpacity: opacity,
          borderDashArray: dash,
        });
      } else if (ann.shape === 'ellipse') {
        const cx = ann.x + ann.width / 2;
        const cy = ann.y + ann.height / 2;
        const c = displayPointToUser(cx, cy, W, H, rot);
        const swap = rot === 90 || rot === 270;
        page.drawEllipse({
          x: c.x, y: c.y,
          xScale: (swap ? ann.height : ann.width) / 2,
          yScale: (swap ? ann.width : ann.height) / 2,
          color: ann.fillColor !== 'transparent' ? colorOf(ann.fillColor) : undefined,
          opacity,
          borderColor: ann.strokeWidth > 0 ? colorOf(ann.strokeColor) : undefined,
          borderWidth: ann.strokeWidth > 0 ? ann.strokeWidth : undefined,
          borderOpacity: opacity,
          borderDashArray: dash,
        });
      } else {
        // line / arrow — endpoints mapped through the point transform
        const p1 = displayPointToUser(ann.x, ann.y, W, H, rot);
        const p2 = displayPointToUser(ann.x + ann.width, ann.y + ann.height, W, H, rot);
        page.drawLine({
          start: { x: p1.x, y: p1.y }, end: { x: p2.x, y: p2.y },
          thickness: ann.strokeWidth, color: colorOf(ann.strokeColor),
          opacity, lineCap: LineCapStyle.Round, dashArray: dash,
        });
        if (ann.shape === 'arrow') {
          const angle = Math.atan2(ann.height, ann.width); // display space, y-down
          const headLen = Math.max(12, ann.strokeWidth * 4);
          const spread = Math.PI / 7;
          for (const a of [angle + Math.PI - spread, angle + Math.PI + spread]) {
            const hx = ann.x + ann.width + headLen * Math.cos(a);
            const hy = ann.y + ann.height + headLen * Math.sin(a);
            const hp = displayPointToUser(hx, hy, W, H, rot);
            page.drawLine({
              start: { x: p2.x, y: p2.y }, end: { x: hp.x, y: hp.y },
              thickness: ann.strokeWidth, color: colorOf(ann.strokeColor),
              opacity, lineCap: LineCapStyle.Round, dashArray: dash,
            });
          }
        }
      }
      break;
    }
    case 'draw': {
      const isHighlight = ann.tool === 'highlight';
      const opacity = isHighlight ? 0.35 : 1;
      // Identical stylizeInk pass as the canvas renderer (engine/ink.ts) —
      // dashed strokes export as dash runs, wavy as the sine polyline, so the
      // exported vector geometry matches the on-screen preview 1:1.
      const styl = stylizeInk(ann.points, ann.style, ann.strokeWidth);
      const drawSeg = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const ua = displayPointToUser(a.x, a.y, W, H, rot);
        const ub = displayPointToUser(b.x, b.y, W, H, rot);
        page.drawLine({
          start: { x: ua.x, y: ua.y }, end: { x: ub.x, y: ub.y },
          thickness: ann.strokeWidth, color: colorOf(ann.color), opacity,
          lineCap: LineCapStyle.Round,
        });
      };
      for (let i = 1; i < styl.polyline.length; i++) drawSeg(styl.polyline[i - 1], styl.polyline[i]);
      for (const [a, b] of styl.segments) drawSeg(a, b);
      if (styl.polyline.length === 1 && styl.segments.length === 0) {
        // single-point dot (tap with the pen tool)
        drawSeg(styl.polyline[0], styl.polyline[0]);
      }
      break;
    }
    case 'markup': {
      // Snapped bars (one per text line) or the legacy single drag bar —
      // underline = bottom edge, strike = vertical center, squiggle = sine
      // wave sampled into short segments, highlight = translucent fill.
      const bars = ann.lines ?? [{ x: ann.x, y: ann.y, width: ann.width, height: Math.max(ann.height, 2) }];
      for (const b of bars) {
        if (ann.style === 'highlight') {
          const r = displayRectToUser(b.x, b.y, b.width, b.height, W, H, rot);
          page.drawRectangle({
            x: r.x, y: r.y, width: r.width, height: r.height,
            rotate: degrees(r.rotate),
            color: colorOf(ann.color), opacity: 0.35,
          });
          continue;
        }
        if (ann.style === 'squiggle') {
          const amp = Math.max(1.6, ann.thickness * 1.3);
          const wl = Math.max(5, ann.thickness * 3);
          const yLine = b.y + b.height - ann.thickness / 2;
          const steps = Math.max(8, Math.round(b.width / (wl / 8)));
          let prev = displayPointToUser(b.x, yLine, W, H, rot);
          for (let i = 1; i <= steps; i++) {
            const fx = b.x + (b.width * i) / steps;
            const fy = yLine - amp * Math.sin((2 * Math.PI * (fx - b.x)) / wl);
            const u = displayPointToUser(fx, fy, W, H, rot);
            page.drawLine({
              start: prev, end: u,
              thickness: ann.thickness, color: colorOf(ann.color), opacity: 0.85,
              lineCap: LineCapStyle.Round,
            });
            prev = u;
          }
          continue;
        }
        const yLine = ann.style === 'underline' ? b.y + b.height : b.y + b.height / 2;
        const p1 = displayPointToUser(b.x, yLine, W, H, rot);
        const p2 = displayPointToUser(b.x + b.width, yLine, W, H, rot);
        page.drawLine({
          start: { x: p1.x, y: p1.y }, end: { x: p2.x, y: p2.y },
          thickness: ann.thickness, color: colorOf(ann.color), opacity: 0.85,
          lineCap: LineCapStyle.Round,
        });
      }
      break;
    }
    case 'image':
    case 'signature': {
      const dataUrl = ann.dataUrl;
      const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = ann.mimeType === 'image/jpeg'
        ? await doc.embedJpg(bytes)
        : await doc.embedPng(bytes);
      const p = imageDrawParams(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      page.drawImage(img, {
        x: p.x, y: p.y, width: ann.width, height: ann.height,
        rotate: degrees(p.rotate),
      });
      break;
    }
    case 'text': {
      const font = await getFont(fonts, doc, ann.fontFamily, ann.bold, ann.italic);
      const lines = wrapText(sanitizeForStandardFont(ann.text), ann.width,
        (t, s) => font.widthOfTextAtSize(t, s), ann.fontSize);
      const lineHeight = ann.fontSize * 1.25;
      lines.forEach((line, i) => {
        if (!line.trim()) return;
        const lw = font.widthOfTextAtSize(line, ann.fontSize);
        const xd = ann.align === 'left' ? ann.x + 2
          : ann.align === 'center' ? ann.x + (ann.width - lw) / 2
            : ann.x + ann.width - lw - 2;
        const yd = ann.y + ann.fontSize * 0.85 + i * lineHeight;
        const p = displayPointToUser(xd, yd, W, H, rot);
        const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
        page.drawText(line, {
          x: p.x, y: p.y, size: ann.fontSize, font,
          color: colorOf(ann.color), rotate: degrees(r.rotate),
        });
      });
      break;
    }
    case 'sticky': {
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height, rotate: degrees(r.rotate),
        color: colorOf(ann.color), opacity: 0.92,
        borderColor: colorOf('#d4a72c'), borderWidth: 0.75,
      });
      const font = await getFont(fonts, doc, 'inter', false, false);
      const lines = wrapText(sanitizeForStandardFont(ann.text), ann.width - 12,
        (t, s) => font.widthOfTextAtSize(t, s), 10);
      lines.slice(0, Math.floor(ann.height / 13)).forEach((line, i) => {
        const p = displayPointToUser(ann.x + 6, ann.y + 14 + i * 13, W, H, rot);
        page.drawText(line, { x: p.x, y: p.y, size: 10, font, color: rgb(0.2, 0.15, 0), rotate: degrees(r.rotate) });
      });
      break;
    }
    case 'stamp': {
      // Drawboard dynamic stamp — badge rect + bold label + optional date
      // line (the date was frozen at insert time, not recomputed here).
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      const label = STAMP_PRESET_MAP[ann.preset]?.label ?? ann.preset.toUpperCase();
      const font = await getFont(fonts, doc, 'inter', true, false); // Helvetica-Bold class
      const lw = 2;
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
        rotate: degrees(r.rotate),
        color: colorOf(ann.bg),
        borderColor: colorOf(ann.color),
        borderWidth: lw,
        borderOpacity: 1,
      });
      const labelSize = ann.fontSize;
      const dateSize = Math.max(6, ann.fontSize * 0.55);
      const twoLines = ann.includeDate;
      const blockH = twoLines ? labelSize * 1.15 + dateSize * 1.35 : labelSize * 1.15;
      const labelW = font.widthOfTextAtSize(label, labelSize);
      const lx = ann.x + (ann.width - labelW) / 2;
      const ly = twoLines
        ? ann.y + (ann.height - blockH) / 2 + dateSize * 1.35 + (labelSize * 1.15 - labelSize * 0.8) - labelSize * 0.2
        : ann.y + (ann.height - labelSize * 0.8) / 2;
      const lp = displayPointToUser(lx, ly, W, H, rot);
      page.drawText(label, {
        x: lp.x, y: lp.y, size: labelSize, font,
        color: colorOf(ann.color), rotate: degrees(r.rotate),
      });
      if (twoLines) {
        const dateW = font.widthOfTextAtSize(ann.dateText, dateSize);
        const dx = ann.x + (ann.width - dateW) / 2;
        const dy = ly + labelSize * 0.95 + dateSize * 0.45;
        const dp = displayPointToUser(dx, dy, W, H, rot);
        page.drawText(ann.dateText, {
          x: dp.x, y: dp.y, size: dateSize, font,
          color: colorOf(ann.color), opacity: 0.85, rotate: degrees(r.rotate),
        });
      }
      break;
    }
    case 'callout': {
      // box → knee → tip leader with arrowhead + wrapped text in the box
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
        rotate: degrees(r.rotate),
        color: colorOf(ann.fillColor),
        borderColor: colorOf(ann.strokeColor),
        borderWidth: ann.borderWidth,
      });
      const lw = Math.max(1, ann.borderWidth);
      const drawLeaderSeg = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const ua = displayPointToUser(a.x, a.y, W, H, rot);
        const ub = displayPointToUser(b.x, b.y, W, H, rot);
        page.drawLine({
          start: { x: ua.x, y: ua.y }, end: { x: ub.x, y: ub.y },
          thickness: lw, color: colorOf(ann.strokeColor), lineCap: LineCapStyle.Round,
        });
      };
      // leader anchors on the box perimeter point nearest the knee
      const ax = Math.max(ann.x, Math.min(ann.kneeX, ann.x + ann.width));
      const ay = Math.max(ann.y, Math.min(ann.kneeY, ann.y + ann.height));
      drawLeaderSeg({ x: ax, y: ay }, { x: ann.kneeX, y: ann.kneeY });
      drawLeaderSeg({ x: ann.kneeX, y: ann.kneeY }, { x: ann.tipX, y: ann.tipY });
      const angle = Math.atan2(ann.tipY - ann.kneeY, ann.tipX - ann.kneeX); // display space
      const headLen = Math.max(9, lw * 4);
      const spread = Math.PI / 7;
      for (const a of [angle + Math.PI - spread, angle + Math.PI + spread]) {
        drawLeaderSeg(
          { x: ann.tipX, y: ann.tipY },
          { x: ann.tipX + headLen * Math.cos(a), y: ann.tipY + headLen * Math.sin(a) },
        );
      }
      if (ann.text.trim()) {
        const font = await getFont(fonts, doc, 'inter', false, false);
        const lines = wrapText(sanitizeForStandardFont(ann.text), ann.width - 8,
          (t, s) => font.widthOfTextAtSize(t, s), ann.fontSize);
        const maxLines = Math.max(1, Math.floor((ann.height - 6) / (ann.fontSize * 1.25)));
        lines.slice(0, maxLines).forEach((line, i) => {
          const xd = ann.x + 4;
          const yd = ann.y + ann.fontSize * 0.95 + i * ann.fontSize * 1.25;
          const p = displayPointToUser(xd, yd, W, H, rot);
          page.drawText(line, {
            x: p.x, y: p.y, size: ann.fontSize, font,
            color: colorOf(ann.textColor), rotate: degrees(r.rotate),
          });
        });
      }
      break;
    }
    case 'formfield': {
      let name = ann.name || 'field';
      let n = 1;
      while (usedFieldNames.has(name)) name = `${ann.name || 'field'}_${n++}`;
      usedFieldNames.add(name);
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      const helv = await getFont(fonts, doc, 'inter', false, false);
      const widgetOpts = {
        x: r.x, y: r.y, width: r.width, height: r.height,
        font: helv, textColor: colorOf(ann.color),
        borderColor: rgb(0.55, 0.57, 0.6), borderWidth: 1,
        backgroundColor: rgb(1, 1, 1),
      };
      if (ann.fieldType === 'text') {
        const field = form.createTextField(name);
        field.setText(sanitizeForStandardFont(String(ann.value ?? '')));
        field.setFontSize(ann.fontSize);
        field.addToPage(page, widgetOpts);
      } else if (ann.fieldType === 'checkbox') {
        const field = form.createCheckBox(name);
        field.addToPage(page, { x: r.x, y: r.y, width: r.width, height: r.height });
        if (ann.value === true) field.check();
      } else {
        const field = form.createDropdown(name);
        const opts = ann.options?.length ? ann.options : ['Option 1'];
        field.addOptions(opts.map((o) => sanitizeForStandardFont(o)));
        const v = String(ann.value ?? '');
        if (opts.includes(v)) field.select(v);
        field.addToPage(page, widgetOpts);
      }
      // Orient the widget with the page rotation (position is already mapped)
      if (rot !== 0) {
        try {
          const formField = form.getField(name);
          const widgets = (formField as { acroField?: { getWidgets?: () => Array<{ dict: { set: (k: PDFName, v: unknown) => void } }> } }).acroField?.getWidgets?.();
          widgets?.forEach((w) => {
            w.dict.set(PDFName.of('Rotate'), doc.context.obj(rot));
          });
        } catch {
          // widget orientation best-effort
        }
      }
      break;
    }
    case 'link': {
      // URI allowlist: only http(s)/mailto are written into the output PDF —
      // blocks javascript:/data:/file: URIs injected via tampered sessions.
      if (!isSafeLinkUrl(ann.url)) break;
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot);
      const annot = doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [r.x, r.y, r.x + r.width, r.y + r.height],
        Border: [0, 0, 0],
        F: 4,
        A: { Type: 'Action', S: 'URI', URI: PDFString.of(ann.url.trim()) },
      });
      const ref = doc.context.register(annot);
      page.node.addAnnot(ref);
      break;
    }
  }
}

export interface ExportInput {
  fileName: string;
  sourceBytes: Uint8Array | null;
  pages: PageInfo[];
  annotations: AnyAnnotation[];
  bates?: BatesNumberConfig;
  watermark?: WatermarkConfig;
  headerFooter?: HeaderFooterConfig;
  flattenForms?: boolean;
}

/** Apply the page's display-space crop as a /CropBox in user space. */
function applyCropBox(page: PDFPage, p: PageInfo): void {
  if (!p.crop) return;
  const r = displayRectToUser(p.crop.x, p.crop.y, p.crop.width, p.crop.height, p.width, p.height, p.rotation);
  page.setCropBox(r.x, r.y, r.width, r.height);
}

/**
 * Redaction rects per final page index — whiteout boxes flagged `redact` are
 * true redactions (content REMOVED on export), plain whiteout boxes are
 * visual covers only. Rects are converted to unrotated user space with the
 * exact same mapping the cover rectangles are drawn with, so surgery and
 * cover always agree.
 */
function collectRedactRects(pages: PageInfo[], annotations: AnyAnnotation[]): Map<number, RedactRect[]> {
  const map = new Map<number, RedactRect[]>();
  pages.forEach((p, i) => {
    const rects: RedactRect[] = [];
    for (const a of annotations) {
      if (a.pageIndex !== i || a.type !== 'whiteout' || !a.redact) continue;
      const r = displayRectToUser(a.x, a.y, a.width, a.height, p.width, p.height, p.rotation);
      rects.push({ x: r.x, y: r.y, w: r.width, h: r.height });
    }
    if (rects.length) map.set(i, rects);
  });
  return map;
}

/** Replace Sejda-style tokens in header/footer text. */
function expandTokens(
  text: string,
  pageNumber: number,
  totalPages: number,
  fileName: string,
): string {
  return text
    .replace(/\{\{page\}\}/gi, String(pageNumber))
    .replace(/\{\{pages\}\}/gi, String(totalPages))
    .replace(/\{\{date\}\}/gi, new Date().toLocaleDateString())
    .replace(/\{\{file\}\}/gi, fileName.replace(/\.pdf$/i, ''));
}

async function drawHeaderFooter(
  doc: PDFDocument,
  pages: PageInfo[],
  config: HeaderFooterConfig,
  fileName: string,
  fonts: FontCache,
): Promise<void> {
  const font = await getFont(fonts, doc, 'inter', false, false);
  const from = Math.max(1, config.startPage);
  const to = Math.min(pages.length, config.endPage || pages.length);
  for (let i = from - 1; i < to; i++) {
    const p = pages[i];
    const We = effectiveDims(p.width, p.height, p.rotation).width;
    const He = effectiveDims(p.width, p.height, p.rotation).height;
    const parts: Array<{ text: string; align: 'left' | 'center' | 'right' }> = [
      { text: expandTokens(config.left, i + 1, pages.length, fileName), align: 'left' },
      { text: expandTokens(config.center, i + 1, pages.length, fileName), align: 'center' },
      { text: expandTokens(config.right, i + 1, pages.length, fileName), align: 'right' },
    ];
    const bands = config.band === 'both' ? ['top', 'bottom'] : [config.band];
    for (const band of bands) {
      for (const part of parts) {
        const text = sanitizeForStandardFont(part.text);
        if (!text.trim()) continue;
        const tw = font.widthOfTextAtSize(text, config.fontSize);
        const pos = batesPosition(
          band === 'top'
            ? (part.align === 'left' ? 'top-left' : part.align === 'center' ? 'top-center' : 'top-right')
            : (part.align === 'left' ? 'bottom-left' : part.align === 'center' ? 'bottom-center' : 'bottom-right'),
          We, He, tw, config.fontSize, config.margin,
        );
        const pt = displayPointToUser(pos.xd, pos.yd, p.width, p.height, p.rotation);
        doc.getPage(i).drawText(text, {
          x: pt.x, y: pt.y, size: config.fontSize, font,
          color: colorOf(config.color), rotate: degrees(p.rotation),
        });
      }
    }
  }
}

export async function exportModifiedPdf(input: ExportInput): Promise<Uint8Array> {
  try {
    const { sourceBytes, pages, annotations, bates, watermark, headerFooter } = input;
    let doc: PDFDocument;
    const sourceForCopy = sourceBytes
      ? await PDFDocument.load(sourceBytes, { ignoreEncryption: true })
      : null;
    if (sourceForCopy) assertNotEncrypted(sourceForCopy, 'export');

    if (sourceForCopy) {
      doc = sourceForCopy; // mutate in place — preserves everything untouched
    } else {
      doc = await PDFDocument.create();
    }

    if (!sourceForCopy) {
      // Blank document: create exactly pages.length blank pages
      for (const p of pages) {
        const page = doc.addPage([p.width, p.height]);
        page.setRotation(degrees(p.rotation));
        applyCropBox(page, p);
      }
    } else {
      // Rebuild page sequence: remove pages no longer present, reorder, rotate.
      // pdf-lib keeps a flat page list; easiest lossless approach: build target
      // list of original indices (null = blank inserted page).
      const original = await PDFDocument.load(sourceBytes!, { ignoreEncryption: true });
      const target = await PDFDocument.create();
      const copiedIndices = new Map<number, number>(); // originalIndex -> target page idx
      for (const p of pages) {
        if (p.isBlank || p.originalIndex < 0 || p.originalIndex >= original.getPageCount()) {
          const page = target.addPage([p.width, p.height]);
          page.setRotation(degrees(p.rotation));
          applyCropBox(page, p);
          continue;
        }
        const [copied] = await target.copyPages(original, [p.originalIndex]);
        const extra = ((p.rotation - p.baseRotation + 360) % 360) as Rotation;
        copied.setRotation(degrees(extra === 0 ? p.baseRotation : p.baseRotation + extra));
        applyCropBox(copied, p);
        copiedIndices.set(p.originalIndex, target.getPageCount());
        target.addPage(copied);
      }
      doc = target;
    }

    // Form must come from the FINAL doc — widgets register in its context and
    // attach to its pages (fixes latent cross-document reference bug).
    doc.registerFontkit(fontkit); // required for custom-TTF embedding (named families)
    const fonts: FontCache = new Map();
    const form = doc.getForm();
    const usedFieldNames = new Set<string>();

    // Draw annotations per final page
    for (let i = 0; i < pages.length; i++) {
      const pageInfo = pages[i];
      const page = doc.getPage(i);
      const pageAnns = annotations.filter((a) => a.pageIndex === i);
      for (const ann of pageAnns) {
        await drawAnnotation(doc, page, pageInfo, ann, fonts, form, usedFieldNames);
      }
    }

    // Bates numbering — effective (rotated) dims per docs/specs/schema.md §8 B9
    if (bates?.enabled) {
      const font = await getFont(fonts, doc, 'inter', false, false);
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        const num = bates.startNumber + i;
        const digits = String(num).padStart(Math.max(1, bates.minDigits), '0');
        const text = sanitizeForStandardFont(`${bates.prefix}${digits}${bates.suffix}`);
        const We = effectiveDims(p.width, p.height, p.rotation).width;
        const He = effectiveDims(p.width, p.height, p.rotation).height;
        const tw = font.widthOfTextAtSize(text, bates.fontSize);
        const pos = batesPosition(bates.position, We, He, tw, bates.fontSize);
        const pt = displayPointToUser(pos.xd, pos.yd, p.width, p.height, p.rotation);
        doc.getPage(i).drawText(text, {
          x: pt.x, y: pt.y, size: bates.fontSize, font,
          color: colorOf(bates.color), rotate: degrees(p.rotation),
        });
      }
    }

    // Watermark
    if (watermark && watermark.text.trim()) {
      const font = await getFont(fonts, doc, 'inter', true, false);
      const text = sanitizeForStandardFont(watermark.text);
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        const We = effectiveDims(p.width, p.height, p.rotation).width;
        const He = effectiveDims(p.width, p.height, p.rotation).height;
        const tw = font.widthOfTextAtSize(text, watermark.fontSize);
        const angle = ((watermark.rotation % 360) + 360) % 360;
        const rad = (angle * Math.PI) / 180;
        const ux = Math.cos(rad);
        const uy = -Math.sin(rad); // display space y-down
        const cx = We / 2 - (tw / 2) * ux;
        const cy = He / 2 - (tw / 2) * uy + watermark.fontSize * 0.35;
        const pt = displayPointToUser(cx, cy, p.width, p.height, p.rotation);
        doc.getPage(i).drawText(text, {
          x: pt.x, y: pt.y, size: watermark.fontSize, font,
          color: colorOf(watermark.color),
          opacity: watermark.opacity,
          rotate: degrees(watermark.rotation + p.rotation),
        });
      }
    }

    // Header & footer — token expansion, rotation-aware placement
    if (headerFooter?.enabled) {
      await drawHeaderFooter(doc, pages, headerFooter, input.fileName, fonts);
    }

    doc.setProducer('PdfEditor');
    doc.setModificationDate(new Date());

    // Flatten AcroForm widgets into page content (Sejda/Acrobat "Flatten")
    if (input.flattenForms) {
      try {
        form.flatten();
      } catch {
        // no fields / unsupported — best effort
      }
    }

    // TRUE REDACTION — remove every glyph/annotation/widget under boxes
    // flagged `redact` from the content streams (runs LAST so flattened form
    // text is caught too; the opaque cover is already drawn on top). Runs
    // fail-closed: a page that cannot be processed aborts the export instead
    // of silently leaving redacted text extractable.
    const redactRects = collectRedactRects(pages, annotations);
    if (redactRects.size > 0) {
      const stats = await applyTrueRedaction(doc, redactRects);
      setLastRedactStats(stats);
      logAction(
        'redact',
        input.fileName,
        `glyphs:${stats.glyphsKilled} ops:${stats.opsFullyKilled + stats.opsPartiallyRewritten} annots:${stats.annotsRemoved} fields:${stats.fieldsRemoved}`,
      );
    } else {
      setLastRedactStats(null);
    }

    const bytes = await doc.save({ useObjectStreams: true });
    logAction('export', input.fileName, `${pages.length} pages, ${annotations.length} annotations`);
    return bytes;
  } catch (error) {
    logAction('error', 'export', error instanceof Error ? error.message : String(error));
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'exportModifiedPdf');
  }
}

// ---- document-level helpers ----

export async function createBlankPdf(pageCount = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) doc.addPage([612, 792]); // US Letter A-series
  return doc.save();
}

export async function mergePdfBytes(
  baseBytes: Uint8Array,
  appendBytes: Uint8Array,
  appendName: string,
): Promise<{ bytes: Uint8Array; addedPages: PageInfo[]; startIndex: number }> {
  try {
    const base = await PDFDocument.load(baseBytes, { ignoreEncryption: true });
    const append = await PDFDocument.load(appendBytes, { ignoreEncryption: true });
    assertNotEncrypted(base, 'merge');
    assertNotEncrypted(append, 'merge');
    const startIndex = base.getPageCount();
    const indices = append.getPageIndices();
    const copied = await base.copyPages(append, indices);
    const addedPages: PageInfo[] = [];
    copied.forEach((page, i) => {
      base.addPage(page);
      addedPages.push({
        index: startIndex + i,
        originalIndex: -1,
        width: page.getWidth(),
        height: page.getHeight(),
        rotation: 0,
        baseRotation: 0,
        isBlank: false,
      });
    });
    const bytes = await base.save({ useObjectStreams: true });
    logAction('merge', appendName, `+${copied.length} pages`);
    return { bytes, addedPages, startIndex };
  } catch (error) {
    throw wrapError(ERROR_CODES.MERGE_FAILED, error, 'mergePdfBytes');
  }
}

export async function extractPagesBytes(
  sourceBytes: Uint8Array,
  pageIndices: number[],
): Promise<Uint8Array> {
  try {
    if (!pageIndices.length) throw new PdfEditError(ERROR_CODES.INVALID_RANGE, 'No pages selected');
    const source = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    assertNotEncrypted(source, 'split/extract');
    const target = await PDFDocument.create();
    const valid = pageIndices.filter((i) => i >= 0 && i < source.getPageCount());
    if (!valid.length) throw new PdfEditError(ERROR_CODES.INVALID_RANGE, 'Page range out of bounds');
    const copied = await target.copyPages(source, valid);
    copied.forEach((p) => target.addPage(p));
    return await target.save({ useObjectStreams: true });
  } catch (error) {
    throw wrapError(ERROR_CODES.SPLIT_FAILED, error, 'extractPagesBytes');
  }
}

export async function imagesToPdfBytes(
  images: Array<{ dataUrl: string; mimeType: string }>,
): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.create();
    for (const img of images) {
      const b64 = img.dataUrl.slice(img.dataUrl.indexOf(',') + 1);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const embedded = img.mimeType === 'image/jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
      // page sized to image at 72dpi scaled from typical 96dpi screens (0.75)
      const w = Math.max(72, Math.round(embedded.width * 0.75));
      const h = Math.max(72, Math.round(embedded.height * 0.75));
      const page = doc.addPage([w, h]);
      page.drawImage(embedded, { x: 0, y: 0, width: w, height: h });
    }
    return await doc.save({ useObjectStreams: true });
  } catch (error) {
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'imagesToPdfBytes');
  }
}

// ---- rasterize pipeline (Compress / Unlock) ----

import type { PdfDocumentProxy } from './pdfRenderer';
import { renderPageToDataUrl } from './pdfRenderer';

export interface RasterizeOptions {
  dpi: number; // render resolution (72 = screen, 150 = print-ish)
  jpegQuality: number; // 0..1
}

/**
 * Rebuild the document from rendered page images — DESTRUCTIVE by design:
 * removes the text layer, scripts and structure; visually identical at the
 * chosen DPI. Powers Compress (rasterize preset) and Unlock (strip encryption).
 */
export async function rasterizeToPdfBytes(
  pdfDoc: PdfDocumentProxy,
  pages: PageInfo[],
  options: RasterizeOptions,
): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.create();
    const scale = options.dpi / 72;
    for (const p of pages) {
      const page = doc.addPage([p.width, p.height]); // physical size preserved
      if (p.isBlank || p.originalIndex < 0) continue; // blank page stays blank
      const effW = p.rotation === 90 || p.rotation === 270 ? p.height : p.width;
      const dataUrl = await renderPageToDataUrl(
        pdfDoc,
        p.originalIndex,
        p.rotation,
        Math.max(64, Math.round(effW * scale)),
        'image/jpeg',
        options.jpegQuality,
      );
      const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = await doc.embedJpg(bytes);
      page.drawImage(img, { x: 0, y: 0, width: p.width, height: p.height });
    }
    doc.setProducer('PdfEditor');
    const bytes = await doc.save({ useObjectStreams: true });
    logAction('rasterize', 'document', `${pages.length} pages @${options.dpi}dpi`);
    return bytes;
  } catch (error) {
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'rasterizeToPdfBytes');
  }
}
