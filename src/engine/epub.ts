// EPUB reading engine (Task 93, v3.28.0) — 100% local per ADR-0001.
//
// Parses OCF/EPUB containers already in memory (JSZip — an existing
// dependency riding the dynamic import graph; no new packages), resolves the
// OPF spine into a chapter list, and renders each spine chapter's XHTML
// through a STRICT ALLOWLIST DOM walk. The sanitizer below is the security
// boundary for everything the reader displays:
//
//   - Every element it emits is constructed by THIS code (never copied) from
//     an allowlisted tag map, so <script>/<iframe>/<style>/event handlers
//     simply have no emission path.
//   - Attributes are copied one-by-one from a per-tag allowlist; everything
//     else (style/class/on*/srcset/...) is dropped. img src becomes a
//     data-epub-img PATH (never a URL the book chose); the reader resolves
//     those paths to locally-created blob: URLs (CSP img-src already allows
//     blob: — annotation thumbnails ride the same hole).
//   - <a href> is resolved: links INTO the book (spine chapters) become
//     data-epub-goto chapter indices; links OUT of the book pass through
//     isSafeLinkUrl (same http(s) allowlist the PDF /URI annots use) and open
//     in a new tab with rel=noopener. javascript:/data: hrefs have no path.
//
// Reader styling intentionally ignores the book's own CSS (arbitrary CSS
// cannot be trusted and would fight the app themes); semantic HTML keeps
// headings/quotes/lists/tables readable under the app's typography tokens.

import JSZip from 'jszip';
import { isSafeLinkUrl } from './sanitize';

export interface EpubChapter {
  /** Zip-internal path of the chapter document (OPF-relative resolved). */
  href: string;
  /** Display title: TOC entry when the spine item maps to one, else fallback. */
  title: string;
}

export interface EpubTocEntry {
  title: string;
  /** Index into book.chapters the entry points at (-1 when unresolvable). */
  chapter: number;
  level: number;
}

export interface EpubBook {
  fileName: string;
  title: string;
  author: string;
  chapters: EpubChapter[];
  toc: EpubTocEntry[];
  /** Opaque parse context (zip handle + path helpers) — NEVER persisted. */
  _ctx: EpubCtx;
  /** Stable progress key: name + size + spine length. */
  progressKey: string;
}

interface EpubCtx {
  zip: JSZip;
  /** Directory of the OPF inside the zip (with trailing slash or ''). */
  opfDir: string;
}

// ---------- zip path resolution ----------

