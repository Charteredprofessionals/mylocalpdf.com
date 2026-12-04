// imageReplace.ts — Task 26: in-place image XObject replacement (Acrobat
// "Edit Image" semantics, per the user's Acrobat Pro technical analysis).
//
// Pipeline:
//   ANALYZE  — parse a page's /Resources /XObject dict for /Subtype /Image
//              entries, then scan the decoded content streams for their
//              placement: a q/Q-bracketed CTM stack tracks `cm`, and every
//              `/Name Do` whose name resolves to an image paints the unit
//              square through that CTM — the transformed corners give the
//              image's bbox in DEFAULT user space (rotation-independent),
//              which we also map into display space for the editor UI.
//   REPLACE  — at export, the replacement image is embedded with pdf-lib
//              (embedJpg/embedPng) and the page's XObject dict entry is
//              REPOINTED to the new stream: an in-place dict swap. The old
//              image object becomes orphaned; the content stream (its `cm`
//              placement) is untouched, so position and size are preserved
//              exactly. Stretching is avoided upstream: the UI composites
//              the replacement onto a canvas matching the ORIGINAL image's
//              aspect ratio (letterbox) before it is stored, so the old
//              placement shows the new pixels undistorted.
//
// Honest limits (documented): the same original page copied to multiple
// final pages shares XObject refs — a replacement applies to every copy;
// JBIG2/CCITT-encoded images are listed but only paintable via their
// existing appearance (replacement re-encodes to JPEG/PNG, which is
// always decodable); SMask/soft-mask transparency of the ORIGINAL is not
// transferred to the replacement (the replacement carries its own).

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { tokenize } from './redact';
import { registerImageAnalysisInvalidator } from './imageReplaceShared';
import { assertActualSize } from './limits';
import type { Rotation } from '@/state/types';

export interface ImagePlacement {
  /** XObject dict key, e.g. "Im0". */
  name: string;
  /** Embedded pixel dimensions from the image dict. */
  width: number;
  height: number;
  bitsPerComponent: number;
  colorSpace: string;
  /** /Filter as a printable string (e.g. "DCTDecode", "FlateDecode"). */
  filter: string;
  /** Union of all placements, unrotated DEFAULT user space (y-up). */
  userRect: { x: number; y: number; width: number; height: number };
  /** Same rect in editor display space (top-left origin, rotation applied). */
  displayRect: { x: number; y: number; width: number; height: number };
  /** Number of Do invocations found for this image on the page. */
  placements: number;
}

export interface ImageReplacement {
  id: string;
  /** FINAL page index (same convention as annotations). */
  pageIndex: number;
  imageName: string;
  /** Display-space placement shown in the editor (pre-rotation mapping). */
  bbox: { x: number; y: number; width: number; height: number };
  /** data:image/jpeg|png;base64,… — already letterboxed to original aspect. */
  dataUrl: string;
  fileName: string;
}

// ---------------------------------------------------------------------------
// low-level helpers (redact.ts patterns)
// ---------------------------------------------------------------------------

function lookupObj(doc: PDFDocument, obj: unknown): unknown {
  if (obj instanceof PDFRef) {
    try {
      return doc.context.lookup(obj);
    } catch {
      return undefined;
    }
  }
  return obj;
}

