// convert.ts — "Open any supported file, get a PDF" pipelines (100% local).
//
// Honest capability model (mirrors the Supported-formats dialog):
//  - images: browser-decodable ones (jpg/png/gif/bmp/webp/svg/avif) become
//    pages; jpeg/png pass through byte-identical, everything else is
//    rasterized through a canvas. TIFF/HEIC are NOT decodable by the major
//    browser engines — we fail loudly instead of shipping garbage.
//  - plain text family (txt/md/csv/json/xml/html/rtf): re-typeset onto A4
//    pages with the Standard-14 fonts.
//  - Office OpenDocument XML (docx/odt/pptx/xlsx/ods): zip + XML text
//    extraction — text is preserved, original layout is NOT (labelled so).
//  - legacy binary formats (doc/xls/ppt/ps/xps/oxps) have no browser-side
//    decoder — explicitly unsupported, never faked.

import { MAX_IMAGE_BYTES } from './sanitize';
// Task 65 (v3.17.0): text typesetting moved to textLayout.ts (pure core —
// ONE algorithm source, also compiled into the export worker). This module
// calls the worker-first wrappers; DOM-bound extraction stays here.
import { imagesToPdfBytes, linesToPdfBytes, renderDocxModelToPdf } from './exportOps';
import type { TypeLine } from './textLayout';
import { assertDeclaredSize, assertZipTotal } from './limits';

export class ConvertError extends Error {}

// Routing table lives in ./convertRoute (Task 51: constants-only module so the
// store's open flow doesn't pull pdf-lib-linked convert.ts into first load).
export type { ConvertRoute } from './convertRoute';
export { ROUTE_BY_EXT, extOf, routeForFileName } from './convertRoute';

import { extOf, routeForFileName } from './convertRoute';

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', png: 'image/png',
  gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml',
  avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff',
  heic: 'image/heic', heif: 'image/heif',
};

/** accept="" value covering everything openFile can route — canonical copy in ./fileAccept (Task 51: keeps pdf-lib out of the first-load graph for components that only need the accept string). */
export { OPEN_ACCEPT } from './fileAccept';

// ---------------------------------------------------------------------------
// images
// ---------------------------------------------------------------------------

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ConvertError(`Could not read ${file instanceof File ? file.name : 'file'}`));
    reader.readAsDataURL(file);
  });
}

function decodeImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new ConvertError('decode-failed'));
    img.src = dataUrl;
  });
}