/** Normalize a zip-internal path (resolve ../, collapse ./, strip leading /). */
function normalizeZipPath(p: string): string {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/** Join an OPF/chapter-relative href onto its base directory. */
function resolveAgainst(baseDir: string, href: string): string {
  const clean = href.split('#')[0];
  if (!clean) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return ''; // absolute URL / urn — not a zip path
  if (clean.startsWith('/')) return normalizeZipPath(clean);
  return normalizeZipPath(baseDir + clean);
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(0, i + 1) : '';
}

// ---------- text decode ----------

const textDecoder = new TextDecoder('utf-8');

async function readText(zip: JSZip, path: string): Promise<string | null> {
  const entry = zip.file(path);
  if (!entry) return null;
  try {
    return textDecoder.decode(await entry.async('uint8array'));
  } catch {
    return null;
  }
}

// ---------- OPF/TOC parsing ----------

function attr(el: Element, name: string): string {
  return el.getAttribute(name) ?? '';
}

function firstTag(root: Document | Element, tag: string): Element | null {
  return root.getElementsByTagName(tag)[0] ?? null;
}

/** Parse the OPF package: metadata + manifest + spine (in reading order). */
function parseOpf(opfText: string, opfDir: string): {
  title: string; author: string; chapters: EpubChapter[]; navHref: string | null; ncxHref: string | null;
} {
  const doc = new DOMParser().parseFromString(opfText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error('OPF package document is malformed');
  }
  const titleEl = doc.getElementsByTagName('dc:title')[0]
    ?? firstTag(doc, 'title');
  const authorEl = doc.getElementsByTagName('dc:creator')[0]
    ?? firstTag(doc, 'creator');

  // manifest: id -> {href, media-type, properties}
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  for (const item of Array.from(doc.getElementsByTagName('item'))) {
    const id = attr(item, 'id');
    const href = attr(item, 'href');
    if (!id || !href) continue;
    manifest.set(id, {
      href: resolveAgainst(opfDir, href),
      mediaType: attr(item, 'media-type'),
      properties: attr(item, 'properties'),
    });
  }

  // spine: reading order (itemrefs with linear=yes first, then the rest —
  // a non-linear item is still reachable; dropping it would lose chapters)
  const order: Array<{ id: string; linear: boolean }> = [];
  for (const ref of Array.from(doc.getElementsByTagName('itemref'))) {
    const idref = attr(ref, 'idref');
    if (idref && manifest.has(idref)) {
      order.push({ id: idref, linear: attr(ref, 'linear') !== 'no' });
    }
  }
  order.sort((a, b) => Number(b.linear) - Number(a.linear));

  let navHref: string | null = null;
  let ncxHref: string | null = null;
  for (const item of manifest.values()) {
    if (item.properties.split(/\s+/).includes('nav')) navHref = item.href;
    if (item.mediaType === 'application/x-dtbncx+xml') ncxHref = item.href;
  }
  // EPUB2 spine carries its NCX id in <spine toc="...">
  if (!ncxHref) {
    const spineEl = firstTag(doc, 'spine');
    const tocId = spineEl ? attr(spineEl, 'toc') : '';
    if (tocId && manifest.has(tocId)) ncxHref = manifest.get(tocId)!.href;
  }

  const chapters: EpubChapter[] = [];
  const seen = new Set<string>();
  for (const { id } of order) {
    const item = manifest.get(id)!;
    // spine documents are XHTML (media-type application/xhtml+xml or text/html)
    const isDoc = item.mediaType === 'application/xhtml+xml' || item.mediaType === 'text/html';
    if (!isDoc || !item.href || seen.has(item.href)) continue;
    seen.add(item.href);
    chapters.push({ href: item.href, title: '' });
  }

  return {
    title: (titleEl?.textContent ?? '').trim(),
    author: (authorEl?.textContent ?? '').trim(),
    chapters,
    navHref,
    ncxHref,
  };
}

/** EPUB3 nav document: ol > li > a (+ nested ol for levels). Parsed as HTML
 *  (forgiving): nav docs whose `epub:` prefix is undeclared would fail a
 *  strict XML parse and silently lose the whole TOC. */
function parseNavToc(navText: string, navDir: string, chapters: EpubChapter[]): EpubTocEntry[] {
  const doc = new DOMParser().parseFromString(navText, 'text/html');
  const indexByHref = new Map(chapters.map((c, i) => [c.href, i]));
  const out: EpubTocEntry[] = [];
  const navs = Array.from(doc.getElementsByTagName('nav'));
  const nav = navs.find((n) => (attr(n, 'epub:type') || attr(n, 'data-epub-type') || attr(n, 'type')) === 'toc') ?? navs[0];
  if (!nav) return [];
  const walk = (ol: Element, level: number) => {
    for (const li of Array.from(ol.children)) {
      if (li.localName !== 'li') continue;
      const a = li.getElementsByTagName('a')[0];
      if (a) {
        const href = resolveAgainst(navDir, attr(a, 'href'));
        out.push({ title: (a.textContent ?? '').trim() || 'Untitled', chapter: indexByHref.get(href) ?? -1, level });
      }
      const nested = li.getElementsByTagName('ol')[0];
      if (nested) walk(nested, Math.min(level + 1, 3));
    }
  };
  const root = nav.getElementsByTagName('ol')[0];
  if (root) walk(root, 0);
  return out;
}

/** EPUB2 toc.ncx: navMap > navPoint(navLabel/text + content src). */
function parseNcxToc(ncxText: string, ncxDir: string, chapters: EpubChapter[]): EpubTocEntry[] {
  const doc = new DOMParser().parseFromString(ncxText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return [];
  const indexByHref = new Map(chapters.map((c, i) => [c.href, i]));
  const out: EpubTocEntry[] = [];
  const walk = (parent: Element, level: number) => {
    for (const np of Array.from(parent.children)) {
      if (np.localName !== 'navPoint') continue;
      const label = np.getElementsByTagName('text')[0]?.textContent ?? '';
      const src = np.getElementsByTagName('content')[0]?.getAttribute('src') ?? '';
      const href = resolveAgainst(ncxDir, src);
      out.push({ title: label.trim() || 'Untitled', chapter: indexByHref.get(href) ?? -1, level });
      walk(np, Math.min(level + 1, 3));
    }
  };
  const navMap = firstTag(doc, 'navMap');
  if (navMap) walk(navMap, 0);
  return out;
}

// ---------- chapter rendering (allowlist sanitizer) ----------

/** Tags the reader may emit; everything else is unwrapped (children kept) or
 *  dropped (script/…). Values map to emitted tag names (keep = same name). */
const ALLOWED_TAGS: Record<string, string | null> = {
  p: 'p', br: 'br', hr: 'hr',
  h1: 'h3', h2: 'h3', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', // book h1/h2 don't outrank the reader's own title
  em: 'em', i: 'em', strong: 'strong', b: 'strong', u: 'u', s: 's', small: 'small',
  sup: 'sup', sub: 'sub', code: 'code', pre: 'pre', kbd: 'kbd', q: 'q', cite: 'cite',
  blockquote: 'blockquote',
  ul: 'ul', ol: 'ol', li: 'li', dl: 'dl', dt: 'dt', dd: 'dd',
  table: 'table', thead: 'thead', tbody: 'tbody', tfoot: 'tbody', tr: 'tr', th: 'th', td: 'td',
  img: 'img', figure: 'figure', figcaption: 'figcaption',
  a: 'a', span: 'span', div: 'p', // bare divs are containers — map to paragraphs for spacing
  section: 'div', article: 'div', aside: 'div', header: 'div', footer: 'div', main: 'div',
  ruby: 'ruby', rt: 'rt', rp: 'rp',
};

/** Per-tag attribute allowlist. `href`/`src` are resolved separately (links →
 *  data-epub-goto / safe external, images → data-epub-img placeholders with
 *  dimension clamps applied in the img branch). */
const ALLOWED_ATTRS: Record<string, string[]> = {
  img: ['alt'],
  a: [], // href handled by the link resolver
  ol: [], // start handled by the element branch below
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
  ruby: [], rt: [], rp: [],
};

const DROP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'video', 'audio', 'svg', 'link', 'meta', 'form', 'input', 'button', 'select', 'textarea', 'title', 'head']);