function numOf(v: unknown): number | null {
  if (v && typeof v === 'object' && 'asNumber' in (v as object)) {
    const n = (v as { asNumber: () => number }).asNumber();
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function nameStr(v: unknown): string {
  if (v && typeof v === 'object' && 'asString' in (v as object)) {
    try {
      // pdf-lib's PDFName.asString() KEEPS the leading "/" (e.g. "/Image") —
      // normalize so subtype/filter comparisons are slash-free
      const s = (v as { asString: () => string }).asString();
      return s.startsWith('/') ? s.slice(1) : s;
    } catch {
      return '';
    }
  }
  return '';
}

function filterToString(doc: PDFDocument, v: unknown): string {
  const o = lookupObj(doc, v);
  if (!o) return '';
  const single = nameStr(o);
  if (single) return single;
  if (o instanceof PDFArray) {
    const parts: string[] = [];
    for (let i = 0; i < o.size(); i++) parts.push(nameStr(lookupObj(doc, o.get(i))));
    return parts.filter(Boolean).join('+');
  }
  return '';
}

/** 3x2 matrix multiply m1 * m2 (column vectors — m2 applied first). */
function mul(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyM(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function resolveResources(doc: PDFDocument, pageNode: PDFDict): PDFDict | null {
  let node: unknown = pageNode;
  let guard = 0;
  while (node instanceof PDFDict && guard++ < 32) {
    const res = lookupObj(doc, node.get(PDFName.of('Resources')));
    if (res instanceof PDFDict) return res;
    node = lookupObj(doc, node.get(PDFName.of('Parent')));
  }
  return null;
}

/** user rect (unrotated, y-up) → display rect (top-left origin) — exact
 * inverse of geometry.displayRectToUser. `viewX/viewY` subtract the page's
 * user-space view origin before the rotation math (Bug-Hunt A3). */
export function userRectToDisplay(
  x: number,
  y: number,
  width: number,
  height: number,
  pageWidth: number,
  pageHeight: number,
  rotation: Rotation,
  viewX = 0,
  viewY = 0,
): { x: number; y: number; width: number; height: number } {
  const xu = x - viewX;
  const yu = y - viewY;
  switch (rotation) {
    case 90:
      return { x: yu, y: xu, width: height, height: width };
    case 180:
      // Bug-Hunt A3 — mirror of the corrected display→user 180 mapping:
      // display y follows user y (no flip) on 180°-rotated pages.
      return { x: pageWidth - xu - width, y: yu, width, height };
    case 270:
      return { x: pageHeight - yu - height, y: pageWidth - xu - width, width: height, height: width };
    default:
      return { x: xu, y: pageHeight - yu - height, width, height };
  }
}

// ---------------------------------------------------------------------------
// analysis (cached per file version)
// ---------------------------------------------------------------------------

let cacheToken = 0;
let cachedDoc: PDFDocument | null = null;
let cachedDocToken = -1;
const pageCache = new Map<number, ImagePlacement[]>();

/** Call whenever the source file changes (new file opened / restored). */
// Task 51: the invalidator lives in the pdf-lib-free seam module (the store
// imports IT, not this engine); this registration runs when the engine loads.
registerImageAnalysisInvalidator(() => {
  cacheToken++;
  pageCache.clear();
  cachedDoc = null;
});
export { invalidateImageAnalysis } from './imageReplaceShared';

async function getAnalyzeDoc(bytes: Uint8Array): Promise<PDFDocument> {
  if (cachedDoc && cachedDocToken === cacheToken) return cachedDoc;
  cachedDoc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  cachedDocToken = cacheToken;
  return cachedDoc;
}

function decodeStreamBytes(doc: PDFDocument, stream: PDFStream): Uint8Array | null {
  try {
    if (stream instanceof PDFRawStream) {
      const decoded = decodePDFRawStream(stream).decode();
      // Post-decode ceiling (tech-debt #18 / audit SEC-B4): this output only
      // ever feeds tokenize(), so a flate bomb must stop here rather than be
      // scanned. The assert deliberately sits inside this catch — the module
      // contract is "analysis never throws, errors surface as an empty list",
      // so the limit refusal degrades exactly like any undecodable stream.
      // Sync context: the decode's own allocation spike is bounded only by the
      // streaming path used on the redaction/export side.
      assertActualSize('page content stream (image analysis)', decoded.length);
      return decoded;
    }
    const getter = (stream as unknown as { getContents?: () => Uint8Array }).getContents;
    if (typeof getter === 'function') return getter.call(stream);
    void doc;
    return null;
  } catch {
    return null;
  }
}

function pageContentBytes(doc: PDFDocument, pageNode: PDFDict): Uint8Array[] {
  const out: Uint8Array[] = [];
  const walk = (node: PDFDict, depth: number): void => {
    if (depth > 16) return;
    const contents = lookupObj(doc, node.get(PDFName.of('Contents')));
    if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const s = lookupObj(doc, contents.get(i));
        if (s instanceof PDFStream) {
          const b = decodeStreamBytes(doc, s);
          if (b) out.push(b);
        }
      }
      return;
    }
    if (contents instanceof PDFStream) {
      const b = decodeStreamBytes(doc, contents);
      if (b) out.push(b);
    }
  };
  walk(pageNode, 0);
  return out;
}

/**
 * List every embedded image XObject placed on a page, with pixel dims and
 * placement rects in user + display space. Never throws — errors surface as
 * an empty list so a malformed page cannot break the editor.
 */
export async function analyzePageImages(
  bytes: Uint8Array,
  pageIndex: number,
  extraRotation: Rotation = 0,
): Promise<ImagePlacement[]> {
  const hit = pageCache.get(pageIndex);
  if (hit) return hit;
  try {
    const doc = await getAnalyzeDoc(bytes);
    const page = doc.getPage(pageIndex);
    const pageNode = page.node;
    const resources = resolveResources(doc, pageNode);
    const images = new Map<string, { width: number; height: number; bpc: number; cs: string; filter: string }>();
    if (resources) {
      const xobj = lookupObj(doc, resources.get(PDFName.of('XObject')));
      if (xobj instanceof PDFDict) {
        for (const [key, val] of xobj.asMap().entries()) {
          const stream = lookupObj(doc, val);
          if (!(stream instanceof PDFStream)) continue;
          const sub = nameStr(lookupObj(doc, stream.dict.get(PDFName.of('Subtype'))));
          if (sub !== 'Image') continue;
          const w = numOf(lookupObj(doc, stream.dict.get(PDFName.of('Width')))) ?? 0;
          const h = numOf(lookupObj(doc, stream.dict.get(PDFName.of('Height')))) ?? 0;
          if (!(w > 0 && h > 0)) continue;
          // expose the key WITHOUT the leading slash (UI + store + hook names)
          images.set(key.asString().replace(/^\//, ''), {
            width: w,
            height: h,
            bpc: numOf(lookupObj(doc, stream.dict.get(PDFName.of('BitsPerComponent')))) ?? 8,
            cs: nameStr(lookupObj(doc, stream.dict.get(PDFName.of('ColorSpace')))) || 'Unknown',
            filter: filterToString(doc, stream.dict.get(PDFName.of('Filter'))),
          });
        }
      }
    }
    const result: ImagePlacement[] = [];
    if (images.size > 0) {
      const rot = ((doc.getPage(pageIndex).getRotation().angle % 360) + 360) % 360;
      // extraRotation folds the session's user-applied rotation in so the
      // display rect matches the canvas the user hit-tested against.
      const rotNorm = ((rot + extraRotation) % 360) as Rotation;
      // Bug-Hunt A2 — display space is the pdf.js VIEW (CropBox-derived), not
      // the MediaBox: dims and origin come from the crop box (falls back to
      // MediaBox when absent), and the origin rides into the display mapping.
      let box: { x: number; y: number; width: number; height: number };
      try {
        box = page.getCropBox();
      } catch {
        box = { x: 0, y: 0, ...page.getSize() };
      }
      const pw = box.width;
      const ph = box.height;
      const viewX = box.x;
      const viewY = box.y;
      const bboxes = new Map<string, { x0: number; y0: number; x1: number; y1: number; n: number }>();
      for (const bytesChunk of pageContentBytes(doc, pageNode)) {
        let ctm: number[] | null = [1, 0, 0, 1, 0, 0];
        const stack: number[][] = [];
        const toks = tokenize(bytesChunk);
        let pending: number[] = [];
        let prevName = '';
        for (const tok of toks) {
          if (tok.t === 'num') {
            pending.push(tok.v);
            if (pending.length > 6) pending.shift();
            continue;
          }
          if (tok.t === 'name') {
            prevName = tok.v;
            pending = [];
            continue;
          }
          if (tok.t !== 'op') {
            prevName = '';
            pending = [];
            continue;
          }
          const op = tok.v;
          if (op === 'q' && ctm) {
            stack.push(ctm);
          } else if (op === 'Q') {
            ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
          } else if (op === 'cm' && pending.length === 6 && ctm) {
            // PDF spec 8.3.2: CTM' = CTM × M — the NEW matrix maps coordinates
            // FIRST, then the existing CTM. (mul(old, new) with column vectors.)
            ctm = mul(ctm, pending);
          } else if (op === 'Do' && ctm) {
            // tokenizer names may or may not carry the leading "/" — normalize
            const nm = prevName.replace(/^\//, '');
            if (images.has(nm)) {
              const corners = [
                applyM(ctm, 0, 0),
                applyM(ctm, 1, 0),
                applyM(ctm, 1, 1),
                applyM(ctm, 0, 1),
              ];
              const xs = corners.map((c) => c[0]);
              const ys = corners.map((c) => c[1]);
              const bb = bboxes.get(nm);
              const nx0 = Math.min(...xs), ny0 = Math.min(...ys);
              const nx1 = Math.max(...xs), ny1 = Math.max(...ys);
              bboxes.set(nm, bb
                ? { x0: Math.min(bb.x0, nx0), y0: Math.min(bb.y0, ny0), x1: Math.max(bb.x1, nx1), y1: Math.max(bb.y1, ny1), n: bb.n + 1 }
                : { x0: nx0, y0: ny0, x1: nx1, y1: ny1, n: 1 });
            }
          }
          prevName = '';
          pending = [];
        }
      }
      for (const [nm, meta] of images) {
        const bb = bboxes.get(nm);
        if (!bb) continue; // defined in resources but never painted here
        const disp = userRectToDisplay(bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0, pw, ph, rotNorm, viewX, viewY);
        result.push({
          name: nm,
          width: meta.width,
          height: meta.height,
          bitsPerComponent: meta.bpc,
          colorSpace: meta.cs,
          filter: meta.filter,
          userRect: { x: bb.x0, y: bb.y0, width: bb.x1 - bb.x0, height: bb.y1 - bb.y0 },
          displayRect: disp,
          placements: bb.n,
        });
      }
      // resource order for stable listing
      result.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    }
    pageCache.set(pageIndex, result);
    return result;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// export-time application
// ---------------------------------------------------------------------------

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; kind: 'jpg' | 'png' } | null {
  const m = /^data:image\/(jpeg|png);base64,([\s\S]+)$/.exec(dataUrl);
  if (!m) return null;
  const kind = m[1] === 'png' ? 'png' as const : 'jpg' as const;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, kind };
}

/**
 * Repoint each replacement's XObject dict entry to a freshly embedded image.
 * Runs BEFORE editor annotations are drawn so markups stay on top. Replacements
 * whose page/name no longer resolve are skipped (fail-open).
 */
export async function applyImageReplacements(
  doc: PDFDocument,
  replacements: ImageReplacement[],
): Promise<{ applied: number; skipped: number }> {
  let applied = 0;
  let skipped = 0;
  for (const rep of replacements) {
    try {
      if (rep.pageIndex < 0 || rep.pageIndex >= doc.getPageCount()) {
        skipped++;
        continue;
      }
      const page = doc.getPage(rep.pageIndex);
      const resources = resolveResources(doc, page.node);
      const xobj = resources ? lookupObj(doc, resources.get(PDFName.of('XObject'))) : undefined;
      if (!(xobj instanceof PDFDict)) {
        skipped++;
        continue;
      }
      // Resolve the ORIGINAL key object by string comparison — PDFName identity
      // semantics around the leading "/" are unreliable across construction paths.
      const wanted = rep.imageName.replace(/^\//, '');
      let targetKey: PDFName | null = null;
      for (const k of xobj.asMap().keys()) {
        if (k.asString().replace(/^\//, '') === wanted) {
          targetKey = k;
          break;
        }
      }
      if (!targetKey) {
        skipped++;
        continue;
      }
      const payload = dataUrlToBytes(rep.dataUrl);
      if (!payload) {
        skipped++;
        continue;
      }
      const img = payload.kind === 'png' ? await doc.embedPng(payload.bytes) : await doc.embedJpg(payload.bytes);
      xobj.set(targetKey, img.ref);
      applied++;
    } catch {
      skipped++;
    }
  }
  return { applied, skipped };
}

/** Deterministic-enough id for store entries. */
export { newReplacementId } from './imageReplaceShared';

/**
 * Browser-side compositing for a replacement file: contain-fit onto a white
 * canvas whose aspect matches the ORIGINAL placement (targetAspect = w/h), so
 * the untouched `cm` placement shows the new pixels without stretching.
 * Long side capped at maxDim; output is JPEG (documented limit: source alpha
 * composites over white).
 */
export async function compositeImageReplacement(
  file: File,
  targetAspect: number,
  maxDim = 1600,
): Promise<string> {
  const bmp = await createImageBitmap(file);
  try {
    const srcAspect = bmp.width / bmp.height;
    let w: number;
    let h: number;
    const needsLetterbox =
      Number.isFinite(targetAspect) &&
      targetAspect > 0 &&
      Math.abs(srcAspect - targetAspect) / targetAspect > 0.01;
    if (needsLetterbox) {
      if (targetAspect >= 1) {
        w = maxDim;
        h = Math.max(1, Math.round(maxDim / targetAspect));
      } else {
        h = maxDim;
        w = Math.max(1, Math.round(maxDim * targetAspect));
      }
    } else {
      if (srcAspect >= 1) {
        w = Math.min(maxDim, bmp.width);
        h = Math.max(1, Math.round(w / srcAspect));
      } else {
        h = Math.min(maxDim, bmp.height);
        w = Math.max(1, Math.round(h * srcAspect));
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / bmp.width, h / bmp.height);
    const dw = bmp.width * scale;
    const dh = bmp.height * scale;
    ctx.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    bmp.close?.();
  }
}