/** True size of an SVG (viewBox / width+height) — Image() alone gives 300×150. */
function svgIntrinsicSize(svgText: string): { w: number; h: number } | null {
  // viewBox="min-x min-y width height" — capture width/height (Bug-Hunt C13a:
  // the old pattern skipped only min-x, so groups 1/2 landed on min-y/width).
  const vb = svgText.match(
    /viewBox\s*=\s*"[\d.eE+\-]+\s*[,\s]\s*[\d.eE+\-]+\s*[,\s]\s*([\d.eE+\-]+)\s*[,\s]\s*([\d.eE+\-]+)/i,
  );
  if (vb) return { w: parseFloat(vb[1]), h: parseFloat(vb[2]) };
  const w = svgText.match(/<svg[^>]*?\bwidth\s*=\s*"([\d.eE+\-]+)/i);
  const h = svgText.match(/<svg[^>]*?\bheight\s*=\s*"([\d.eE+\-]+)/i);
  if (w && h) return { w: parseFloat(w[1]), h: parseFloat(h[1]) };
  return null;
}

const MAX_RASTER_DIM = 4096; // keep canvas allocations sane on mobile Safari

/**
 * Minimal no-dependency EXIF orientation probe (Bug-Hunt C11): walk the JPEG
 * segment table, find the APP1/Exif payload, read the TIFF IFD0 0x0112
 * (Orientation) SHORT. Returns 1 (default) when absent or unreadable —
 * truncated/hostile segment tables must degrade to the old behavior, never
 * throw.
 */
function jpegExifOrientation(bytes: Uint8Array): number {
  try {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
    let off = 2;
    while (off + 4 <= bytes.length) {
      if (bytes[off] !== 0xff) return 1; // marker sync lost — give up
      const marker = bytes[off + 1];
      if (marker === 0xff) {
        off += 1; // fill byte — keep scanning
        continue;
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        off += 2; // standalone markers carry no length field
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return 1; // EOI / start of scan — EXIF never appeared
      const len = (bytes[off + 2] << 8) | bytes[off + 3];
      if (len < 2) return 1;
      if (marker === 0xe1 && len >= 16) {
        const p = off + 4; // payload: "Exif\0\0" then the TIFF header
        if (
          bytes[p] === 0x45 && bytes[p + 1] === 0x78 && bytes[p + 2] === 0x69 &&
          bytes[p + 3] === 0x66 && bytes[p + 4] === 0x00 && bytes[p + 5] === 0x00
        ) {
          const o = readTiffOrientationTag(bytes, p + 6);
          if (o !== 1) return o;
        }
      }
      off += 2 + len;
    }
  } catch {
    // truncated/hostile segment table — orientation unknown → treat as 1
  }
  return 1;
}

/** Read the TIFF IFD0 Orientation (0x0112) SHORT; 1 when absent/unreadable. */
function readTiffOrientationTag(bytes: Uint8Array, tiff: number): number {
  const le = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49; // 'II'
  const be = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d; // 'MM'
  if (!le && !be) return 1;
  const u16 = (p: number) => {
    if (p + 1 >= bytes.length) return 0;
    return le ? bytes[p] | (bytes[p + 1] << 8) : (bytes[p] << 8) | bytes[p + 1];
  };
  const u32 = (p: number) => {
    if (p + 3 >= bytes.length) return 0;
    return le
      ? ((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0)
      : (((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0);
  };
  if (u16(tiff + 2) !== 42) return 1; // TIFF magic
  const ifd = tiff + u32(tiff + 4);
  const count = u16(ifd);
  for (let i = 0; i < count && i < 256; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > bytes.length) return 1;
    if (u16(e) === 0x0112) {
      // SHORT (type 3) — the value sits inline in the entry's value field
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

async function imageFileToPdf(file: File): Promise<Uint8Array> {
  if (file.size === 0) throw new ConvertError(`${file.name} is empty`);
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ConvertError(`${file.name} is ${(file.size / (1024 * 1024)).toFixed(1)} MB — over the 25 MB image limit`);
  }
  const ext = extOf(file.name);
  const mime = file.type || MIME_BY_EXT[ext] || 'application/octet-stream';

  // TIFF / HEIC: not decodable by Chromium/Firefox engines — honest failure
  if (ext === 'tif' || ext === 'tiff' || ext === 'heic' || ext === 'heif') {
    throw new ConvertError(
      `${ext.toUpperCase()} cannot be decoded by this browser engine — re-export it as JPG or PNG first`,
    );
  }

  // lossless pass-through: jpeg/png embed their original bytes (no re-encode)
  if (mime === 'image/jpeg' || mime === 'image/png') {
    // Bug-Hunt C11 — JPEG byte pass-through ignored EXIF orientation, so
    // phone photos landed sideways. Probe the raw bytes: any orientation
    // other than 1 falls through to the canvas rasterize path below, which
    // bakes the orientation when the browser decodes. PNG pass-through (no
    // EXIF orientation in practice) is unaffected.
    const exifRotated = mime === 'image/jpeg' && jpegExifOrientation(new Uint8Array(await file.arrayBuffer())) !== 1;
    if (!exifRotated) {
      const dataUrl = await readAsDataUrl(file);
      await decodeImage(dataUrl).catch(() => {
        throw new ConvertError(`${file.name} could not be decoded — the file may be corrupt`);
      });
      return imagesToPdfBytes([{ dataUrl, mimeType: mime }]);
    }
  }

  // everything else: decode → rasterize → PNG page
  const dataUrl = await readAsDataUrl(file);
  const isSvg = ext === 'svg';
  let scale = 1;
  if (isSvg) {
    // crisp output: rasterize SVG at 2× intrinsic size
    const svgText = new TextDecoder().decode(await file.arrayBuffer());
    const size = svgIntrinsicSize(svgText);
    if (size && size.w > 0 && size.h > 0) scale = 2;
  }
  const img = await decodeImage(dataUrl).catch(() => {
    throw new ConvertError(`${file.name} could not be decoded by this browser`);
  });
  const natW = img.naturalWidth || 300;
  const natH = img.naturalHeight || 150;
  const fit = Math.min(1, MAX_RASTER_DIM / Math.max(natW * scale, natH * scale));
  const w = Math.max(1, Math.round(natW * scale * fit));
  const h = Math.max(1, Math.round(natH * scale * fit));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ConvertError('Canvas is unavailable in this browser');
  ctx.fillStyle = '#ffffff'; // flatten alpha onto white so JPEG-era printers are happy
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return imagesToPdfBytes([{ dataUrl: canvas.toDataURL('image/png'), mimeType: 'image/png' }]);
}

// ---------------------------------------------------------------------------
// text typesetting (txt / md / csv / html→text / rtf→text / office→text)
// Extraction produces TypeLine[]; the pdf-lib typesetting pass itself lives in
// textLayout.ts and runs OFF the main thread via exportOps.linesToPdfBytes.
// ---------------------------------------------------------------------------

const BODY_SIZE = 11;

// Bug-Hunt C13c — text routes read the WHOLE file into memory (the extractors
// then hold several derived copies: decoded string, DOM walks, line arrays)
// with no ceiling at all. 20 MB is generous for text-shaped input and keeps a
// multi-hundred-MB "csv" from freezing the tab during extraction.
const MAX_TEXT_ROUTE_BYTES = 20 * 1024 * 1024;

function plainLines(text: string, opts: { mono?: boolean; size?: number } = {}): TypeLine[] {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trimEnd();
  const out: TypeLine[] = [];
  for (const raw of normalized.split('\n')) {
    out.push({ text: raw, font: opts.mono ? 'mono' : 'regular', size: opts.size ?? BODY_SIZE, gapBefore: 1 });
  }
  return out;
}

/** Strip inline markdown emphasis/link syntax — keep the readable text. */
function stripInlineMd(s: string): string {
  // SEC-B3b: backreference + lazy scans are superlinear — skip pathological
  // lines (e.g. megabytes of '*') instead of freezing the tab. Real markdown
  // lines are orders of magnitude below this bound.
  if (s.length > 8192) return s;
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*\*|___)(.+?)\1/g, '$2')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1');
}

function markdownLines(md: string): TypeLine[] {
  const out: TypeLine[] = [];
  let inCode = false;
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(raw)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push({ text: raw, font: 'mono', size: 9.5, gapBefore: 0 });
      continue;
    }
    const h = raw.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lvl = Math.min(3, h[1].length);
      out.push({ text: stripInlineMd(h[2]), font: 'bold', size: [18, 14.5, 12.5][lvl - 1], gapBefore: lvl === 1 ? 10 : 8 });
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) {
      // em-dashes survive WinAnsi (box-drawing '─' does not)
      out.push({ text: '—'.repeat(24), font: 'regular', size: BODY_SIZE, gapBefore: 6 });
      continue;
    }
    const li = raw.match(/^(\s*)[-*+]\s+(.*)$/);
    if (li) {
      out.push({ text: `${'  '.repeat(Math.floor(li[1].length / 2))}•  ${stripInlineMd(li[2])}`, font: 'regular', size: BODY_SIZE, gapBefore: 1.5 });
      continue;
    }
    const q = raw.match(/^>\s?(.*)$/);
    if (q) {
      out.push({ text: stripInlineMd(q[1]), font: 'regular', size: BODY_SIZE, gapBefore: 3, indent: 16 });
      continue;
    }
    if (/^\s*$/.test(raw)) {
      out.push({ text: '', font: 'regular', size: BODY_SIZE, gapBefore: 0 });
      continue;
    }
    out.push({ text: stripInlineMd(raw), font: 'regular', size: BODY_SIZE, gapBefore: 2.5 });
  }
  return out;
}

// ---- format-specific text extractors ---------------------------------------

/** Collapse whitespace noise from DOM-walked text. */
function normalizeText(t: string): string {
  return t
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,template,head').forEach((el) => el.remove());
  const out: string[] = [];
  const BLOCK = new Set([
    'P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'ASIDE', 'HEADER', 'FOOTER', 'NAV',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'TABLE', 'TR', 'HR', 'PRE',
    'BLOCKQUOTE', 'FIGURE', 'DL', 'FORM',
  ]);
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.tagName === 'BR') {
      out.push('\n');
      return;
    }
    if (el.tagName === 'LI') out.push('• ');
    if (el.tagName === 'TD' || el.tagName === 'TH') out.push('  |  ');
    const block = BLOCK.has(el.tagName);
    if (block && out.length && !out[out.length - 1].endsWith('\n')) out.push('\n');
    if (el.tagName === 'HR') out.push('—'.repeat(24));
    el.childNodes.forEach(walk);
    if (block) out.push('\n');
  };
  walk(doc.body ?? doc.documentElement);
  return normalizeText(out.join(''));
}

