// Bookmarks (document outline) engine — load + write ISO 32000-1 §12.3.3
// /Outlines trees with pdf-lib's low-level object model (no new dependency,
// ADR-0001). Task 91.
//
// Editor model: a FLAT list with nesting levels (0..3). Item at level L is a
// child of the nearest earlier item with level L-1 — the same mental model the
// drawer edits (indent/outdent/move) and the cheapest round-trip shape.
//
// Load: walks the catalog /Outlines chain (First/Next/Count), resolving each
// item's destination — a direct /Dest array ([page /Fit …]), a named /Dest
// string resolved through the catalog /Dests name tree (ISO 32000-1 §7.7.3),
// or a /A GoTo action with /D. Unresolvable destinations still list (page
// falls back to 0) — the user can re-point them.

import { PDFDocument, PDFDict, PDFArray, PDFName, PDFNumber, PDFRef, PDFString, PDFHexString, PDFContext } from 'pdf-lib';

export const MAX_BOOKMARK_LEVEL = 3;

/** One row of the editor's flat outline model. */
export interface BookmarkItem {
  id: string;
  title: string;
  /** 0-based index into the CURRENT pages array (store order). */
  pageIndex: number;
  /** nesting depth 0..3 */
  level: number;
}

/** A parsed outline entry as read from the document. */
interface RawOutlineEntry {
  title: string;
  /** raw /Dest value — narrowed with instanceof when resolved */
  destValue: unknown;
  actionDict: PDFDict | null;
  /** tree depth (0 = top level) — becomes the editor level directly */
  level: number;
  ref: PDFRef;
}

function decodeTitle(dict: PDFDict): string {
  const t = dict.lookupMaybe(PDFName.of('Title'), PDFString, PDFHexString);
  if (!t) return '';
  try {
    return t.decodeText() || '';
  } catch {
    return '';
  }
}

/** Resolve a /Dest to a 0-based page position in the loaded document. */
function destToPageIndex(doc: PDFDocument, dest: PDFArray | null): number | null {
  if (!dest) return null;
  const first = dest.get(0);
  if (!(first instanceof PDFRef)) return null;
  const pages = doc.getPages();
  const idx = pages.findIndex((p) => p.ref.objectNumber === first.objectNumber);
  return idx >= 0 ? idx : null;
}

/** Named destination lookup through the catalog /Dests name tree (§7.7.3). */
function lookupNamedDest(doc: PDFDocument, name: string): PDFArray | null {
  const destsRef = doc.catalog.get(PDFName.of('Dests'));
  if (!destsRef) return null;
  const dests = doc.context.lookupMaybe(destsRef, PDFDict);
  if (!dests) return null;
  // /Dests dictionary form: /Name → dest array (legacy §3.6.3 form)
  const direct = dests.get(PDFName.of(name));
  if (direct instanceof PDFArray) return direct;
  if (direct instanceof PDFDict) {
    const d = direct.get(PDFName.of('D'));
    if (d instanceof PDFArray) return d;
  }
  // /Dests name-tree form: /Names array of [key, value] pairs
  const namesArr = dests.get(PDFName.of('Names'));
  if (namesArr instanceof PDFArray) {
    for (let i = 0; i + 1 < namesArr.size(); i += 2) {
      const key = namesArr.lookupMaybe(i, PDFString, PDFHexString);
      if (key) {
        try {
          if (key.decodeText() === name) {
            const val = namesArr.get(i + 1);
            if (val instanceof PDFArray) return val;
            if (val instanceof PDFDict) {
              const d = val.get(PDFName.of('D'));
              if (d instanceof PDFArray) return d;
            }
          }
        } catch {
          // non-text key — skip
        }
      }
    }
  }
  return null;
}

/** Walk the outline tree depth-first, tracking editor levels. */
function walkOutline(
  doc: PDFDocument,
  node: PDFDict,
  ref: PDFRef,
  level: number,
  out: RawOutlineEntry[],
  visited: Set<number>,
): void {
  if (visited.has(ref.objectNumber) || level > MAX_BOOKMARK_LEVEL) return;
  visited.add(ref.objectNumber);
  out.push({
    title: decodeTitle(node),
    destValue: node.get(PDFName.of('Dest')),
    actionDict: node.lookupMaybe(PDFName.of('A'), PDFDict) ?? null,
    level,
    ref,
  });
  const firstRef = node.get(PDFName.of('First'));
  if (firstRef instanceof PDFRef) {
    const child = doc.context.lookupMaybe(firstRef, PDFDict);
    if (child) walkOutline(doc, child, firstRef, level + 1, out, visited);
  }
  const nextRef = node.get(PDFName.of('Next'));
  if (nextRef instanceof PDFRef) {
    const sibling = doc.context.lookupMaybe(nextRef, PDFDict);
    if (sibling) walkOutline(doc, sibling, nextRef, level, out, visited);
  }
}

