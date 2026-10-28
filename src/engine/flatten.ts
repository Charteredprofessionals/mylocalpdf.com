// flatten.ts — Task 25: bake the SOURCE document's own /Annot objects into the
// page content stream on export (Acrobat-style "flatten annotations").
//
// Why: exportModifiedPdf draws the EDITOR's markups into the content stream,
// but annotation objects that already exist in the original file (comments,
// highlights, squares, FreeText, ink from other tools, source form widgets'
// neighbors) are copied verbatim by copyPages and stay INTERACTIVE overlay
// objects in the saved file. Users saving a "final" copy expect Acrobat-style
// flattening: every markup rendered onto the page and the /Annots removed.
//
// How it works:
//   1. For each page, walk /Annots; for every non-Link, non-Widget annotation
//      with a /AP /N normal appearance FORM stream, embed that appearance as a
//      Form XObject in the page /Resources and append
//      `q <cm> /FxN Do Q` to the page content, where cm maps the appearance
//      /BBox onto the annotation /Rect (composed with the AP /Matrix):
//         cm = RectMatrix · BBoxNormalize · APMatrix
//      Rect is in DEFAULT user space, so this is rotation-independent.
//   2. Rebuild /Annots keeping only entries that were intentionally left
//      interactive (Link) or that we cannot render faithfully (no appearance).
//   3. Hidden annots (F & 2) and /Popup windows are dropped: they render as
//      nothing and are pure viewer UI respectively.
//   4. AcroForm widgets are NOT touched here — pdf-lib's form.flatten() (the
//      exporter already runs it) burns widgets into content, including ours.
//
// Fail-open per annotation: anything unresolvable is kept as-is and counted,
// never silently discarded — a broken appearance must not lose annotations.

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib';

export interface FlattenStats {
  pagesTouched: number;
  annotsFlattened: number;
  annotsDropped: number;
  annotsKept: number;
}

/** Resolve direct objects and references (redact.ts pattern). */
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

/** 3x2 matrix multiply m1 * m2 (column vectors — m2 is applied first). */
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