/** Compact RTF → plain text. Handles groups, skip-destinations, \'hh, \uN. */
export function rtfToText(rtf: string): string {
  const SKIP_DEST = new Set([
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'themedata',
    'listtable', 'listoverridetable', 'latentstyles', 'datastore', 'generator',
    'header', 'footer', 'xmlnstbl', 'rsidtbl', 'stylesource', 'colorschememapping',
  ]);
  let out = '';
  const skipStack: boolean[] = [];
  let skipping = false;
  let ucSkip = 1;
  let i = 0;
  const n = rtf.length;
  while (i < n) {
    const ch = rtf[i];
    if (ch === '{') {
      skipStack.push(skipping);
      i += 1;
      continue;
    }
    if (ch === '}') {
      skipping = skipStack.pop() ?? false;
      i += 1;
      continue;
    }
    if (ch === '\\') {
      const sym = rtf[i + 1];
      // \* = optional-destination marker: skip the group when its word is known-unusable
      if (sym === '*') {
        const m = /^\\\*([a-z]{1,32})/i.exec(rtf.slice(i));
        if (m && SKIP_DEST.has(m[1].toLowerCase())) skipping = true;
        i += 2;
        continue;
      }
      const word = /^\\([a-z]{1,32})(-?\d{1,10})?[ ]?/i.exec(rtf.slice(i));
      if (word) {
        const name = word[1].toLowerCase();
        const num = word[2] ? parseInt(word[2], 10) : null;
        switch (name) {
          case 'par': case 'line': case 'sect': case 'page': out += '\n'; break;
          case 'tab': out += '\t'; break;
          case 'emdash': out += '—'; break;
          case 'endash': out += '–'; break;
          case 'lquote': out += '\u2018'; break;
          case 'rquote': out += '\u2019'; break;
          case 'ldblquote': out += '\u201C'; break;
          case 'rdblquote': out += '\u201D'; break;
          case 'bullet': out += '•'; break;
          case 'tilde': out += '~'; break;
          case 'uc': ucSkip = num ?? 1; break;
          case 'u': {
            let code = num ?? 0;
            if (code < 0) code += 65536;
            if (!skipping) out += String.fromCharCode(code);
            i += word[0].length; // consume "\uN " first
            i += ucSkip;         // then the fallback source chars
            continue;
          }
          default: break;
        }
        i += word[0].length;
        continue;
      }
      // \'hh — cp1252 byte (approximate with Latin-1; good enough for text dump)
      const hex = /^\\'([0-9a-f]{2})/i.exec(rtf.slice(i));
      if (hex) {
        if (!skipping) out += String.fromCharCode(parseInt(hex[1], 16));
        i += 4;
        continue;
      }
      if (sym === '\\' || sym === '{' || sym === '}') {
        if (!skipping) out += sym;
        i += 2;
        continue;
      }
      if (sym === '~') {
        if (!skipping) out += ' ';
        i += 2;
        continue;
      }
      i += 2; // unknown control symbol — ignore
      continue;
    }
    if (!skipping && ch !== '\n' && ch !== '\r') out += ch;
    i += 1;
  }
  return normalizeText(out);
}