/** Read the document's existing outline into the flat editor model. */
export async function loadBookmarks(pdfBytes: Uint8Array): Promise<BookmarkItem[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return [];
  }
  if (doc.isEncrypted) return [];
  const outlinesRef = doc.catalog.get(PDFName.of('Outlines'));
  if (!outlinesRef) return [];
  const outlines = doc.context.lookupMaybe(outlinesRef, PDFDict);
  if (!outlines) return [];
  const rootRef = outlines.get(PDFName.of('First'));
  if (!rootRef) return [];
  const raw: RawOutlineEntry[] = [];
  const visited = new Set<number>();
  if (rootRef instanceof PDFRef) {
    const child = doc.context.lookupMaybe(rootRef, PDFDict);
    if (child) walkOutline(doc, child, rootRef, 0, raw, visited);
  } else if (rootRef instanceof PDFDict) {
    walkOutline(doc, rootRef, PDFRef.of(0, 0), 0, raw, visited);
  }

  return raw.map((e, i) => {
    let page: number | null = null;
    const dest = e.destValue;
    if (dest instanceof PDFArray) {
      page = destToPageIndex(doc, dest);
    } else if (dest instanceof PDFString || dest instanceof PDFHexString) {
      const name = (() => {
        try {
          return dest.decodeText();
        } catch {
          return null;
        }
      })();
      if (name) page = destToPageIndex(doc, lookupNamedDest(doc, name));
    }
    if (page === null && e.actionDict) {
      // /A << /S /GoTo /D … >>
      const s = e.actionDict.get(PDFName.of('S'));
      const isGoTo = s instanceof PDFName && s.asString().replace(/^\//, '') === 'GoTo';
      if (isGoTo) {
        const d = e.actionDict.get(PDFName.of('D'));
        if (d instanceof PDFArray) page = destToPageIndex(doc, d);
        else if (d instanceof PDFString || d instanceof PDFHexString) {
          try {
            page = destToPageIndex(doc, lookupNamedDest(doc, d.decodeText()));
          } catch {
            page = null;
          }
        }
      }
    }
    return {
      id: `bm-${i}-${e.ref.objectNumber}`,
      title: e.title || `Bookmark ${i + 1}`,
      pageIndex: Math.max(0, page ?? 0),
      level: e.level,
    };
  });
}

/**
 * Write the flat list into the document as an ISO 32000-1 §12.3.3 outline
 * tree, replacing any existing /Outlines. Page indices clamp into range;
 * items whose target page cannot be resolved still emit (clamped) so no
 * user edit is silently dropped.
 */
export async function writeBookmarks(doc: PDFDocument, items: BookmarkItem[]): Promise<void> {
  const context: PDFContext = doc.context;
  const pages = doc.getPages();
  const pageRefOf = (idx: number): PDFRef => pages[Math.max(0, Math.min(pages.length - 1, idx))].ref;

  // Build the parent/child structure from the flat list.
  interface Node {
    item: BookmarkItem;
    ref: PDFRef;
    parent: number; // index into nodes, -1 = root
    children: number[];
  }
  const nodes: Node[] = [];
  const stack: number[] = []; // node indices by level
  for (const item of items) {
    const level = Math.max(0, Math.min(MAX_BOOKMARK_LEVEL, Math.floor(item.level)));
    while (stack.length > level) stack.pop();
    const parent = stack.length > 0 ? stack[stack.length - 1] : -1;
    const ref = context.nextRef();
    const idx = nodes.length;
    nodes.push({ item: { ...item, level }, ref, parent, children: [] });
    if (parent >= 0) nodes[parent].children.push(idx);
    stack.length = level;
    stack.push(idx);
  }

  const siblingsOf = (n: Node): number[] => {
    if (n.parent < 0) return nodes.map((m, i) => (m.parent < 0 ? i : -1)).filter((i) => i >= 0);
    return nodes[n.parent].children;
  };
  const countDescendants = (n: Node): number =>
    n.children.reduce((acc, c) => acc + 1 + countDescendants(nodes[c]), 0);

  const makeItemDict = (n: Node, pos: number, sib: number[]): PDFDict => {
    const dict = context.obj({}) as PDFDict;
    dict.set(PDFName.of('Title'), PDFString.of(n.item.title.slice(0, 200) || 'Bookmark'));
    dict.set(PDFName.of('Parent'), n.parent >= 0 ? nodes[n.parent].ref : outlinesRef);
    const dest = context.obj([pageRefOf(n.item.pageIndex), PDFName.of('Fit')]);
    dict.set(PDFName.of('Dest'), dest);
    if (n.children.length > 0) {
      dict.set(PDFName.of('First'), nodes[n.children[0]].ref);
      dict.set(PDFName.of('Last'), nodes[n.children[n.children.length - 1]].ref);
      dict.set(PDFName.of('Count'), PDFNumber.of(countDescendants(n)));
    }
    if (pos > 0) dict.set(PDFName.of('Prev'), nodes[sib[pos - 1]].ref);
    if (pos < sib.length - 1) dict.set(PDFName.of('Next'), nodes[sib[pos + 1]].ref);
    return dict;
  };

  if (nodes.length === 0) {
    doc.catalog.delete(PDFName.of('Outlines'));
    return;
  }

  const outlinesRef = context.nextRef();
  // assign() fills the pre-allocated refs — parent links need the refs to
  // exist before any dict is serialized, so every ref comes from nextRef().
  nodes.forEach((n, i) => {
    const sib = siblingsOf(n);
    const pos = sib.indexOf(i);
    context.assign(n.ref, makeItemDict(n, pos, sib));
  });
  const roots = nodes.map((n, i) => (n.parent < 0 ? i : -1)).filter((i) => i >= 0);
  const outlinesDict = context.obj({}) as PDFDict;
  outlinesDict.set(PDFName.of('Type'), PDFName.of('Outlines'));
  outlinesDict.set(PDFName.of('First'), nodes[roots[0]].ref);
  outlinesDict.set(PDFName.of('Last'), nodes[roots[roots.length - 1]].ref);
  outlinesDict.set(PDFName.of('Count'), PDFNumber.of(roots.reduce((acc, r) => acc + 1 + countDescendants(nodes[r]), 0)));
  context.assign(outlinesRef, outlinesDict);
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}
