// pdfExporter — lossless PDF mutation pipeline. Spec: docs/ARCHITECTURE.md §3
// 1. Base PDF loaded into memory  2. pages rebuilt in current order (deleted/
// inserted/reordered respected)  3. rotation set  4. annotations drawn in
// z-order (whiteout, shapes, pen, images, text)  5. real AcroForm widgets,
// link annots, Bates, watermark injected  6. saved as Uint8Array.

import {
  PDFDocument,
  StandardFonts,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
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
import { applyAttachmentsToDoc, setLastAttachmentApply, type AttachmentRecord } from './attachments';
import { isSafeLinkUrl } from './sanitize';
import { applyTrueRedaction, setLastRedactStats, type RedactRect } from './redact';
import { flattenSourceAnnotations } from './flatten';
import { sanitizePageActiveContent } from './exportSanitize';
import { applyImageReplacements, type ImageReplacement } from './imageReplace';
// S-01/S-02/S-06 — reachability GC + base-catalog scrub (see reachabilityGc):
// pdf-lib serializes EVERY indirect object in the context, so stripped annots
// and replaced images would otherwise ship as recoverable orphans in every
// final save.
import { gcOrphansWithAudit, scrubMergedBaseCatalog } from './reachabilityGc';
import { savePdfBytes } from './pdfSave';
import { healEmbeddedTrueTypePrograms, parseTrueTypeProgram } from './fontHeal';
import { writeBookmarks, type BookmarkItem } from './bookmarks';
import {
  getSvgPathFromStroke,
  inkOutlinePoints,
  markerStrokeOptions,
  penStrokeOptions,
  stylizeInk,
} from './ink';
import {
  cloudPathData,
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

/** Inflate a zlib (RFC 1950) payload with the native browser DecompressionStream. */
async function inflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Vendored TrueType faces by BaseFont name (e.g. 'Carlito-Bold' → 'Carlito-Bold.ttf').
// The Task 95 heal grafts the self-contained name/OS/2 tables verbatim from the
// matching vendored face; synthesized fallbacks cover unknown/third-party names.
const VENDORED_TTF_BY_BASENAME = new Map<string, string>();
for (const variants of Object.values(FONT_FAMILY_TTF)) {
  for (const file of Object.values(variants)) {
    VENDORED_TTF_BY_BASENAME.set(file.replace(/\.ttf$/, ''), file);
  }
}

async function resolveVendoredFontTables(fontName: string): Promise<Map<string, Uint8Array> | null> {
  const file = VENDORED_TTF_BY_BASENAME.get(fontName);
  if (!file) return null;
  try {
    const parsed = parseTrueTypeProgram(new Uint8Array(await fetchTtf(file)));
    if (!parsed) return null;
    const out = new Map<string, Uint8Array>();
    for (const tag of ['name', 'OS/2']) {
      const t = parsed.tables.get(tag);
      if (t) out.set(tag, t.slice());
    }
    return out.size ? out : null;
  } catch {
    return null;
  }
}

/**
 * pdf-lib writes /FontFile2 (TrueType font program) streams WITHOUT the
 * spec-required /Length1 key (uncompressed byte length — PDF 32000-1 §7.4).
 * pdf.js tolerates the omission, but Adobe Acrobat fails to extract the font
 * and warns: “Cannot extract the embedded font '<name>'. Some characters may
 * not display or print correctly.” — reported on text-edit exports embedding
 * our Carlito subsets (2026-10-29). Stamp /Length1 by inflating each Flate
 * FontFile2 stream natively and measuring it. Also heals the same defect in
 * third-party source documents we re-save (merge/split). FontFile3 (CFF) does
 * not take /Length1 per spec, so it is left alone. Idempotent, cheap no-op
 * when the document has no font programs. Exported for the regression harness
 * (scripts/verify_font_export.ts).
 */
export async function ensureFontFileLength1(doc: PDFDocument): Promise<void> {
  if (typeof DecompressionStream !== 'function') return; // very old browser — keep prior behavior
  // pdf-lib defers font/image embedding to save-time (flush()); materialize
  // the embedders now so the FontFile2 streams exist to be patched. flush()
  // is idempotent (embed() is guarded by a `modified` flag) and save() calls
  // it again harmlessly.
  await doc.flush();
  const fontFile2 = PDFName.of('FontFile2');
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const stream = object.lookup(fontFile2); // resolves the FontDescriptor's FontFile2 ref
    if (!(stream instanceof PDFRawStream)) continue;
    if (stream.dict.get(PDFName.of('Length1'))) continue; // already spec-compliant
    try {
      const uncompressed = await inflateZlib(stream.contents);
      stream.dict.set(PDFName.of('Length1'), PDFNumber.of(uncompressed.byteLength));
    } catch {
      // not zlib-flated / corrupt — leave untouched rather than guess
    }
  }
  // Task 95 — the same programs are also structurally incomplete: fontkit's
  // subsetter omits name/cmap/OS/2/post, so Acrobat refuses to extract the
  // font ("Cannot extract the embedded font '…'", reported on the SWACHH
  // authority-letter export 2026-12-25). Rebuild them structure-only (glyph
  // tables preserved byte-for-byte), including third-party documents we
  // re-save. Best-effort hardening — never fails the export.
  try {
    await healEmbeddedTrueTypePrograms(doc, resolveVendoredFontTables);
  } catch {
    // leave the document exactly as the Length1 pass produced it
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
  // customName pins a clean BaseFont/FontDescriptor.FontName (e.g. Carlito-Bold);
  // pdf-lib otherwise appends a random “-<n>” suffix (addRandomSuffix), which is
  // noise in font pickers and confusion when debugging viewer warnings.
  const ttf = FONT_FAMILY_TTF[family]?.[variant];
  const cacheKey = ttf ? `ttf:${ttf}` : FONT_FAMILY_PDF[family][variant];
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const font = ttf
    ? await doc.embedFont(await fetchTtf(ttf), {
        subset: true,
        customName: ttf.replace(/\.ttf$/, ''),
      })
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
  // Bug-Hunt A3 — user-space origin of the visible (CropBox-derived) area.
  // Mapping display→user assumed every page's view starts at (0,0); pages with
  // a non-zero CropBox/MediaBox lower-left (prepress docs, or the editor's own
  // crop output re-opened) shifted every annotation, crop and redaction rect
  // by exactly that origin — worst case, redaction boxes covered nothing.
  const VX = pageInfo.viewX ?? 0;
  const VY = pageInfo.viewY ?? 0;

  switch (ann.type) {
    case 'whiteout': {
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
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
      if (ann.shape === 'cloud') {
        // Revision cloud — the SAME cubic-arc geometry as the canvas render
        // (engine/geometry.ts cloudPathData). drawSvgPath interprets path data
        // as y-down SVG deltas from its anchor (it applies scale(1,-1)), so we
        // feed display-space deltas from the bbox top-left and anchor at the
        // mapped top-left point — exactly the polygon fill's convention.
        // Verified for rot 0; rotated pages fall back to the straight base
        // polygon border (rotation-safe drawLine per edge) — the polygon
        // export's own documented honest limit: path deltas do not survive
        // the /Rotate remap.
        const pts = ann.points ?? [];
        const mapped = pts.map((q) => displayPointToUser(q.x, q.y, W, H, rot, VX, VY));
        if (rot === 0 && pts.length >= 3) {
          const minX = Math.min(...pts.map((q) => q.x));
          const minY = Math.min(...pts.map((q) => q.y));
          const anchor = displayPointToUser(minX, minY, W, H, rot, VX, VY);
          const dPath = cloudPathData(pts, { x: minX, y: minY }, ann.bumpDensity);
          if (dPath) {
            page.drawSvgPath(dPath, {
              x: anchor.x, y: anchor.y,
              color: ann.fillColor !== 'transparent' ? colorOf(ann.fillColor) : undefined,
              opacity,
              borderColor: ann.strokeWidth > 0 ? colorOf(ann.strokeColor) : undefined,
              borderWidth: ann.strokeWidth > 0 ? ann.strokeWidth : undefined,
              borderOpacity: opacity,
              borderDashArray: dash,
              borderLineCap: LineCapStyle.Round,
            });
          }
        } else if (mapped.length > 2) {
          const segs = [...mapped, mapped[0]];
          for (let i = 1; i < segs.length; i++) {
            page.drawLine({
              start: segs[i - 1], end: segs[i],
              thickness: ann.strokeWidth, color: colorOf(ann.strokeColor),
              opacity, lineCap: LineCapStyle.Round, dashArray: dash,
            });
          }
        }
        break;
      }
      if (ann.shape === 'polyline' || ann.shape === 'polygon') {
        // vertex shapes: one line per edge (rotation-safe at every angle)
        const pts = ann.points ?? [];
        const mapped = pts.map((q) => displayPointToUser(q.x, q.y, W, H, rot, VX, VY));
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
          const anchor = displayPointToUser(minX, minY, W, H, rot, VX, VY);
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
        const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
        // X-03 — `r` is ALREADY the fully page-rotation-mapped user-space bbox
        // (geometry.displayRectToUser maps the corners and swaps w/h for rot
        // 90/270), and pdf-lib rotates a rectangle about its OWN corner
        // (translate(x,y) → rotate → rect 0,0..w,h in the rotated frame), so
        // an extra rotate here displaces the mark (rot-180 → offset by exactly
        // (-w,-h)). The text/image draws below DO keep their rotate: text
        // baselines and the imageDrawParams anchor rotate about a mapped
        // POINT, not a mapped box.
        page.drawRectangle({
          x: r.x, y: r.y, width: r.width, height: r.height,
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
        const c = displayPointToUser(cx, cy, W, H, rot, VX, VY);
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
        const p1 = displayPointToUser(ann.x, ann.y, W, H, rot, VX, VY);
        const p2 = displayPointToUser(ann.x + ann.width, ann.y + ann.height, W, H, rot, VX, VY);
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
            const hp = displayPointToUser(hx, hy, W, H, rot, VX, VY);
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
      // Solid pen/marker strokes export as the SAME perfect-freehand filled
      // outline the canvas renders (engine/ink.ts inkOutlinePoints) — one
      // geometry source, so the PDF stroke matches the on-screen stroke
      // including the variable-width taper, not just its centerline.
      //
      // Coordinate mapping: drawSvgPath interprets path data y-down after an
      // internal translate(x,y)·scale(1,-1) (same convention as the cloud
      // export above). So we map EVERY outline vertex to PDF user space with
      // displayPointToUser (which resolves the page /Rotate + y-flip per
      // point) and pre-negate y, anchoring at (0,0) — each vertex then lands
      // exactly on its user-space position at any rotation. The mapping is
      // affine and Béziers are affine-invariant, so the canvas's canonical
      // Q-midpoint path (getSvgPathFromStroke) carries over 1:1.
      //
      // Dashed/wavy styles, single-point taps and degenerate outlines keep
      // the stylizeInk centerline export below (canvas falls back the same
      // way — see InkShapes).
      if ((ann.style ?? 'solid') === 'solid' && ann.points.length > 1) {
        const outline = inkOutlinePoints(
          ann.points,
          isHighlight ? markerStrokeOptions(ann.strokeWidth) : penStrokeOptions(ann.strokeWidth),
        );
        if (outline) {
          const d = getSvgPathFromStroke(
            outline.map(([x, y]): [number, number] => {
              const u = displayPointToUser(x, y, W, H, rot, VX, VY);
              return [u.x, -u.y];
            }),
          );
          page.drawSvgPath(d, { x: 0, y: 0, color: colorOf(ann.color), opacity });
          break;
        }
      }
      // Identical stylizeInk pass as the canvas renderer's fallback — dashed
      // strokes export as dash runs, wavy as the sine polyline.
      const styl = stylizeInk(ann.points, ann.style, ann.strokeWidth);
      const drawSeg = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const ua = displayPointToUser(a.x, a.y, W, H, rot, VX, VY);
        const ub = displayPointToUser(b.x, b.y, W, H, rot, VX, VY);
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
    case 'eraser': {
      // Raster/pixel content eraser — opaque WHITE paint ops burned into the
      // content stream at the annotation's z position, so covered content
      // stays hidden in the saved file. Geometry mirrors the canvas render:
      // round caps, thickness = brush diameter; a single point exports as a
      // zero-length round-cap line (dot), like the draw export above.
      const paint = rgb(1, 1, 1);
      const drawEraseSeg = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const ua = displayPointToUser(a.x, a.y, W, H, rot, VX, VY);
        const ub = displayPointToUser(b.x, b.y, W, H, rot, VX, VY);
        page.drawLine({
          start: { x: ua.x, y: ua.y }, end: { x: ub.x, y: ub.y },
          thickness: ann.strokeWidth, color: paint, opacity: 1,
          lineCap: LineCapStyle.Round,
        });
      };
      if (ann.points.length === 1) drawEraseSeg(ann.points[0], ann.points[0]);
      for (let i = 1; i < ann.points.length; i++) drawEraseSeg(ann.points[i - 1], ann.points[i]);
      break;
    }
    case 'markup': {
      // Snapped bars (one per text line) or the legacy single drag bar —
      // underline = bottom edge, strike = vertical center, squiggle = sine
      // wave sampled into short segments, highlight = translucent fill.
      const bars = ann.lines ?? [{ x: ann.x, y: ann.y, width: ann.width, height: Math.max(ann.height, 2) }];
      for (const b of bars) {
        if (ann.style === 'highlight') {
          const r = displayRectToUser(b.x, b.y, b.width, b.height, W, H, rot, VX, VY);
          // X-03 — r is the already-mapped user-space bbox; no extra rotate
          // (see the shape-rectangle note in drawAnnotation).
          page.drawRectangle({
            x: r.x, y: r.y, width: r.width, height: r.height,
            color: colorOf(ann.color), opacity: 0.35,
          });
          continue;
        }
        if (ann.style === 'squiggle') {
          const amp = Math.max(1.6, ann.thickness * 1.3);
          const wl = Math.max(5, ann.thickness * 3);
          const yLine = b.y + b.height - ann.thickness / 2;
          const steps = Math.max(8, Math.round(b.width / (wl / 8)));
          let prev = displayPointToUser(b.x, yLine, W, H, rot, VX, VY);
          for (let i = 1; i <= steps; i++) {
            const fx = b.x + (b.width * i) / steps;
            const fy = yLine - amp * Math.sin((2 * Math.PI * (fx - b.x)) / wl);
            const u = displayPointToUser(fx, fy, W, H, rot, VX, VY);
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
        const p1 = displayPointToUser(b.x, yLine, W, H, rot, VX, VY);
        const p2 = displayPointToUser(b.x + b.width, yLine, W, H, rot, VX, VY);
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
        const p = displayPointToUser(xd, yd, W, H, rot, VX, VY);
        const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
        page.drawText(line, {
          x: p.x, y: p.y, size: ann.fontSize, font,
          color: colorOf(ann.color), rotate: degrees(r.rotate),
        });
      });
      break;
    }
    case 'sticky': {
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
      // X-03 — mapped bbox; no extra rotate (see the shape-rectangle note).
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
        color: colorOf(ann.color), opacity: 0.92,
        borderColor: colorOf('#d4a72c'), borderWidth: 0.75,
      });
      // Task 89: system text draws the EMBEDDED 'helvetica' face (Liberation
      // Sans — metric-compatible with the old unembedded Helvetica base-14,
      // so layout is unchanged) — never a viewer-substituted base-14 font.
      const font = await getFont(fonts, doc, 'helvetica', false, false);
      const lines = wrapText(sanitizeForStandardFont(ann.text), ann.width - 12,
        (t, s) => font.widthOfTextAtSize(t, s), 10);
      lines.slice(0, Math.floor(ann.height / 13)).forEach((line, i) => {
        const p = displayPointToUser(ann.x + 6, ann.y + 14 + i * 13, W, H, rot, VX, VY);
        page.drawText(line, { x: p.x, y: p.y, size: 10, font, color: rgb(0.2, 0.15, 0), rotate: degrees(r.rotate) });
      });
      break;
    }
    case 'stamp': {
      // Drawboard dynamic stamp — badge rect + bold label + optional date
      // line (the date was frozen at insert time, not recomputed here).
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
      const label = STAMP_PRESET_MAP[ann.preset]?.label ?? ann.preset.toUpperCase();
      const font = await getFont(fonts, doc, 'helvetica', true, false); // Helvetica-Bold class
      const lw = 2;
      // X-03 — mapped bbox; no extra rotate (see the shape-rectangle note).
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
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
      const lp = displayPointToUser(lx, ly, W, H, rot, VX, VY);
      page.drawText(label, {
        x: lp.x, y: lp.y, size: labelSize, font,
        color: colorOf(ann.color), rotate: degrees(r.rotate),
      });
      if (twoLines) {
        const dateW = font.widthOfTextAtSize(ann.dateText, dateSize);
        const dx = ann.x + (ann.width - dateW) / 2;
        const dy = ly + labelSize * 0.95 + dateSize * 0.45;
        const dp = displayPointToUser(dx, dy, W, H, rot, VX, VY);
        page.drawText(ann.dateText, {
          x: dp.x, y: dp.y, size: dateSize, font,
          color: colorOf(ann.color), opacity: 0.85, rotate: degrees(r.rotate),
        });
      }
      break;
    }
    case 'callout': {
      // box → knee → tip leader with arrowhead + wrapped text in the box
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
      // X-03 — mapped bbox; no extra rotate (see the shape-rectangle note).
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
        color: colorOf(ann.fillColor),
        borderColor: colorOf(ann.strokeColor),
        borderWidth: ann.borderWidth,
      });
      const lw = Math.max(1, ann.borderWidth);
      const drawLeaderSeg = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const ua = displayPointToUser(a.x, a.y, W, H, rot, VX, VY);
        const ub = displayPointToUser(b.x, b.y, W, H, rot, VX, VY);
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
        const font = await getFont(fonts, doc, 'helvetica', false, false);
        const lines = wrapText(sanitizeForStandardFont(ann.text), ann.width - 8,
          (t, s) => font.widthOfTextAtSize(t, s), ann.fontSize);
        const maxLines = Math.max(1, Math.floor((ann.height - 6) / (ann.fontSize * 1.25)));
        lines.slice(0, maxLines).forEach((line, i) => {
          const xd = ann.x + 4;
          const yd = ann.y + ann.fontSize * 0.95 + i * ann.fontSize * 1.25;
          const p = displayPointToUser(xd, yd, W, H, rot, VX, VY);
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
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
      const helv = await getFont(fonts, doc, 'helvetica', false, false);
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
      const r = displayRectToUser(ann.x, ann.y, ann.width, ann.height, W, H, rot, VX, VY);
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
  /** Task 25: bake the source file's own /Annot objects into page content (Acrobat-style). */
  flattenAnnotations?: boolean;
  /** Task 26: in-place image XObject replacements (dict repoint at export). */
  imageReplacements?: ImageReplacement[];
  /** Raster dpi for the text-edit burn pass (Settings → Save & Export).
   *  Absent/invalid → BURN_DPI (200). Clamped 96..400. */
  burnDpi?: number;
  /** JPEG quality 0..1 of burned pages. Absent/invalid → BURN_JPEG_QUALITY (0.92). */
  burnJpegQuality?: number;
  /** Task 56: document-level attachments — re-embedded into the rebuilt doc.
   *  The rebuild (create + copyPages) drops source /Names, so persistence is
   *  an explicit final step before save. */
  attachments?: AttachmentRecord[];
  /** Task 56: auto-open the attachments pane (catalog /PageMode /UseAttachments). */
  attachmentsOpenOnLaunch?: boolean;
  /** Task 91: bookmarks (document outline) written as an ISO 32000-1 §12.3.3
   *  /Outlines tree, replacing the source outline. Page indices refer to the
   *  pages array (store order = output order). Empty/absent → untouched. */
  outline?: BookmarkItem[];
}

/**
 * Task 65 (v3.17.0) streaming-export evidence: machine-checkable pipeline
 * counters. `sourceParses` proves the double-parse elimination (2 → 1);
 * `copyBatches` proves the copyPages batching (N pages → runs). Surfaced by
 * the worker protocol and asserted by scripts/test_streaming_export.ts.
 */
export interface ExportPipelineStats {
  sourceParses: number;
  copyBatches: number;
  copiedPages: number;
}

/**
 * Task 62 (v3.14.0) worker split — result of the worker-able export core:
 *  - `{ bytes }`       nothing needed main-thread rendering; ready to download.
 *  - `{ pendingBurn }` the document carries Edit-Text pages; the vector
 *    intermediate must be finished on the MAIN thread (pdf.js render + rebuild —
 *    `rasterize.ts finishExportWithBurn`) and stays fail-open there.
 * Task 65 (v3.17.0): both arms carry optional `stats` (ExportPipelineStats).
 */
export type ExportCoreResult =
  | { bytes: Uint8Array; stats?: ExportPipelineStats; pendingBurn?: undefined }
  | {
      pendingBurn: {
        intermediate: Uint8Array;
        editedPages: number[];
        /** Task 90 — REDACT PIXEL BURN: pages carrying redact rects, included
         *  in editedPages (they burn with the text-edited pages) but tracked
         *  separately because their burn is FAIL-CLOSED: glyph surgery removes
         *  text only, and on scanned pages the covered content is image pixels
         *  that stay recoverable inside the shipped XObject unless the page is
         *  rasterized. If the burn cannot process one of these pages, the whole
         *  export aborts (exportOps) instead of salvaging a vector file whose
         *  pixels under the black boxes could be extracted. */
        redactedPages: number[];
        /** X-02 — the pendingBurn return happens BEFORE the core's attachment
         *  block, so the session's attachment fields ride in the payload and
         *  the main-thread burn finisher (rasterize.ts finishExportWithBurn)
         *  re-applies them to its rebuilt document — the copyPages rebuild
         *  there drops the /Names tree again. Shapes mirror ExportInput; the
         *  worker forwards the payload opaquely (exportWorker.ts spreads
         *  res.pendingBurn — no protocol allow-list to update). */
        attachments?: AttachmentRecord[];
        attachmentsOpenOnLaunch?: boolean;
      };
      stats?: ExportPipelineStats;
      bytes?: undefined;
    };

/** Apply the page's display-space crop as a /CropBox in user space. */
function applyCropBox(page: PDFPage, p: PageInfo): void {
  if (!p.crop) return;
  const r = displayRectToUser(p.crop.x, p.crop.y, p.crop.width, p.crop.height, p.width, p.height, p.rotation, p.viewX ?? 0, p.viewY ?? 0);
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
      const r = displayRectToUser(a.x, a.y, a.width, a.height, p.width, p.height, p.rotation, p.viewX ?? 0, p.viewY ?? 0);
      rects.push({ x: r.x, y: r.y, w: r.width, h: r.height });
    }
    if (rects.length) map.set(i, rects);
  });
  return map;
}

/**
 * Phase A (anti-ghost, Task 42) rects: Edit-Text whiteout covers — whiteout
 * boxes with origin 'textedit' (tagged isTextCover). Under each cover the
 * ORIGINAL line's show-text operators are excised from the content stream
 * BEFORE the replacement text is drawn, so no viewer can ever extract the
 * hidden old glyphs — including the vector fail-open path where the
 * text-edit burn pass failed. Rects are converted to unrotated user space
 * with the exact same mapping the cover rectangles are drawn with, so
 * surgery and cover always agree (same contract as collectRedactRects).
 */
function collectTextCoverRects(pages: PageInfo[], annotations: AnyAnnotation[]): Map<number, RedactRect[]> {
  const map = new Map<number, RedactRect[]>();
  pages.forEach((p, i) => {
    const rects: RedactRect[] = [];
    for (const a of annotations) {
      if (a.pageIndex !== i || a.type !== 'whiteout' || a.origin !== 'textedit' || a.isTextCover === false) continue;
      const r = displayRectToUser(a.x, a.y, a.width, a.height, p.width, p.height, p.rotation, p.viewX ?? 0, p.viewY ?? 0);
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
  const font = await getFont(fonts, doc, 'helvetica', false, false);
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
        const pt = displayPointToUser(pos.xd, pos.yd, p.width, p.height, p.rotation, p.viewX ?? 0, p.viewY ?? 0);
        doc.getPage(i).drawText(text, {
          x: pt.x, y: pt.y, size: config.fontSize, font,
          color: colorOf(config.color), rotate: degrees(p.rotation),
        });
      }
    }
  }
}

export async function exportModifiedPdfCore(input: ExportInput): Promise<ExportCoreResult> {
  try {
    const { sourceBytes, pages, annotations, bates, watermark, headerFooter } = input;
    let doc: PDFDocument;

    let strippedActions = 0; // SEC-1 audit counter (defused source actions)

    // Task 65 (v3.17.0) streaming export for ≥100 MB documents — memory
    // discipline of the rebuild phase, semantics unchanged:
    //  1. ONE source parse (was two: the first load existed only for the
    //     encryption assert and was discarded when the rebuilt target replaced
    //     `doc` — a full pdf-lib object model of the source allocated and
    //     thrown away on every export).
    //  2. copyPages runs in BATCHES of consecutive unique-index runs (was one
    //     call per page — each call re-walks the source page tree and builds a
    //     fresh object copier, O(N) traversals for an N-page document).
    //  Duplicate originalIndices (user-duplicated pages) are copied SOLO in
    //  their own copier — pdf-lib's per-call copier identity-caches objects,
    //  so batching pages that share a source index would make the duplicates
    //  share one page dict (rotation/crop mutation on one would leak into the
    //  other). Solo copies keep the historical independence.
    let copyBatches = 0;
    let copiedPages = 0;
    if (sourceBytes) {
      const original = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
      assertNotEncrypted(original, 'export');
      // Rebuild page sequence: remove pages no longer present, reorder, rotate.
      // pdf-lib keeps a flat page list; the target is built in `pages` order
      // (null entries = blank inserted pages).
      const target = await PDFDocument.create();
      let i = 0;
      while (i < pages.length) {
        // Collect the longest run of consecutive pages that are all directly
        // copyable (non-blank, in range) with indices unique within the run.
        const runIdx: number[] = [];
        const seen = new Set<number>();
        let j = i;
        while (j < pages.length) {
          const p = pages[j];
          if (p.isBlank || p.originalIndex < 0 || p.originalIndex >= original.getPageCount()) break;
          if (seen.has(p.originalIndex)) break;
          seen.add(p.originalIndex);
          runIdx.push(p.originalIndex);
          j++;
        }
        if (runIdx.length === 0) {
          // The page here cannot join a batch — blank or out-of-range source
          // index: created blank, exactly as before. (Duplicate originalIndices
          // never land here: each run starts with a fresh `seen`, so a repeated
          // index simply begins a NEW batch — whose fresh copier makes the
          // duplicate independent, preserving the historical per-page semantics.)
          const p = pages[i];
          if (p.isBlank || p.originalIndex < 0 || p.originalIndex >= original.getPageCount()) {
            const page = target.addPage([p.width, p.height]);
            page.setRotation(degrees(p.rotation));
            applyCropBox(page, p);
          } else {
            // Defensive solo copy (unreachable under the run rules above):
            // a fresh copier keeps this page independent of every other copy.
            const [solo] = await target.copyPages(original, [p.originalIndex]);
            copyBatches++;
            copiedPages++;
            const extra = ((p.rotation - p.baseRotation + 360) % 360) as Rotation;
            // E-06 — normalize the written /Rotate: baseRotation + extra can
            // hit 360/450 for rotated sources (e.g. base 270 + extra 180).
            solo.setRotation(degrees((((p.baseRotation + extra) % 360) + 360) % 360));
            applyCropBox(solo, p);
            target.addPage(solo);
            strippedActions += sanitizePageActiveContent(target, solo.node);
          }
          i++;
          continue;
        }
        const copied = await target.copyPages(original, runIdx);
        copyBatches++;
        for (let k = 0; k < runIdx.length; k++) {
          const p = pages[i + k];
          const extra = ((p.rotation - p.baseRotation + 360) % 360) as Rotation;
          // E-06 — normalize the written /Rotate (see the solo-copy note).
          copied[k].setRotation(degrees((((p.baseRotation + extra) % 360) + 360) % 360));
          applyCropBox(copied[k], p);
          copiedPages++;
          target.addPage(copied[k]);
          // SEC-1: source /Annots carry actions of ANY kind — defuse them before
          // anything else draws on or reads from the copied page.
          strippedActions += sanitizePageActiveContent(target, copied[k].node);
        }
        i = j;
      }
      doc = target;
    } else {
      // Blank document: create exactly pages.length blank pages
      doc = await PDFDocument.create();
      for (const p of pages) {
        const page = doc.addPage([p.width, p.height]);
        page.setRotation(degrees(p.rotation));
        applyCropBox(page, p);
      }
    }
    if (copyBatches > 0) {
      logAction(
        'export-pipeline',
        input.fileName ?? 'export',
        `parses:1 batches:${copyBatches} copied:${copiedPages}/${pages.length} defused:${strippedActions}`,
      );
    }
    if (strippedActions > 0) {
      logAction('sanitize-actions', input.fileName ?? 'export', `defused:${strippedActions}`);
    }

    // Form must come from the FINAL doc — widgets register in its context and
    // attach to its pages (fixes latent cross-document reference bug).
    doc.registerFontkit(fontkit); // required for custom-TTF embedding (named families)
    const fonts: FontCache = new Map();
    const form = doc.getForm();
    const usedFieldNames = new Set<string>();

    // FLATTEN SOURCE ANNOTATIONS (Task 25) — bake the ORIGINAL file's /Annot
    // objects (comments, highlights, shapes, FreeText … anything with an
    // appearance stream) into the page content BEFORE our own annotations are
    // drawn, so editor markups layer on top. Links stay interactive; AcroForm
    // widgets are burned by form.flatten() below.
    if (input.flattenAnnotations) {
      const fstats = await flattenSourceAnnotations(doc);
      if (fstats.annotsFlattened > 0 || fstats.annotsDropped > 0) {
        logAction(
          'flatten-annots',
          input.fileName,
          `flattened:${fstats.annotsFlattened} dropped:${fstats.annotsDropped} kept:${fstats.annotsKept}`,
        );
      }
    }

    // IMAGE XOBJECT REPLACEMENT (Task 26) — repoint each replaced image's
    // /Resources /XObject dict entry to a freshly embedded stream BEFORE our
    // annotations are drawn (markups stay on top). Content streams and their
    // `cm` placements are untouched: position/size preserved exactly.
    if (input.imageReplacements?.length) {
      const istats = await applyImageReplacements(doc, input.imageReplacements);
      if (istats.applied > 0 || istats.skipped > 0) {
        logAction('image-replace-apply', input.fileName, `applied:${istats.applied} skipped:${istats.skipped}`);
      }
    }

    // PHASE A — anti-ghost operator excision (Task 42): remove the ORIGINAL
    // BT..ET show-text operators under every Edit-Text cover BEFORE any
    // replacement is drawn (running after would kill our own replacement
    // glyphs — they sit exactly under the cover). Runs before draw time and
    // FAIL-OPEN: an excision problem (opaque encryption, exotic operators)
    // degrades to the historical whiteout-only behavior instead of failing
    // the save; the burn pass below still drops the glyphs in the common
    // path, so this only matters for the vector fail-open path.
    const textCoverRects = collectTextCoverRects(pages, annotations);
    if (textCoverRects.size > 0) {
      try {
        const excise = await applyTrueRedaction(doc, textCoverRects);
        logAction(
          'textedit-excise',
          input.fileName,
          `pages:${excise.pagesProcessed} glyphs:${excise.glyphsKilled} ops:${excise.opsFullyKilled + excise.opsPartiallyRewritten}`,
        );
      } catch (exciseError) {
        logAction(
          'textedit-excise-failed',
          input.fileName,
          exciseError instanceof Error ? exciseError.message : String(exciseError),
        );
      }
    }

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
      const font = await getFont(fonts, doc, 'helvetica', false, false);
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        const num = bates.startNumber + i;
        const digits = String(num).padStart(Math.max(1, bates.minDigits), '0');
        const text = sanitizeForStandardFont(`${bates.prefix}${digits}${bates.suffix}`);
        const We = effectiveDims(p.width, p.height, p.rotation).width;
        const He = effectiveDims(p.width, p.height, p.rotation).height;
        const tw = font.widthOfTextAtSize(text, bates.fontSize);
        const pos = batesPosition(bates.position, We, He, tw, bates.fontSize);
        const pt = displayPointToUser(pos.xd, pos.yd, p.width, p.height, p.rotation, p.viewX ?? 0, p.viewY ?? 0);
        doc.getPage(i).drawText(text, {
          x: pt.x, y: pt.y, size: bates.fontSize, font,
          color: colorOf(bates.color), rotate: degrees(p.rotation),
        });
      }
    }

    // Watermark
    if (watermark && watermark.text.trim()) {
      const font = await getFont(fonts, doc, 'helvetica', true, false);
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
        const pt = displayPointToUser(cx, cy, p.width, p.height, p.rotation, p.viewX ?? 0, p.viewY ?? 0);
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

    // Flatten AcroForm widgets into page content (Sejda/Acrobat "Flatten").
    // Redaction rects are collected FIRST (task 82 HIGH): under active
    // true-redaction a failed flatten is fail-closed — the untouched widget
    // text and original field values would sit in the page content the
    // redactor is about to scan, and shipping them is a leak. Flatten-only
    // exports keep the historical best-effort catch when there is nothing to
    // leak (no redaction rects, or no AcroForm fields at all).
    const redactRects = collectRedactRects(pages, annotations);
    if (input.flattenForms || input.flattenAnnotations) {
      try {
        form.flatten();
      } catch (error) {
        let hasFields = false;
        try {
          hasFields = form.getFields().length > 0;
        } catch {
          hasFields = true; // undeterminable — assume the worst
        }
        if (redactRects.size > 0 && hasFields) throw error;
        console.warn('pdfExporter: form.flatten() failed — continuing best-effort (no redaction rects or no fields)');
      }
    }

    // TRUE REDACTION — remove every glyph/annotation/widget under boxes
    // flagged `redact` from the content streams (runs LAST so flattened form
    // text is caught too; the opaque cover is already drawn on top). Runs
    // fail-closed: a page that cannot be processed aborts the export instead
    // of silently leaving redacted text extractable.
    if (redactRects.size > 0) {
      const stats = await applyTrueRedaction(doc, redactRects);
      setLastRedactStats(stats);
      logAction(
        'redact',
        input.fileName,
        `glyphs:${stats.glyphsKilled} ops:${stats.opsFullyKilled + stats.opsPartiallyRewritten} annots:${stats.annotsRemoved} fields:${stats.fieldsRemoved}`
          + `${stats.xfaStripped ? ' xfa:stripped' : ''}`
          + `${stats.fontlessShowOps > 0 ? ` fontless:${stats.fontlessShowOps}` : ''}`,
      );
    } else {
      setLastRedactStats(null);
    }

    // TEXT-EDIT BURN — pages carrying Edit-Text annotations (origin
    // 'textedit') are replaced with full-page raster images of themselves
    // (WYSIWYG: the burn renders through the SAME pdf.js engine as the
    // on-screen preview, dropping the original glyphs entirely).
    // Task 62 (v3.14.0) worker split: pdf.js + canvas are main-thread-only,
    // so the worker-able core STOPS at the fully-vector intermediate and
    // reports the flagged pages; exportOps routes it to the main-side
    // finisher (rasterize.ts finishExportWithBurn), which keeps the
    // historical fail-open (render failure → vector export, never a failed
    // save). Documents without Edit-Text pages take the fully-worker path.
    const stats: ExportPipelineStats = { sourceParses: sourceBytes ? 1 : 0, copyBatches, copiedPages };
    const editedPages = collectTextEditedPages(annotations);
    // Task 90 — REDACT PIXEL BURN: pages carrying redact rects join the burn
    // set. The intermediate already carries the drawn covers + killed glyphs;
    // re-rendering those pages through pdf.js produces a flat JPEG whose
    // black boxes are baked into the pixels, and the rebuild drops the
    // original image XObject entirely — the covered content becomes
    // unrecoverable instead of merely hidden.
    const redactedPages = new Set<number>(redactRects.keys());
    const burnPages = new Set<number>([...editedPages, ...redactedPages]);
    if (burnPages.size > 0) {
      const intermediate = await savePdfBytes(doc, { form });
      // X-02 — attachments are NOT applied to this intermediate (the block
      // below is unreachable on this path by design): they travel in the
      // payload so finishExportWithBurn can re-apply them after its rebuild.
      return {
        pendingBurn: {
          intermediate,
          editedPages: [...burnPages].sort((a, b) => a - b),
          redactedPages: [...redactedPages].sort((a, b) => a - b),
          attachments: input.attachments,
          attachmentsOpenOnLaunch: input.attachmentsOpenOnLaunch,
        },
        stats,
      };
    }

    // TASK 56 — ATTACHMENTS: re-embed the session's document-level files into
    // the rebuilt document. The create+copyPages rebuild drops the source
    // /Names tree, so this explicit step is the only persistence path and a
    // deleted record vanishes naturally (its stream is never copied). Runs
    // AFTER the text-edit burn (which can swap the document object) and
    // directly before save. Fail-open: an unreadable record is dropped with
    // an audit row rather than failing the whole save (Unified Workflow:
    // a failed step keeps the last valid document).
    if (input.attachments) {
      try {
        const attStats = applyAttachmentsToDoc(
          doc,
          input.attachments,
          input.attachmentsOpenOnLaunch ?? false,
        );
        setLastAttachmentApply(attStats);
        if (attStats.embedded > 0 || attStats.dropped > 0) {
          logAction(
            'attachment-apply',
            input.fileName,
            `embedded:${attStats.embedded} dropped:${attStats.dropped}${attStats.openOnLaunch ? ' openOnLaunch' : ''}`,
          );
        }
      } catch (attachError) {
        setLastAttachmentApply({ embedded: 0, dropped: input.attachments.length, openOnLaunch: false });
        logAction(
          'attachment-apply-failed',
          input.fileName,
          attachError instanceof Error ? attachError.message : String(attachError),
        );
      }
    }

    await ensureFontFileLength1(doc); // Acrobat: FontFile2 needs /Length1
    // Task 91 — write the session's bookmark list as the document outline
    // (fail-open: an outline is metadata, never worth failing a save over;
    // the write itself replaces any source /Outlines wholesale).
    if (input.outline && input.outline.length > 0) {
      try {
        await writeBookmarks(doc, input.outline);
        logAction('export-outline', input.fileName, `${input.outline.length} bookmarks written`);
      } catch (outlineError) {
        logAction(
          'export-outline-failed',
          input.fileName,
          outlineError instanceof Error ? outlineError.message : String(outlineError),
        );
      }
    }
    // S-01/S-02 — final reachability sweep: annots/actions stripped by
    // sanitizePageActiveContent, the original streams orphaned by image
    // replacement and any flatten/redaction leftovers are unreachable from
    // the catalog yet would still be serialized (pdf-lib writes every
    // indirect object in the context). Fail-open: gcOrphansWithAudit refuses
    // (audit row `export-gc-failed`) instead of ever breaking the save. The
    // pendingBurn intermediate above intentionally skips this — the burn
    // finisher runs its own sweep on the rebuilt document before ITS save.
    gcOrphansWithAudit(doc, input.fileName, 'export');
    const bytes = await savePdfBytes(doc, { form });
    logAction('export', input.fileName, `${pages.length} pages, ${annotations.length} annotations`);
    return { bytes, stats };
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
    // S-06 — the merged output keeps the BASE document's catalog verbatim
    // (copyPages copies only the appended file's page subtrees), so hostile
    // run-on-open content would persist untouched: scrub catalog /OpenAction,
    // /AA, the /Names /JavaScript tree and non-/URI outline actions. Their
    // dictionaries become unreachable — the GC pass below sweeps the
    // payloads. One audit row when anything was removed.
    const scrubbed = scrubMergedBaseCatalog(base);
    if (scrubbed > 0) logAction('sanitize-catalog', appendName, `scrubbed:${scrubbed}`);
    const startIndex = base.getPageCount();
    const indices = append.getPageIndices();
    const copied = await base.copyPages(append, indices);
    let strippedActions = 0;
    const addedPages: PageInfo[] = [];
    copied.forEach((page, i) => {
      base.addPage(page);
      // SEC-1: the appended file's annotations are untrusted input too.
      strippedActions += sanitizePageActiveContent(base, page.node);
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
    if (strippedActions > 0) logAction('sanitize-actions', appendName, `defused:${strippedActions}`);
    await ensureFontFileLength1(base); // copied pages may carry source font programs
    // S-01/S-06 — sweep the scrubbed-catalog payloads and any other orphans
    // before the final serialize (fail-open — see reachabilityGc).
    gcOrphansWithAudit(base, appendName, 'merge');
    const bytes = await savePdfBytes(base);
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
    const sourceCount = source.getPageCount();
    // Online2PDF parity: -1 marks a BLANK page inserted at that position
    // (parsePageSpec's `0` token); everything else must be a valid source index.
    const seq = pageIndices.filter((i) => i === -1 || (i >= 0 && i < sourceCount));
    if (!seq.some((i) => i >= 0)) throw new PdfEditError(ERROR_CODES.INVALID_RANGE, 'Page range out of bounds');
    // E-05 — mirror the Task-65 rebuild batching (exportModifiedPdfCore):
    // copyPages runs in runs of consecutive UNIQUE indices, and a repeated
    // index always starts a NEW run. pdf-lib's per-call copier identity-
    // caches objects, so duplicate indices inside ONE call would share a
    // single page dict (rotation/crop mutation cross-talk); each duplicate
    // gets a fresh copier instead and owns an independent page dict.
    // Blanks (-1) flush the current run and materialize a real empty page,
    // sized from the nearest copied page (previous, else next real index,
    // else A4) so inserted separators match the surrounding layout.
    let strippedActions = 0;
    let run: number[] = [];
    const seen = new Set<number>();
    let lastW = 0;
    let lastH = 0;
    const flushRun = async (): Promise<void> => {
      if (!run.length) return;
      const copied = await target.copyPages(source, run);
      for (const p of copied) {
        target.addPage(p);
        // SEC-1: extracted pages keep the source's annotation dictionaries.
        strippedActions += sanitizePageActiveContent(target, p.node);
        lastW = p.getWidth();
        lastH = p.getHeight();
      }
      run = [];
      seen.clear();
    };
    for (let pos = 0; pos < seq.length; pos++) {
      const idx = seq[pos];
      if (idx < 0) {
        await flushRun();
        let w = lastW;
        let h = lastH;
        if (!w || !h) {
          for (let k = pos + 1; k < seq.length; k++) {
            if (seq[k] >= 0) {
              const size = source.getPage(seq[k]).getSize();
              w = size.width;
              h = size.height;
              break;
            }
          }
        }
        if (!w || !h) {
          w = 595;
          h = 842;
        }
        target.addPage([Math.round(w), Math.round(h)]);
        continue;
      }
      if (seen.has(idx)) await flushRun();
      seen.add(idx);
      run.push(idx);
    }
    await flushRun();
    if (strippedActions > 0) logAction('sanitize-actions', 'extract-pages', `defused:${strippedActions}`);
    await ensureFontFileLength1(target); // copied pages may carry source font programs
    // S-01 — sweep orphans left by the per-page sanitize before the final
    // serialize (fail-open — see reachabilityGc).
    gcOrphansWithAudit(target, 'extract-pages', 'extract');
    return await savePdfBytes(target);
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
    return await savePdfBytes(doc);
  } catch (error) {
    throw wrapError(ERROR_CODES.EXPORT_FAILED, error, 'imagesToPdfBytes');
  }
}

// ---- text-edit burn resolution helpers (shared with the rasterize.ts finisher) ----

/** Raster resolution for burned text-edit pages — crisp text, moderate size.
 *  These are only FALLBACKS: the user's Settings → Save & Export values
 *  (EditorPrefs.burnDpi/burnJpegQuality) ride in through ExportInput. */
const BURN_DPI = 200;
const BURN_JPEG_QUALITY = 0.92;

const BURN_DPI_MIN = 96;
const BURN_DPI_MAX = 400;
const BURN_QUALITY_MIN = 0.4;

/** Clamps the ExportInput dpi (96..400, rounded); invalid → default. Exported
 *  for the burn harness (verify_burn_failopen.ts). */
export function resolveBurnDpi(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return BURN_DPI;
  return Math.round(Math.min(BURN_DPI_MAX, Math.max(BURN_DPI_MIN, v)));
}

/** Clamps the ExportInput JPEG quality (0.4..1); invalid → default. Exported
 *  for the burn harness (verify_burn_failopen.ts). */
export function resolveBurnQuality(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return BURN_JPEG_QUALITY;
  return Math.min(1, Math.max(BURN_QUALITY_MIN, v));
}

/**
 * Final page indices carrying Edit-Text annotations. Both halves of an edit
 * (whiteout cover + replacement text) are tagged origin:'textedit' by
 * commitTextEdit, so ANY flagged annotation marks its page for burning —
 * including the erase-only path (empty replacement → cover only).
 */
export function collectTextEditedPages(annotations: AnyAnnotation[]): Set<number> {
  const set = new Set<number>();
  for (const a of annotations) {
    if (a.origin === 'textedit') set.add(a.pageIndex);
  }
  return set;
}