/** Defensive read of JSZip's private central-directory size (may be absent). */
function zipEntryDeclaredSize(entry: unknown): number | undefined {
  return (entry as { _data?: { uncompressedSize?: number } } | undefined)?._data?.uncompressedSize;
}

async function unzipEntries(file: File, match: (path: string) => boolean): Promise<Map<string, string>> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => {
    throw new ConvertError(`${file.name} is not a valid Office/OpenDocument container (zip)`);
  });
  // Decompression ceilings (tech-debt #18 / audit SEC-B4): JSZip trusts the zip
  // central directory, so a lying header turns a tiny hostile container into
  // gigabytes of strings during entry.async('string'). The declared sizes are
  // the only cheap pre-decode signal — bound the whole archive once, then each
  // entry again right before its decode. Undefined = unknown = pass-through.
  const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
  assertZipTotal(paths.map((p) => ({ name: p, declared: zipEntryDeclaredSize(zip.files[p]) })));
  const result = new Map<string, string>();
  for (const path of paths) {
    if (match(path)) {
      assertDeclaredSize(path, zipEntryDeclaredSize(zip.files[path]));
      result.set(path, await zip.files[path].async('string'));
    }
  }
  return result;
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const M_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const T_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';

/** Walk a paragraph element in document order, keeping tab/line-break chars. */
function richInnerText(el: Element, ns: string, softTags: { tab: string; br: string }): string {
  let s = '';
  for (const node of Array.from(el.getElementsByTagNameNS(ns, '*'))) {
    if (node.localName === softTags.tab) s += '\t';
    else if (node.localName === softTags.br) s += '\n';
    else if (node.localName === 't' || node.localName === 'p' || node.localName === 'span' || node.localName === 'h') {
      // leaf text holders only — avoid double-appending nested text
      if (node.children.length === 0) s += node.textContent ?? '';
    }
  }
  return s;
}