function escapeAttr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeText(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface RenderedChapter {
  /** Sanitized HTML (allowlist-walk product — see module comment). */
  html: string;
  /** Zip-internal image paths the chapter references, in document order. */
  images: string[];
}

/**
 * Sanitize one chapter document into reader HTML. image srcs become
 * `data-epub-img="<zip path>"` placeholders; internal links become
 * `data-epub-goto="<chapter index>"`; everything else is reconstructed
 * through the allowlist above.
 */
export function sanitizeChapterHtml(xhtml: string, chapterDir: string, book: EpubBook): RenderedChapter {
  const doc = new DOMParser().parseFromString(xhtml, 'text/html');
  const body = doc.body ?? doc.documentElement;
  const images: string[] = [];
  const indexByHref = new Map(book.chapters.map((c, i) => [c.href, i]));

  const render = (node: Node, out: string[], depth: number): void => {
    if (depth > 60) return; // pathological nesting guard
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? '';
      if (t.trim()) out.push(escapeText(t));
      else if (out.length && !/\s$/.test(out[out.length - 1])) out.push(' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.localName.toLowerCase();

    if (DROP_TAGS.has(tag)) return; // no children emitted either
    if (tag === 'img') {
      const raw = attr(el, 'src');
      const path = raw ? resolveAgainst(chapterDir, raw) : '';
      if (!path) return;
      if (!images.includes(path)) images.push(path);
      const w = Number.parseInt(attr(el, 'width'), 10);
      const h = Number.parseInt(attr(el, 'height'), 10);
      const dims = `${Number.isFinite(w) && w > 0 ? ` width="${Math.min(w, 1600)}"` : ''}${
        Number.isFinite(h) && h > 0 ? ` height="${Math.min(h, 1600)}"` : ''}`;
      out.push(`<img src="data-epub-img:${escapeAttr(path)}" alt="${escapeAttr(attr(el, 'alt'))}"${dims} loading="lazy" />`);
      return;
    }
    if (tag === 'a') {
      const raw = attr(el, 'href');
      const text: string[] = [];
      for (const child of Array.from(el.childNodes)) render(child, text, depth + 1);
      const label = text.join('') || escapeText(el.textContent ?? '') || '';
      if (!raw) { out.push(`<span class="epub-link">${label}</span>`); return; }
      if (raw.startsWith('#')) { out.push(`<span class="epub-link">${label}</span>`); return; } // intra-chapter anchors: no target rendering
      const path = resolveAgainst(chapterDir, raw);
      const target = indexByHref.get(path);
      if (target !== undefined && target >= 0) {
        out.push(`<a href="#" data-epub-goto="${target}">${label}</a>`);
      } else if (isSafeLinkUrl(raw)) {
        out.push(`<a href="${escapeAttr(raw)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
      } else {
        out.push(`<span class="epub-link">${label}</span>`);
      }
      return;
    }

    const mapped = ALLOWED_TAGS[tag];
    if (mapped === undefined) {
      // unknown but not dangerous container (e.g. epub-specific wrappers):
      // unwrap — render children inline
      for (const child of Array.from(el.childNodes)) render(child, out, depth + 1);
      return;
    }
    if (mapped === null) return;
    if (tag === 'br') { out.push('<br />'); return; }
    if (tag === 'hr') { out.push('<hr />'); return; }

    const attrs: string[] = [];
    for (const name of ALLOWED_ATTRS[tag] ?? []) {
      const v = attr(el, name);
      if (v) attrs.push(` ${name}="${escapeAttr(v)}"`);
    }
    const startAttr = tag === 'ol'
      ? (() => { const n = Number.parseInt(attr(el, 'start'), 10); return Number.isFinite(n) && n !== 1 ? ` start="${n}"` : ''; })()
      : '';
    out.push(`<${mapped}${attrs.join('')}${startAttr}>`);
    if (tag !== 'img') {
      for (const child of Array.from(el.childNodes)) render(child, out, depth + 1);
      out.push(`</${mapped}>`);
    }
  };

  const out: string[] = [];
  for (const child of Array.from(body.childNodes)) render(child, out, 0);
  return { html: out.join(''), images };
}

/**
 * Resolve one `data-epub-img` path to a local blob: URL (object URL created
 * from the zip bytes — nothing leaves the tab). Returns null for missing/
 * non-image entries so the <img> can be hidden instead of broken.
 */
export async function epubImageBlobUrl(book: EpubBook, path: string): Promise<string | null> {
  try {
    if (!/\/?(.+\.(jpe?g|png|gif|webp|svg|bmp|avif))$/i.test(path)) return null;
    const entry = book._ctx.zip.file(path);
    if (!entry) return null;
    const blob = await entry.async('blob');
    if (!blob.size) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

// ---------- book loading ----------

export async function loadEpub(bytes: Uint8Array, fileName: string): Promise<EpubBook> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('not a readable EPUB (zip) container');
  }
  const containerText = await readText(zip, 'META-INF/container.xml');
  if (!containerText) throw new Error('META-INF/container.xml missing — not an EPUB');
  const container = new DOMParser().parseFromString(containerText, 'application/xml');
  if (container.getElementsByTagName('parsererror').length) {
    throw new Error('container.xml is malformed');
  }
  const rootfile = Array.from(container.getElementsByTagName('rootfile'))
    .find((rf) => attr(rf, 'media-type') === 'application/oebps-package+xml')
    ?? container.getElementsByTagName('rootfile')[0];
  if (!rootfile) throw new Error('container.xml lists no OPF package document');
  const opfPath = normalizeZipPath(attr(rootfile, 'full-path'));
  const opfText = await readText(zip, opfPath);
  if (!opfText) throw new Error(`OPF package document missing: ${opfPath}`);
  const opfDir = dirOf(opfPath);

  const parsed = parseOpf(opfText, opfDir);
  if (parsed.chapters.length === 0) throw new Error('the spine lists no readable chapters');

  const book: EpubBook = {
    fileName,
    title: parsed.title || fileName.replace(/\.epub$/i, ''),
    author: parsed.author,
    chapters: parsed.chapters,
    toc: [],
    _ctx: { zip, opfDir },
    progressKey: `${fileName}::${bytes.length}::${parsed.chapters.length}`,
  };

  // TOC: EPUB3 nav first, EPUB2 NCX fallback, else spine-less fallback (no toc)
  const navText = parsed.navHref ? await readText(zip, parsed.navHref) : null;
  if (navText) {
    book.toc = parseNavToc(navText, dirOf(parsed.navHref!), book.chapters);
  }
  if (book.toc.length === 0 && parsed.ncxHref) {
    const ncxText = await readText(zip, parsed.ncxHref);
    if (ncxText) book.toc = parseNcxToc(ncxText, dirOf(parsed.ncxHref), book.chapters);
  }

  // Chapter titles: TOC entries by chapter index, else "Chapter N"
  const titleByChapter = new Map<number, string>();
  for (const e of book.toc) {
    if (e.chapter >= 0 && !titleByChapter.has(e.chapter)) titleByChapter.set(e.chapter, e.title);
  }
  for (let i = 0; i < book.chapters.length; i++) {
    book.chapters[i].title = titleByChapter.get(i) ?? (i === 0 ? book.title : `Chapter ${i + 1}`);
  }
  return book;
}

/** Read + sanitize one chapter: zip decode → DOMParser → allowlist walk. */
export async function readChapter(book: EpubBook, chapterIndex: number): Promise<RenderedChapter> {
  const chapter = book.chapters[chapterIndex];
  if (!chapter) throw new Error('chapter index out of range');
  const xhtml = await readText(book._ctx.zip, chapter.href);
  if (!xhtml) throw new Error(`chapter document missing: ${chapter.href}`);
  return sanitizeChapterHtml(xhtml, dirOf(chapter.href), book);
}

// ---------- reading position (guarded localStorage, app-local key) ----------

const EPUB_PROGRESS_KEY = 'pdfedito-epub-progress';
const EPUB_PROGRESS_MAX = 20;

export interface EpubProgress {
  chapter: number;
  /** Scroll fraction (0..1) inside the chapter. */
  scroll: number;
  at: number;
}

type ProgressMap = Record<string, EpubProgress>;

function readProgressStore(): ProgressMap {
  try {
    const raw = localStorage.getItem(EPUB_PROGRESS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as ProgressMap | null;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return {};
    const out: ProgressMap = {};
    for (const [k, v] of Object.entries(p)) {
      if (
        typeof k === 'string' && k.length <= 300 &&
        v && typeof v === 'object' &&
        Number.isFinite((v as EpubProgress).chapter) && (v as EpubProgress).chapter >= 0 &&
        Number.isFinite((v as EpubProgress).scroll)
      ) {
        out[k] = { chapter: Math.floor(v.chapter), scroll: Math.min(1, Math.max(0, v.scroll)), at: Number.isFinite(v.at) ? v.at : 0 };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadEpubProgress(progressKey: string): EpubProgress | null {
  const store = readProgressStore();
  return store[progressKey] ?? null;
}

/** Persist the reading position (LRU-capped; guarded — storage is a bonus,
 *  never a correctness dependency). */
export function saveEpubProgress(progressKey: string, chapter: number, scroll: number): void {
  try {
    if (chapter < 0 || !Number.isFinite(scroll)) return;
    const store = readProgressStore();
    store[progressKey] = { chapter: Math.floor(chapter), scroll: Math.min(1, Math.max(0, scroll)), at: Date.now() };
    const entries = Object.entries(store)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, EPUB_PROGRESS_MAX);
    localStorage.setItem(EPUB_PROGRESS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // private mode / quota — reading position is best-effort
  }
}