function numOf(v: unknown): number | null {
  if (typeof v === 'object' && v !== null && 'asNumber' in v) {
    const n = (v as { asNumber: () => number }).asNumber();
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function numArray(doc: PDFDocument, v: unknown, n: number): number[] | null {
  const arr = lookupObj(doc, v);
  if (!(arr instanceof PDFArray) || arr.size() !== n) return null;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = numOf(lookupObj(doc, arr.get(i)));
    if (x === null) return null;
    out.push(x);
  }
  return out;
}

function fmtNum(n: number): string {
  const s = n.toFixed(6).replace(/\.?0+$/, '');
  return s === '-0' || s === '' ? '0' : s;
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

/** get-or-create page /Resources — a bare pdf-lib page may have none. */
function ensureResources(doc: PDFDocument, pageNode: PDFDict): PDFDict {
  const found = resolveResources(doc, pageNode);
  if (found) return found;
  const created = doc.context.obj({}) as PDFDict;
  pageNode.set(PDFName.of('Resources'), created);
  return created;
}

/**
 * Wrap an appearance stream as a standalone Form XObject and register it,
 * returning its ref. Reuses the stream's own /Resources so fonts/shadings
 * inside the appearance keep working.
 */
function registerAppearanceXObject(
  doc: PDFDocument,
  ap: PDFStream,
): PDFRef | null {
  const apDict = ap.dict;
  const resources = apDict.get(PDFName.of('Resources'));
  const bbox = apDict.get(PDFName.of('BBox'));
  if (!bbox) return null;

  let bytes: Uint8Array;
  if (ap instanceof PDFRawStream) {
    bytes = ap.getContents(); // still-encoded bytes; dict keeps its /Filter
  } else {
    // PDFContentStream / other in-memory pdf-lib stream
    const getter = (ap as unknown as { getContents?: () => Uint8Array }).getContents;
    if (typeof getter !== 'function') return null;
    bytes = getter.call(ap);
  }

  // /Filter + /DecodeParms MUST travel with the raw bytes — dropping them
  // turns Flate-encoded appearance streams (pdf-lib widgets) into garbage
  const filter = apDict.get(PDFName.of('Filter'));
  const decodeParms = apDict.get(PDFName.of('DecodeParms'));
  const dict = doc.context.obj({
    Type: 'XObject',
    Subtype: 'Form',
    BBox: bbox,
    ...(resources ? { Resources: resources } : {}),
    ...(filter ? { Filter: filter } : {}),
    ...(decodeParms ? { DecodeParms: decodeParms } : {}),
    Length: bytes.length,
  });
  const stream = PDFRawStream.of(dict as PDFDict, bytes);
  return doc.context.register(stream);
}

/** Append paint ops to the page's /Contents without touching existing streams. */
function appendContentOps(doc: PDFDocument, pageNode: PDFDict, ops: string): void {
  const stream = PDFRawStream.of(
    doc.context.obj({ Length: ops.length }) as PDFDict,
    new TextEncoder().encode(ops),
  );
  const ref = doc.context.register(stream);
  const cur = lookupObj(doc, pageNode.get(PDFName.of('Contents')));
  const arr = PDFArray.withContext(doc.context);
  if (cur instanceof PDFArray) {
    cur.push(ref);
    return;
  }
  if (cur instanceof PDFRef) {
    arr.push(cur);
  } else if (cur instanceof PDFStream) {
    arr.push(doc.context.register(cur));
  }
  // NOTE: a page with no /Contents (bare pdf-lib page) just gets [new]
  arr.push(ref);
  pageNode.set(PDFName.of('Contents'), arr);
}

/**
 * Flatten every flattenable source annotation on every page. Idempotent:
 * a page without /Annots (or already flattened) is untouched.
 */
export async function flattenSourceAnnotations(doc: PDFDocument): Promise<FlattenStats> {
  const stats: FlattenStats = { pagesTouched: 0, annotsFlattened: 0, annotsDropped: 0, annotsKept: 0 };

  for (const page of doc.getPages()) {
    const pageNode = page.node;
    const annotsRaw = lookupObj(doc, pageNode.get(PDFName.of('Annots')));
    if (!(annotsRaw instanceof PDFArray) || annotsRaw.size() === 0) continue;

    // unique resource name base for this page
    const resources = ensureResources(doc, pageNode);
    // lazily created on first successful flattening — untouched pages must
    // not get a cosmetic empty /XObject dict
    let xobj: PDFDict | null =
      lookupObj(doc, resources.get(PDFName.of('XObject'))) instanceof PDFDict
        ? (lookupObj(doc, resources.get(PDFName.of('XObject'))) as PDFDict)
        : null;
    let fxCounter = 0;
    const freshName = (): string => {
      let name: string;
      do {
        name = `FzFlat${fxCounter++}`;
      } while (xobj && xobj.asMap().has(PDFName.of(name)));
      return name;
    };
    const ensureXObj = (): PDFDict => {
      if (!xobj) {
        xobj = doc.context.obj({}) as PDFDict;
        resources.set(PDFName.of('XObject'), xobj as PDFDict);
      }
      return xobj;
    };

    const keep: PDFRef[] = [];
    let touched = false;

    for (let i = 0; i < annotsRaw.size(); i++) {
      const entry = annotsRaw.get(i);
      const annot = lookupObj(doc, entry);
      const entryRef = entry instanceof PDFRef ? entry : null;

      if (!(annot instanceof PDFDict)) {
        if (entryRef) keep.push(entryRef);
        stats.annotsKept++;
        continue;
      }

      const subtype = lookupObj(doc, annot.get(PDFName.of('Subtype')));
      // pdf-lib's PDFName.asString() keeps the leading "/" — normalize
      const subRaw = subtype instanceof PDFName ? subtype.asString() : '';
      const sub = subRaw.startsWith('/') ? subRaw.slice(1) : subRaw;

      // Viewer-only windows die with their parent; links stay interactive.
      if (sub === 'Popup') {
        stats.annotsDropped++;
        continue;
      }
      if (sub === 'Link') {
        if (entryRef) keep.push(entryRef);
        stats.annotsKept++;
        continue;
      }
      // NOTE: Widgets are flattened here too (their value appearance is
      // painted and the widget object dropped). copyPages does NOT carry the
      // source /AcroForm dict into the rebuilt document, so form.flatten()
      // never sees source fields — burning their appearances here is the only
      // way "flatten on save" covers them. Fields the EDITOR created are added
      // after this step and still go through form.flatten() below.

      // Hidden (F bit 2) renders as nothing → drop it
      const flags = numOf(lookupObj(doc, annot.get(PDFName.of('F')))) ?? 0;
      if (Math.trunc(flags) & 2) {
        stats.annotsDropped++;
        continue;
      }

      try {
        const rect = numArray(doc, annot.get(PDFName.of('Rect')), 4);
        const apDict = lookupObj(doc, annot.get(PDFName.of('AP')));
        const nRaw = apDict instanceof PDFDict ? lookupObj(doc, apDict.get(PDFName.of('N'))) : undefined;
        if (!rect || !(nRaw instanceof PDFStream)) {
          if (entryRef) keep.push(entryRef);
          stats.annotsKept++;
          continue;
        }
        const [x0, y0, x1, y1] = rect;
        const w = x1 - x0;
        const h = y1 - y0;
        if (!(w > 0 && h > 0)) {
          if (entryRef) keep.push(entryRef);
          stats.annotsKept++;
          continue;
        }

        const bbox = numArray(doc, nRaw.dict.get(PDFName.of('BBox')), 4);
        if (!bbox) {
          if (entryRef) keep.push(entryRef);
          stats.annotsKept++;
          continue;
        }
        const [bx0, by0, bx1, by1] = bbox;
        const bw = bx1 - bx0;
        const bh = by1 - by0;
        if (!(bw > 0 && bh > 0)) {
          if (entryRef) keep.push(entryRef);
          stats.annotsKept++;
          continue;
        }
        const mRaw = numArray(doc, nRaw.dict.get(PDFName.of('Matrix')), 6);
        const apMatrix = mRaw ?? [1, 0, 0, 1, 0, 0];

        const fxRef = registerAppearanceXObject(doc, nRaw);
        if (!fxRef) {
          if (entryRef) keep.push(entryRef);
          stats.annotsKept++;
          continue;
        }
        const name = freshName();
        ensureXObj().set(PDFName.of(name), fxRef);

        // cm = RectM · BBoxNorm · APMatrix  (BBox normalized to unit square)
        const rectM = [w, 0, 0, h, x0, y0];
        const bboxNorm = [1 / bw, 0, 0, 1 / bh, -bx0 / bw, -by0 / bh];
        const cm = mul(mul(rectM, bboxNorm), apMatrix);
        appendContentOps(
          doc,
          pageNode,
          `q\n${fmtNum(cm[0])} ${fmtNum(cm[1])} ${fmtNum(cm[2])} ${fmtNum(cm[3])} ${fmtNum(cm[4])} ${fmtNum(cm[5])} cm\n/${name} Do\nQ\n`,
        );
        stats.annotsFlattened++;
        touched = true;
      } catch {
        // fail-open: keep the annotation rather than lose it
        if (entryRef) keep.push(entryRef);
        stats.annotsKept++;
      }
    }

    if (!touched && keep.length === annotsRaw.size()) continue;
    if (keep.length === 0) {
      pageNode.delete(PDFName.of('Annots'));
    } else {
      const arr = PDFArray.withContext(doc.context);
      for (const r of keep) arr.push(r);
      pageNode.set(PDFName.of('Annots'), arr);
    }
    if (touched) stats.pagesTouched++;
  }

  return stats;
}