function docxXmlToText(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras = Array.from(doc.getElementsByTagNameNS(W_NS, 'p'));
  const out: string[] = [];
  for (const p of paras) {
    let s = '';
    for (const node of Array.from(p.getElementsByTagNameNS(W_NS, '*'))) {
      if (node.localName === 't') s += node.textContent ?? '';
      else if (node.localName === 'tab') s += '\t';
      else if (node.localName === 'br' || node.localName === 'cr') s += '\n';
    }
    out.push(s);
  }
  return normalizeText(out.join('\n'));
}

async function docxToText(file: File): Promise<string> {
  const entries = await unzipEntries(file, (p) => p === 'word/document.xml');
  const xml = entries.get('word/document.xml');
  if (!xml) throw new ConvertError('Not a valid .docx — word/document.xml missing');
  return docxXmlToText(xml);
}

async function odtToText(file: File): Promise<string> {
  const entries = await unzipEntries(file, (p) => p === 'content.xml');
  const xml = entries.get('content.xml');
  if (!xml) throw new ConvertError('Not a valid .odt — content.xml missing');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out: string[] = [];
  for (const p of Array.from(doc.getElementsByTagNameNS(T_NS, 'p')).concat(
    Array.from(doc.getElementsByTagNameNS(T_NS, 'h')),
  )) {
    out.push(richInnerText(p, T_NS, { tab: 'tab', br: 'line-break' }));
  }
  return normalizeText(out.join('\n'));
}

async function pptxToText(file: File): Promise<string> {
  const entries = await unzipEntries(file, (p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  if (entries.size === 0) throw new ConvertError('Not a valid .pptx — no slides found');
  const slides = Array.from(entries.keys()).sort(
    (a, b) => parseInt(a.match(/(\d+)/)![1], 10) - parseInt(b.match(/(\d+)/)![1], 10),
  );
  const parts: string[] = [];
  for (let s = 0; s < slides.length; s++) {
    const doc = new DOMParser().parseFromString(entries.get(slides[s])!, 'application/xml');
    const lines: string[] = [];
    for (const p of Array.from(doc.getElementsByTagNameNS(A_NS, 'p'))) {
      let text = '';
      for (const t of Array.from(p.getElementsByTagNameNS(A_NS, 't'))) text += t.textContent ?? '';
      if (text.trim()) lines.push(text);
    }
    parts.push(`— Slide ${s + 1} —\n${lines.join('\n')}`);
  }
  return parts.join('\n\n');
}

function cellValue(cell: Element, shared: string[]): string {
  const t = cell.getAttribute('t');
  if (t === 'inlineStr') {
    let s = '';
    for (const node of Array.from(cell.getElementsByTagNameNS(M_NS, 't'))) s += node.textContent ?? '';
    return s;
  }
  const v = cell.getElementsByTagNameNS(M_NS, 'v')[0];
  const raw = v?.textContent ?? '';
  if (t === 's') {
    const idx = parseInt(raw, 10);
    return Number.isFinite(idx) ? (shared[idx] ?? '') : raw;
  }
  return raw;
}

async function xlsxToText(file: File): Promise<string> {
  const entries = await unzipEntries(file, (p) => p === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
  const sharedXml = entries.get('xl/sharedStrings.xml');
  const shared: string[] = [];
  if (sharedXml) {
    const doc = new DOMParser().parseFromString(sharedXml, 'application/xml');
    for (const si of Array.from(doc.getElementsByTagNameNS(M_NS, 'si'))) {
      let s = '';
      for (const t of Array.from(si.getElementsByTagNameNS(M_NS, 't'))) s += t.textContent ?? '';
      shared.push(s);
    }
  }
  const sheets = Array.from(entries.keys())
    .filter((p) => p !== 'xl/sharedStrings.xml')
    .sort((a, b) => parseInt(a.match(/(\d+)/)![1], 10) - parseInt(b.match(/(\d+)/)![1], 10));
  const parts: string[] = [];
  for (let s = 0; s < sheets.length; s++) {
    const doc = new DOMParser().parseFromString(entries.get(sheets[s])!, 'application/xml');
    const rows: string[] = [];
    for (const row of Array.from(doc.getElementsByTagNameNS(M_NS, 'row'))) {
      const cells: string[] = [];
      for (const c of Array.from(row.getElementsByTagNameNS(M_NS, 'c'))) cells.push(cellValue(c, shared));
      if (cells.some((v) => v !== '')) rows.push(cells.join('\t'));
    }
    parts.push(`=== Sheet ${s + 1} ===\n${rows.join('\n')}`);
  }
  return parts.join('\n\n');
}

async function odsToText(file: File): Promise<string> {
  const entries = await unzipEntries(file, (p) => p === 'content.xml');
  const xml = entries.get('content.xml');
  if (!xml) throw new ConvertError('Not a valid .ods — content.xml missing');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const parts: string[] = [];
  const tables = Array.from(doc.getElementsByTagNameNS(TABLE_NS, 'table'));
  for (let t = 0; t < tables.length; t++) {
    const name = tables[t].getAttributeNS(TABLE_NS, 'name') ?? `Sheet ${t + 1}`;
    const rows: string[] = [];
    for (const row of Array.from(tables[t].getElementsByTagNameNS(TABLE_NS, 'table-row'))) {
      const cells: string[] = [];
      for (const c of Array.from(row.getElementsByTagNameNS(TABLE_NS, 'table-cell'))) {
        let s = '';
        for (const p of Array.from(c.getElementsByTagNameNS(T_NS, 'p'))) s += (s ? '\n' : '') + (p.textContent ?? '');
        cells.push(s);
      }
      if (cells.some((v) => v !== '')) rows.push(cells.join('\t'));
    }
    parts.push(`=== ${name} ===\n${rows.join('\n')}`);
  }
  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// public entry
// ---------------------------------------------------------------------------

export interface ConversionResult {
  bytes: Uint8Array;
  /** short honest label appended to the success toast */
  note: string;
  /** suggested output name (input stem + .pdf) */
  name: string;
}

export async function convertFileToPdfBytes(file: File): Promise<ConversionResult> {
  const route = routeForFileName(file.name);
  if (!route) throw new ConvertError(`.${extOf(file.name) || '?'} files are not supported`);

  if (route === 'image') {
    return { bytes: await imageFileToPdf(file), note: 'raster page at native resolution', name: stem(file) };
  }
  if (route === 'pdf') throw new ConvertError('PDF files open directly — no conversion needed');

  // DOCX gets the full layout renderer (paragraph runs, headings, tables,
  // images, page setup) — the reference docxToPdfRenderer engine. Task 65:
  // the PARSE half (JSZip + DOMParser) stays on the main thread; the pdf-lib
  // RENDER half runs off-thread via the exportOps wrapper ('docxpdf' op).
  if (route === 'docx') {
    const { parseDocxDocument } = await import('./office/docxToPdf');
    const model = await parseDocxDocument(await file.arrayBuffer(), file.name);
    const bytes = await renderDocxModelToPdf(model);
    return {
      bytes,
      note: 'Word layout rendered — headings, tables, images and page setup preserved',
      name: stem(file),
    };
  }

  // Bug-Hunt C13c — honest refusal instead of a frozen tab (the image route
  // has had the same gate all along). Reached only by the text family below;
  // image/pdf/docx returned earlier.
  if (file.size > MAX_TEXT_ROUTE_BYTES) {
    throw new ConvertError(
      `${file.name} is ${(file.size / (1024 * 1024)).toFixed(1)} MB — over the 20 MB text-conversion limit`,
    );
  }

  let text = '';
  let note = 'text extraction — original layout not preserved';
  let mono = false;
  let markdown = false;

  switch (route) {
    case 'text':
      text = new TextDecoder().decode(await file.arrayBuffer());
      note = 'plain text typeset on A4';
      mono = extOf(file.name) === 'json' || extOf(file.name) === 'xml' || extOf(file.name) === 'log';
      break;
    case 'markdown':
      text = new TextDecoder().decode(await file.arrayBuffer());
      note = 'markdown typeset on A4';
      markdown = true;
      break;
    case 'csv':
      text = new TextDecoder().decode(await file.arrayBuffer());
      note = 'CSV preserved as monospace grid text';
      mono = true;
      break;
    case 'html':
      text = htmlToText(new TextDecoder().decode(await file.arrayBuffer()));
      note = 'HTML stripped to readable text';
      break;
    case 'rtf':
      text = rtfToText(new TextDecoder().decode(await file.arrayBuffer()));
      note = 'basic RTF text';
      break;
    case 'odt':
      text = await odtToText(file);
      break;
    case 'pptx':
      text = await pptxToText(file);
      note = 'slide text extraction — layout not preserved';
      break;
    case 'xlsx':
      text = await xlsxToText(file);
      note = 'table text dump — formatting/formulas not preserved';
      mono = true;
      break;
    case 'ods':
      text = await odsToText(file);
      note = 'table text dump — formatting/formulas not preserved';
      mono = true;
      break;
    default:
      throw new ConvertError('Unsupported route');
  }

  if (!text.trim()) throw new ConvertError(`${file.name} contains no extractable text`);
  const lines = markdown ? markdownLines(text) : plainLines(text, { mono, size: mono ? 8.6 : BODY_SIZE });
  return { bytes: await linesToPdfBytes(lines), note, name: stem(file) };
}

function stem(file: File): string {
  return `${file.name.replace(/\.[^.]+$/, '')}.pdf`;
}
