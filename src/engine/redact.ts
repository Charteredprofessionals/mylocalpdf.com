// True redaction — content-stream glyph surgery (Task 21).
//
// A whiteout cover box only hides content visually; the glyphs stay in the
// PDF and remain extractable (copy/paste, search, tools). True redaction
// REMOVES every glyph that intersects a redaction rect from the page's
// content streams before the opaque cover is drawn, so the exported file
// no longer contains the redacted text at all.
//
// How it works (formulas calibrated empirically against pdf.js —
// scripts/calibrate_text_ops.ts):
//   1. Tokenize each content stream at byte level (strings, names, numbers,
//      arrays, dicts, inline images), preserving exact spans so untouched
//      operators are copied verbatim.
//   2. Execute the content-stream state machine: CTM (cm/q/Q — seeded with a
//      base CTM: identity for page content, form /Matrix first then the
//      invoking CTM for Form XObjects, ISO 32000-1 §8.10.2), text state
//      (Tf Tc Tw Tz Ts TL), text matrix (BT ET Tm Td TD T*), recursing into
//      Form XObjects (Do).
//   3. For every text-showing operator (Tj ' " TJ) compute each glyph's
//      bounding box in user space from the font metrics (/Widths, Type0 /W,
//      standard-14 AFM via @pdf-lib/standard-fonts) and kill every glyph
//      whose box intersects a redaction rect.
//   4. Rewrite the operator as a TJ array: killed glyph bytes are dropped and
//      each killed run's advance is re-inserted as a kern number so the
//      surviving text keeps its exact position (pdf.js merges consecutive
//      show ops — user-space displacement of a TJ number n is
//      -n/1000·Tfs·Th, of a glyph w/1000·Tfs·Th; pen position flows across
//      ops, so a fully-killed op becomes a pure `[kern] TJ` reposition).
//   5. Write the stream back (FlateDecode via CompressionStream when
//      available, uncompressed otherwise).
//
// Hardening: PDF annotations and AcroForm widgets whose /Rect intersects a
// redaction rect are removed too; surgery runs after form.flatten() so
// flattened field text is caught. Fail-closed: any page-level error aborts
// the export (the black cover alone would silently leak text). Known limits,
// documented: image raster pixels beneath the box stay in the embedded image
// data, and fonts with no resolvable metrics fall back to conservative
// defaults with widened kill boxes (warnings recorded in RedactStats).

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { Encodings, Font as StdFont, FontNames } from '@pdf-lib/standard-fonts';
import { DecompressionLimitError, assertActualSize, inflateWithCeiling } from './limits';

export interface RedactRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RedactStats {
  pagesProcessed: number;
  streamsRewritten: number;
  opsFullyKilled: number;
  opsPartiallyRewritten: number;
  glyphsKilled: number;
  formsExecuted: number;
  verticalOpsDropped: number;
  annotsRemoved: number;
  fieldsRemoved: number;
  bytesBefore: number;
  bytesAfter: number;
  warnings: string[];
  /** show ops executed with no set font while rects were active (task 84: non-conforming content — viewer fallback rendering cannot be measured; surfaced as a warning) */
  fontlessShowOps: number;
  /** /AcroForm /XFA entry stripped (task 84: XFA XML can carry the strings the content pass killed — data minimization under active redaction) */
  xfaStripped: boolean;
}

// ---------------------------------------------------------------------------
// standard-14 metrics (byte -> width, per 1000 em) — exact for fonts that
// carry no /Widths (Helvetica/Times/Courier written by pdf-lib and most
// generators); same source pdf-lib itself used to write them.
// ---------------------------------------------------------------------------

const STD14_BY_BASEFONT: Record<string, string> = {
  Helvetica: FontNames.Helvetica,
  'Helvetica-Bold': FontNames.HelveticaBold,
  'Helvetica-Oblique': FontNames.HelveticaOblique,
  'Helvetica-BoldOblique': FontNames.HelveticaBoldOblique,
  'Times-Roman': FontNames.TimesRoman,
  'Times-Bold': FontNames.TimesRomanBold,
  'Times-Italic': FontNames.TimesRomanItalic,
  'Times-BoldItalic': FontNames.TimesRomanBoldItalic,
  Courier: FontNames.Courier,
  'Courier-Bold': FontNames.CourierBold,
  'Courier-Oblique': FontNames.CourierOblique,
  'Courier-BoldOblique': FontNames.CourierBoldOblique,
  Symbol: FontNames.Symbol,
  ZapfDingbats: FontNames.ZapfDingbats,
};

interface Std14Metrics {
  widths: Float64Array; // byte (0..255) -> width in 1000-em units
  ascent: number;
  descent: number;
}

let std14Cache: Map<string, Std14Metrics> | null = null;

function std14Metrics(baseFont: string): Std14Metrics | null {
  const fontName = STD14_BY_BASEFONT[baseFont];
  if (!fontName) return null;
  if (!std14Cache) std14Cache = new Map();
  const hit = std14Cache.get(baseFont);
  if (hit) return hit;
  try {
    const f = StdFont.load(fontName as never);
    const enc =
      fontName === FontNames.ZapfDingbats
        ? Encodings.ZapfDingbats
        : fontName === FontNames.Symbol
          ? Encodings.Symbol
          : Encodings.WinAnsi;
    const widths = new Float64Array(256).fill(500);
    for (let cp = 0; cp < 256; cp++) {
      if (!enc.canEncodeUnicodeCodePoint(cp)) continue;
      const glyph = enc.encodeUnicodeCodePoint(cp);
      widths[glyph.code] = f.getWidthOfGlyph(glyph.name) || 500;
    }
    const m: Std14Metrics = {
      widths,
      ascent: typeof f.Ascender === 'number' ? f.Ascender : 800,
      descent: typeof f.Descender === 'number' ? f.Descender : -200,
    };
    std14Cache.set(baseFont, m);
    return m;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const isWs = (c: number) => c === 0x00 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d || c === 0x20;
const isDelim = (c: number) => c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;
const isRegular = (c: number) => !isWs(c) && !isDelim(c);

function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x41 + 10;
  if (c >= 0x61 && c <= 0x66) return c - 0x61 + 10;
  return -1;
}

function decodeNameBody(src: string): string {
  // name body may contain #xx escapes
  if (!src.includes('#')) return src;
  let out = '';
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '#' && i + 2 < src.length) {
      const h1 = hexVal(src.charCodeAt(i + 1));
      const h2 = hexVal(src.charCodeAt(i + 2));
      if (h1 >= 0 && h2 >= 0) {
        out += String.fromCharCode((h1 << 4) | h2);
        i += 2;
        continue;
      }
    }
    out += src[i];
  }
  return out;
}

function latin1(src: Uint8Array, from: number, to: number): string {
  let out = '';
  for (let i = from; i < to; i++) out += String.fromCharCode(src[i]);
  return out;
}

function numOf(v: unknown): number | null {
  if (v instanceof PDFNumber) return v.asNumber();
  return null;
}

function escapeLiteralString(bytes: Uint8Array): string {
  let out = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += '\\' + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) out += '\\' + b.toString(8).padStart(3, '0');
    else out += String.fromCharCode(b);
  }
  return out + ')';
}

function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const s = (Math.round(v * 100) / 100).toString();
  return s === '-0' ? '0' : s;
}

async function deflateBytes(bytes: Uint8Array): Promise<{ data: Uint8Array; filter: boolean } | null> {
  try {
    const CS = (globalThis as unknown as { CompressionStream?: typeof CompressionStream }).CompressionStream;
    if (!CS) return null;
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const stream = new Blob([copy.buffer as ArrayBuffer]).stream().pipeThrough(new CS('deflate'));
    const buf = await new Response(stream).arrayBuffer();
    return { data: new Uint8Array(buf), filter: true };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// byte writer
// ---------------------------------------------------------------------------

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private len = 0;
  pushBytes(b: Uint8Array): void {
    this.chunks.push(b);
    this.len += b.length;
  }
  pushAscii(s: string): void {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    this.pushBytes(b);
  }
  get length(): number {
    return this.len;
  }
  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.len);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// matrices — PDF [a b c d e f]; point p mapped by m: (x*a + y*c + e, x*b + y*d + f)
// ---------------------------------------------------------------------------

type Mat = [number, number, number, number, number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

function mul(m1: Mat, m2: Mat): Mat {
  // mul(A, B) applies A to the point FIRST, then B (composition B∘A): the
  // cm/Td/T* sites pass the new inner transform first, and glyph geometry
  // composes inner→outer as mul(tm, ctm). The old "m2 maps first" note was
  // inverted — reading it is what produced the mul(ctm, tm)/mul(ctm, mtx)
  // order bugs. Verify new call sites against this comment, not ×-notation.
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

function rectsIntersect(r: RedactRect, x0: number, y0: number, x1: number, y1: number): boolean {
  return x0 < r.x + r.w && x1 > r.x && y0 < r.y + r.h && y1 > r.y;
}

// ---------------------------------------------------------------------------
// font metrics
// ---------------------------------------------------------------------------

interface FontMetrics {
  bytesPerCode: number; // 1 simple fonts, 2 most CID fonts
  vertical: boolean; // WMode 1 — conservative whole-op drop
  widthOf: (code: number) => number; // 1000-em units
  ascent: number; // 1000-em units
  descent: number;
  exactWidths: boolean; // false → kill boxes widened by a safety margin
  fontMatrix0: number; // glyph-space → text-space scale (0.001 except exotic Type3)
}

function lookupObj(doc: PDFDocument, obj: unknown): unknown {
  if (obj instanceof PDFRef) return doc.context.lookup(obj);
  return obj;
}

function dictGet(doc: PDFDocument, dict: unknown, key: string): unknown {
  const v = dict instanceof PDFDict ? dict.get(PDFName.of(key)) : undefined;
  return lookupObj(doc, v);
}

function parseWArray(arr: PDFArray): Map<number, number> {
  const map = new Map<number, number>();
  const nums: number[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const el = arr.get(i);
    if (el instanceof PDFArray) {
      const start = nums.pop();
      if (start === undefined) continue;
      for (let k = 0; k < el.size(); k++) {
        const w = numOf(el.get(k));
        if (w !== null) map.set(start + k, w);
      }
    } else {
      const v = numOf(el);
      if (v !== null) nums.push(v);
      if (nums.length === 3) {
        const [c1, c2, w] = nums.splice(0, 3);
        for (let c = c1; c <= c2 && c - c1 < 65536; c++) map.set(c, w);
      }
    }
  }
  return map;
}

function parseCMap(doc: PDFDocument, stream: PDFStream): { bytesPerCode: number; vertical: boolean; codeToCid: Map<number, number> | null } {
  let text = '';
  try {
    const dec = decodePDFRawStream(stream as PDFRawStream).decode();
    // Post-decode ceiling (tech-debt #18 / audit SEC-B4): the string below is
    // already capped at 256 KB, but the decoded buffer itself is not, so a
    // flate bomb in a CMap must stop here instead of flowing further. The
    // DecompressionLimitError deliberately lands in this catch — unreadable
    // CMaps degrade to conservative metrics (wider kill boxes: fail-safe for
    // redaction) — while the sync decode's own allocation remains the residual
    // risk that only the streaming path (decodeContentStreamWithCeiling) bounds.
    assertActualSize('CMap stream', dec.length);
    text = latin1(dec, 0, Math.min(dec.length, 262144));
  } catch {
    return { bytesPerCode: 2, vertical: false, codeToCid: null };
  }
  let bytesPerCode = 2;
  const cr = text.match(/begincodespacerange([\s\S]*?)endcodespacerange/);
  if (cr) {
    let maxBytes = 1;
    const re = /<([0-9A-Fa-f]*)>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(cr[1]))) maxBytes = Math.max(maxBytes, Math.ceil(m[1].length / 2));
    bytesPerCode = Math.min(4, maxBytes);
  }
  const vertical = /WMode\s+1/.test(text);
  const codeToCid = new Map<number, number>();
  let m: RegExpExecArray | null;
  while ((m = /(\d+)\s+(\d+)\s+begin(?:cid|bf)range([\s\S]*?)end(?:cid|bf)range/g.exec(text))) {
    const lo = parseInt(m[1], 10);
    const hi = parseInt(m[2], 10);
    const body = m[3];
    const hexes: number[] = [];
    const hre = /<([0-9A-Fa-f]+)>/g;
    let hm: RegExpExecArray | null;
    while ((hm = hre.exec(body))) hexes.push(parseInt(hm[1], 16));
    if (hexes.length >= 2) {
      const base = hexes[0];
      for (let c = lo; c <= hi && c - lo < 65536; c++) codeToCid.set(c, base + (c - lo));
    }
  }
  return { bytesPerCode, vertical, codeToCid: codeToCid.size ? codeToCid : null };
}

const metricsCache = new Map<PDFDict, FontMetrics>();

function fontMetrics(doc: PDFDocument, fontDict: PDFDict): FontMetrics {
  const hit = metricsCache.get(fontDict);
  if (hit) return hit;
  if (metricsCache.size > 256) metricsCache.clear();

  const sub = fontDict.get(PDFName.of('Subtype'));
  const subtype = sub instanceof PDFName ? sub.asString() : '';
  const bf = fontDict.get(PDFName.of('BaseFont'));
  const baseFont = bf instanceof PDFName ? decodeNameBody(bf.asString().slice(1)) : '';

  const fm: FontMetrics = {
    bytesPerCode: 1,
    vertical: false,
    widthOf: () => 500,
    ascent: 800,
    descent: -200,
    exactWidths: false,
    fontMatrix0: 0.001,
  };

  try {
    if (subtype === '/Type0') {
      fm.bytesPerCode = 2;
      const encRaw = fontDict.get(PDFName.of('Encoding'));
      const enc = lookupObj(doc, encRaw);
      let codeToCid: Map<number, number> | null = null;
      if (enc instanceof PDFName) {
        const nm = enc.asString();
        fm.vertical = nm === '/Identity-V';
      } else if (enc instanceof PDFStream) {
        const parsed = parseCMap(doc, enc);
        fm.bytesPerCode = parsed.bytesPerCode;
        fm.vertical = parsed.vertical;
        codeToCid = parsed.codeToCid;
      }
      const dfRaw = fontDict.get(PDFName.of('DescendantFonts'));
      const df = lookupObj(doc, dfRaw);
      let dfDict: PDFDict | undefined;
      if (df instanceof PDFArray && df.size() > 0) {
        const el = lookupObj(doc, df.get(0));
        if (el instanceof PDFDict) dfDict = el;
      } else if (df instanceof PDFDict) {
        dfDict = df;
      }
      if (dfDict) {
        const wRaw = lookupObj(doc, dfDict.get(PDFName.of('W')));
        const dw = numOf(dfDict.get(PDFName.of('DW')));
        const widths = new Map<number, number>();
        if (wRaw instanceof PDFArray) for (const [k, v] of parseWArray(wRaw)) widths.set(k, v);
        const desc = dictGet(doc, dfDict, 'FontDescriptor');
        if (desc instanceof PDFDict) {
          const a = numOf(desc.get(PDFName.of('Ascent')));
          const d = numOf(desc.get(PDFName.of('Descent')));
          if (a !== null) fm.ascent = a;
          if (d !== null) fm.descent = d;
        }
        fm.exactWidths = true;
        fm.widthOf = (code: number) => {
          const cid = codeToCid ? (codeToCid.get(code) ?? code) : code;
          return widths.get(cid) ?? dw ?? 1000;
        };
      }
    } else {
      // simple font (Type1 / TrueType / MMType1 / Type3)
      const first = numOf(fontDict.get(PDFName.of('FirstChar')));
      const widthsRaw = lookupObj(doc, fontDict.get(PDFName.of('Widths')));
      const widths = new Map<number, number>();
      if (widthsRaw instanceof PDFArray && first !== null) {
        for (let i = 0; i < widthsRaw.size(); i++) {
          const w = numOf(widthsRaw.get(i));
          if (w !== null) widths.set(first + i, w);
        }
      }
      const desc = dictGet(doc, fontDict, 'FontDescriptor');
      let missing = 500;
      if (desc instanceof PDFDict) {
        const a = numOf(desc.get(PDFName.of('Ascent')));
        const d = numOf(desc.get(PDFName.of('Descent')));
        const mw = numOf(desc.get(PDFName.of('MissingWidth')));
        if (a !== null) fm.ascent = a;
        if (d !== null) fm.descent = d;
        if (mw !== null) missing = mw;
      }
      if (widths.size > 0) {
        fm.exactWidths = true;
        fm.widthOf = (code: number) => widths.get(code) ?? missing;
      } else {
        const std = std14Metrics(baseFont);
        if (std) {
          fm.exactWidths = true;
          fm.widthOf = (code: number) => std.widths[code & 0xff] ?? 500;
          fm.ascent = std.ascent;
          fm.descent = std.descent;
        }
        // else: unknown metrics — widthOf stays at 500 and kill boxes widen
      }
    }
  } catch {
    // malformed font dict — conservative defaults already in place
  }
  metricsCache.set(fontDict, fm);
  return fm;
}

// ---------------------------------------------------------------------------
// tokenizer — byte level, exact spans for verbatim re-emission
// ---------------------------------------------------------------------------

type Tok =
  | { t: 'num'; v: number; start: number; end: number }
  | { t: 'name'; v: string; start: number; end: number }
  | { t: 'str'; bytes: Uint8Array; start: number; end: number }
  | { t: 'arr'; start: number; end: number; open: boolean }
  | { t: 'op'; v: string; start: number; end: number };

export function tokenize(src: Uint8Array): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (isWs(c)) {
      i++;
      continue;
    }
    if (c === 0x25) {
      while (i < n && src[i] !== 0x0a && src[i] !== 0x0d) i++;
      continue;
    }
    const start = i;
    if (c === 0x28) {
      // literal string — escapes + nesting
      const bytes: number[] = [];
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        const b = src[i];
        if (b === 0x5c) {
          i++;
          if (i >= n) break;
          const e = src[i];
          if (e === 0x6e) bytes.push(0x0a);
          else if (e === 0x72) bytes.push(0x0d);
          else if (e === 0x74) bytes.push(0x09);
          else if (e === 0x62) bytes.push(0x08);
          else if (e === 0x66) bytes.push(0x0c);
          else if (e >= 0x30 && e <= 0x37) {
            let val = 0;
            let digits = 0;
            while (i < n && digits < 3 && src[i] >= 0x30 && src[i] <= 0x37) {
              val = val * 8 + (src[i] - 0x30);
              i++;
              digits++;
            }
            i--;
            bytes.push(val & 0xff);
          } else if (e === 0x0a) {
            // line continuation
          } else if (e === 0x0d) {
            if (i + 1 < n && src[i + 1] === 0x0a) i++;
          } else bytes.push(e);
          i++;
        } else if (b === 0x28) {
          depth++;
          bytes.push(b);
          i++;
        } else if (b === 0x29) {
          depth--;
          if (depth > 0) bytes.push(b);
          i++;
        } else {
          bytes.push(b);
          i++;
        }
      }
      toks.push({ t: 'str', bytes: new Uint8Array(bytes), start, end: i });
    } else if (c === 0x3c && i + 1 < n && src[i + 1] === 0x3c) {
      // dict — skip verbatim to matching >>
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === 0x3c && src[i + 1] === 0x3c) {
          depth++;
          i += 2;
        } else if (src[i] === 0x3e && src[i + 1] === 0x3e) {
          depth--;
          i += 2;
        } else if (src[i] === 0x28) {
          i++;
          let sd = 1;
          while (i < n && sd > 0) {
            if (src[i] === 0x5c) i++;
            else if (src[i] === 0x28) sd++;
            else if (src[i] === 0x29) sd--;
            i++;
          }
        } else i++;
      }
      toks.push({ t: 'op', v: '%%dict%%', start, end: i });
    } else if (c === 0x3c) {
      const nib: number[] = [];
      i++;
      while (i < n && src[i] !== 0x3e) {
        const v = hexVal(src[i]);
        if (v >= 0) nib.push(v);
        i++;
      }
      i++;
      const bytes = new Uint8Array(Math.ceil(nib.length / 2));
      for (let k = 0; k < nib.length; k += 2) {
        bytes[k >> 1] = (nib[k] << 4) | (k + 1 < nib.length ? nib[k + 1] : 0);
      }
      toks.push({ t: 'str', bytes, start, end: i });
    } else if (c === 0x5b) {
      toks.push({ t: 'arr', start, end: ++i, open: true });
    } else if (c === 0x5d) {
      toks.push({ t: 'arr', start, end: ++i, open: false });
    } else if (c === 0x2f) {
      i++;
      while (i < n && isRegular(src[i])) i++;
      toks.push({ t: 'name', v: decodeNameBody(latin1(src, start + 1, i)), start, end: i });
    } else if ((c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2d || c === 0x2e) {
      i++;
      while (i < n && isRegular(src[i])) i++;
      const v = parseFloat(latin1(src, start, i));
      toks.push({ t: 'num', v: Number.isFinite(v) ? v : 0, start, end: i });
    } else {
      i++;
      while (i < n && isRegular(src[i])) i++;
      toks.push({ t: 'op', v: latin1(src, start, i), start, end: i });
    }
  }
  return toks;
}

// ---------------------------------------------------------------------------
// stream executor + rewriter
// ---------------------------------------------------------------------------

interface TextState {
  fontDict: PDFDict | null;
  fontName: string;
  size: number; // Tfs
  tc: number;
  tw: number;
  th: number; // Tz/100
  ts: number;
  tl: number;
  tm: Mat;
  tlm: Mat;
}

function freshTextState(): TextState {
  return {
    fontDict: null,
    fontName: '',
    size: 0,
    tc: 0,
    tw: 0,
    th: 1,
    ts: 0,
    tl: 0,
    tm: [...IDENTITY] as Mat,
    tlm: [...IDENTITY] as Mat,
  };
}

interface RunCtx {
  doc: PDFDocument;
  rects: RedactRect[];
  stats: RedactStats;
  resources: PDFDict | undefined;
  depth: number;
}

const MAX_FORM_DEPTH = 8;
const MAX_FORM_EXECUTIONS = 256;

/** P0-2 (task 82): thrown when redaction cannot proceed safely — the 60k
 *  operand cap and the form-execution-limit guard raise this, and the Do-case
 *  catch rethrows it (unlike ordinary per-form decode warnings) so it reaches
 *  the page-level catch in applyTrueRedaction and aborts the export
 *  fail-closed, instead of shipping glyphs the redactor never tested. */
class RedactionAbortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RedactionAbortError';
  }
}

function killTest(rects: RedactRect[], x0: number, y0: number, x1: number, y1: number): boolean {
  for (const r of rects) if (rectsIntersect(r, x0, y0, x1, y1)) return true;
  return false;
}

/** Page-user-space AABB of one glyph (LOCAL box: x∈[0,glyphW], y∈[y0,y1] — the
 *  pen position is already inside tm's translation); true if it hits any rect.
 *  Chain per ISO 32000-1: local point (text space) → tm → the stream's user
 *  space → ctm → page user space, hence mul(tm, ctm) — mul applies its first
 *  argument first, so tm composes UNDER ctm. Identity ctm collapses to tm
 *  exactly, byte-identical to the old mul(ctm, tm) at identity. */
function glyphHit(
  rects: RedactRect[],
  tm: Mat,
  ctm: Mat,
  glyphW: number,
  y0: number,
  y1: number,
  margin: number,
): boolean {
  const bx0 = -margin;
  const bx1 = glyphW + margin;
  const by0 = Math.min(y0, y1) - margin;
  const by1 = Math.max(y0, y1) + margin;
  const m = mul(tm, ctm); // tm (text→stream user space) first, then ctm (→page)
  const pts: Array<[number, number]> = [
    [bx0, by0],
    [bx1, by0],
    [bx0, by1],
    [bx1, by1],
  ].map(([x, y]) => applyPt(m, x, y));
  let ax0 = Infinity;
  let ay0 = Infinity;
  let ax1 = -Infinity;
  let ay1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < ax0) ax0 = x;
    if (x > ax1) ax1 = x;
    if (y < ay0) ay0 = y;
    if (y > ay1) ay1 = y;
  }
  return killTest(rects, ax0, ay0, ax1, ay1);
}

function applyPt(m: Mat, x: number, y: number): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

interface SegElem {
  str?: Uint8Array; // survivor bytes
  kern?: number; // TJ number (thousandths)
}

interface OpRewrite {
  replacement: string | null; // full replacement text incl. operator, or null = verbatim
  glyphsKilled: number;
  fullyKilled: boolean;
}

/**
 * Rewrite one show op. `elems` describes the operands: strings and numbers
 * (TJ may mix). Returns null replacement when nothing was killed.
 */
function rewriteShowOp(
  ctx: RunCtx,
  st: TextState,
  fm: FontMetrics,
  ctm: Mat,
  op: string,
  elems: Array<{ kind: 'str'; bytes: Uint8Array } | { kind: 'num'; v: number }>,
): OpRewrite {
  const strings = elems.filter((e): e is { kind: 'str'; bytes: Uint8Array } => e.kind === 'str');
  if (strings.length === 0 || !st.fontDict) return { replacement: null, glyphsKilled: 0, fullyKilled: false };

  const advScale = fm.fontMatrix0 * st.size * st.th; // Tm-space x-units per width unit
  const tcTh = st.tc * st.th;
  const twTh = st.tw * st.th;
  const margin = fm.exactWidths ? 0 : st.size * 0.15;

  // vertical writing — conservative: drop the whole op if its start is inside
  // (same inner→outer chain as glyphHit: tm first, then ctm)
  if (fm.vertical) {
    const m = mul(st.tm, ctm);
    const [px, py] = applyPt(m, 0, 0);
    const pad = st.size * 2;
    if (killTest(ctx.rects, px - pad, py - pad, px + pad, py + pad)) {
      ctx.stats.verticalOpsDropped++;
      return { replacement: '', glyphsKilled: 0, fullyKilled: true };
    }
    return { replacement: null, glyphsKilled: 0, fullyKilled: false };
  }

  const out: SegElem[] = [];
  let anyKill = false;
  let killCount = 0;

  for (const el of elems) {
    if (el.kind === 'num') {
      // `"` operands aw ac are SPACING settings (ISO 32000-1 §9.4.3), not TJ
      // kern displacements — the executor has already applied them to
      // st.tw/st.tc, and emitting them as kerns (plus the pen shift below)
      // displaced every kill box and the surviving text by
      // -(aw+ac)/1000·Tfs·Th. TJ numbers stay real kerns.
      if (op === '"') continue;
      out.push({ kern: el.v });
      // a TJ number displaces the pen by -n/1000·Tfs·Th (calibrated) — the
      // following strings' kill geometry depends on it
      const d = (-el.v / 1000) * st.size * st.th;
      st.tm[4] += d * st.tm[0];
      st.tm[5] += d * st.tm[1];
      continue;
    }
    const raw = el.bytes;
    const bpc = fm.bytesPerCode;
    const codeCount = bpc === 1 ? raw.length : Math.floor(raw.length / bpc);

    // kill decisions per glyph — LOCAL glyph box (pen lives in tm's translation)
    const y0 = st.ts + fm.descent * fm.fontMatrix0 * st.size;
    const y1 = st.ts + fm.ascent * fm.fontMatrix0 * st.size;

    const kills: boolean[] = [];
    for (let gi = 0; gi < codeCount; gi++) {
      let code = 0;
      if (bpc === 1) code = raw[gi];
      else for (let k = 0; k < bpc; k++) code = code * 256 + raw[gi * bpc + k];
      const w0 = fm.widthOf(code);
      const glyphW = w0 * advScale;
      const isSpace = bpc === 1 && code === 0x20;
      const adv = glyphW + tcTh + (isSpace ? twTh : 0);
      const hit = glyphHit(ctx.rects, st.tm, ctm, glyphW, y0, y1, margin);
      kills.push(hit);
      if (hit) {
        anyKill = true;
        killCount++;
      }
      // advance pen in Tm-space (translate(adv,0)·tm) — every glyph advances,
      // killed or not; TJ kern numbers restore the removed displacement
      st.tm[4] += adv * st.tm[0];
      st.tm[5] += adv * st.tm[1];
    }

    if (!anyKill || killCount === 0) {
      out.push({ str: raw });
      continue;
    }
    // rebuild this string as survivor runs + kern compensations
    let pending: number[] = [];
    let pendingKern = 0;
    const flushPending = () => {
      if (pending.length) {
        out.push({ str: new Uint8Array(pending) });
        pending = [];
      }
    };
    for (let gi = 0; gi < codeCount; gi++) {
      if (kills[gi]) {
        flushPending();
        // recompute this glyph's advance for the compensation kern
        let code = 0;
        if (bpc === 1) code = raw[gi];
        else for (let k = 0; k < bpc; k++) code = code * 256 + raw[gi * bpc + k];
        const isSpace = bpc === 1 && code === 0x20;
        pendingKern += fm.widthOf(code) * advScale + tcTh + (isSpace ? twTh : 0);
      } else {
        if (pendingKern !== 0) {
          flushPending();
          out.push({ kern: (-pendingKern / (st.size * st.th)) * 1000 });
          pendingKern = 0;
        }
        const from = gi * bpc;
        const to = Math.min(raw.length, from + bpc);
        for (let k = from; k < to; k++) pending.push(raw[k]);
      }
    }
    if (pendingKern !== 0) {
      // string ends with a killed run — re-insert its advance HERE so the
      // next TJ element (original kern or string) starts from the right spot
      flushPending();
      out.push({ kern: (-pendingKern / (st.size * st.th)) * 1000 });
      pendingKern = 0;
    }
    flushPending();
  }

  if (!anyKill) return { replacement: null, glyphsKilled: 0, fullyKilled: false };

  const body = out
    .map((e) => (e.str ? escapeLiteralString(e.str) : fmtNum(e.kern ?? 0)))
    .join(' ');

  let replacement: string;
  if (op === 'TJ') {
    replacement = `[${body}] TJ`;
  } else if (op === "'") {
    replacement = `T* [${body}] TJ`;
  } else if (op === '"') {
    // operands were aw ac str — preserve their spacing semantics. E-03: emit
    // `aw Tw ac Tc` — each operator pops ONE operand off the stack, so the
    // previous `aw ac Tw Tc` order made Tw consume ac and Tc consume aw.
    const nums = elems.filter((e): e is { kind: 'num'; v: number } => e.kind === 'num');
    const aw = nums[0]?.v ?? 0;
    const ac = nums[1]?.v ?? 0;
    replacement = `T* ${fmtNum(aw)} Tw ${fmtNum(ac)} Tc [${body}] TJ`;
  } else {
    replacement = `[${body}] TJ`;
  }

  const fullyKilled = strings.every((s) => s.bytes.length === 0) || out.every((e) => e.str === undefined);
  return { replacement, glyphsKilled: killCount, fullyKilled };
}

export function executeStream(
  doc: PDFDocument,
  src: Uint8Array,
  resources: PDFDict | undefined,
  rects: RedactRect[],
  stats: RedactStats,
  depth: number,
  // R-02b: form XObject write-backs are async (deflate pump) while this
  // executor is sync — the caller supplies one shared array across all
  // recursion levels and awaits it before doc.save(), so a still-pending
  // rewrite can never race serialization into stale bytes.
  pendingWrites: Array<Promise<void>> = [],
  // Form-space CTM: the CTM this stream starts in — identity for page content
  // (rects are page user space) and, for a Form XObject, the form /Matrix
  // applied FIRST then the invoking CTM (ISO 32000-1 §8.10.2, concatenated
  // in the same manner as cm). Seeding ctm with it is exactly equivalent to
  // the parent having run `cm Matrix` before invoking the child stream.
  baseCtm: Mat = IDENTITY,
): Uint8Array {
  const ctx: RunCtx = { doc, rects, stats, resources, depth };
  const toks = tokenize(src);
  const out = new ByteWriter();
  let lastCopied = 0;
  const operands: Tok[] = [];
  // SEC-B2: O(1) open-array tracking (the old backward rescan per token was
  // quadratic on hostile streams) + a hard cap so an unclosed multi-million-
  // token '[' array aborts the redaction instead of OOM-ing the tab.
  let arrayDepth = 0;
  const gstack: Array<{ ctm: Mat; st: Partial<TextState> }> = [];
  // defensive copy: ctm is only ever reassigned below, but never alias the
  // caller-passed array (incl. the shared IDENTITY constant)
  let ctm: Mat = [...baseCtm] as Mat;
  let st = freshTextState();
  let formsExecuted = 0;

  const copyThrough = (end: number) => {
    if (end > lastCopied) out.pushBytes(src.subarray(lastCopied, end));
  };

  for (let ti = 0; ti < toks.length; ti++) {
    const tok = toks[ti];
    if (tok.t !== 'op') {
      // P0-1 (task 82): the array-CLOSING token must stay inside the protected
      // window too. arrayDepth is decremented below BEFORE the eviction guard
      // runs, so at the outer `]` the splice kept only the last 12 operand
      // tokens and evicted the opening `[` of any TJ array with more than 11
      // inner tokens; the TJ handler then found no `[` (openIdx = -1) and
      // silently skipped the rewrite — every glyph in the array survived under
      // the opaque cover. Treat the closer as still-protected: the TJ scan
      // needs it (lastIndexOf `]`) to locate the array span.
      const closingArr = tok.t === 'arr' && !tok.open;
      if (tok.t === 'arr') {
        arrayDepth = Math.max(0, arrayDepth + (tok.open ? 1 : -1));
      }
      operands.push(tok);
      if (arrayDepth > 0 || closingArr) {
        // never drop tokens while an array is open (or just closed — P0-1) —
        // TJ arrays can be long and losing the open bracket would silently
        // disable the rewrite — but a hostile never-closed array must fail
        // closed, not exhaust memory
        if (operands.length > 60_000) {
          throw new RedactionAbortError(
            'redact: operand buffer exceeded 60k inside an open array — hostile/degenerate content stream, aborting fail-closed',
          );
        }
      } else if (operands.length > 12) {
        operands.splice(0, operands.length - 12);
      }
      continue;
    }
    const op = tok.v;

    // inline images: BI ... ID <binary> EI — copy verbatim
    if (op === 'BI') {
      // find the ID token then scan raw for EI
      let j = ti + 1;
      while (j < toks.length) {
        const tk = toks[j];
        if (tk.t === 'op' && tk.v === 'ID') break;
        j++;
      }
      const endId = j < toks.length ? toks[j].end : src.length;
      let k = endId;
      let eiEnd = -1;
      while (k < src.length - 1) {
        if (src[k] === 0x45 && src[k + 1] === 0x49) {
          const before = k > 0 && isWs(src[k - 1]);
          const after = k + 2 >= src.length || isWs(src[k + 2]) || isDelim(src[k + 2]);
          if (before && after) {
            eiEnd = k + 2;
            break;
          }
        }
        k++;
      }
      const end = eiEnd >= 0 ? eiEnd : src.length;
      copyThrough(end);
      lastCopied = end;
      operands.length = 0;
      ti = j; // loop continues after ID; EI token gets parsed normally next
      continue;
    }

    switch (op) {
      case 'q':
        gstack.push({ ctm: [...ctm] as Mat, st: { size: st.size, tc: st.tc, tw: st.tw, th: st.th, ts: st.ts, tl: st.tl, fontDict: st.fontDict, fontName: st.fontName } });
        if (gstack.length > 256) gstack.shift();
        break;
      case 'Q': {
        const g = gstack.pop();
        if (g) {
          ctm = g.ctm;
          Object.assign(st, g.st);
        }
        break;
      }
      case 'cm': {
        const nums = lastNums(operands, 6);
        if (nums) ctm = mul([nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]], ctm);
        break;
      }
      case 'BT':
        st.tm = [...IDENTITY] as Mat;
        st.tlm = [...IDENTITY] as Mat;
        break;
      case 'Tf': {
        const name = lastName(operands);
        const size = lastNums(operands, 1);
        if (name) {
          st.fontName = name;
          st.fontDict = resolveFont(ctx, name);
        }
        if (size) st.size = size[0];
        break;
      }
      case 'Tc':
        if (lastNums(operands, 1)) st.tc = lastNums(operands, 1)![0];
        break;
      case 'Tw':
        if (lastNums(operands, 1)) st.tw = lastNums(operands, 1)![0];
        break;
      case 'Tz':
        if (lastNums(operands, 1)) st.th = lastNums(operands, 1)![0] / 100;
        break;
      case 'Ts':
        if (lastNums(operands, 1)) st.ts = lastNums(operands, 1)![0];
        break;
      case 'TL':
        if (lastNums(operands, 1)) st.tl = lastNums(operands, 1)![0];
        break;
      case 'Td': {
        const d = lastNums(operands, 2);
        if (d) {
          st.tlm = mul([1, 0, 0, 1, d[0], d[1]], st.tlm);
          st.tm = [...st.tlm] as Mat;
        }
        break;
      }
      case 'TD': {
        const d = lastNums(operands, 2);
        if (d) {
          st.tl = -d[1];
          st.tlm = mul([1, 0, 0, 1, d[0], d[1]], st.tlm);
          st.tm = [...st.tlm] as Mat;
        }
        break;
      }
      case 'Tm': {
        const d = lastNums(operands, 6);
        if (d) {
          st.tm = [d[0], d[1], d[2], d[3], d[4], d[5]];
          st.tlm = [...st.tm] as Mat;
        }
        break;
      }
      case 'T*':
        st.tlm = mul([1, 0, 0, 1, 0, -st.tl], st.tlm);
        st.tm = [...st.tlm] as Mat;
        break;
      case 'Tj':
      case "'":
      case '"':
      case 'TJ': {
        // R-01 (ISO 32000-1 §9.4.3): `'` and `"` are "show text with line
        // advance" — they BEGIN with a T*, i.e. tlm translated by -tl in y and
        // tm re-synced to it. This must land on the executor state BEFORE any
        // kill-box work: rewriteShowOp derives glyph geometry from st.tm/st.tlm,
        // so with the advance skipped every box for these ops (and every later
        // Td, which is relative to the stale tlm) sat one line off — a rect
        // covering the true line killed nothing and the glyphs survived
        // verbatim under the opaque cover. The advance applies unconditionally
        // (it is part of the operator's semantics, not of the rewrite), keeping
        // the state valid even when the rewrite path below is skipped.
        if (op === "'" || op === '"') {
          st.tlm = mul([1, 0, 0, 1, 0, -st.tl], st.tlm);
          st.tm = [...st.tlm] as Mat;
        }
        if (op === '"') {
          // ISO 32000-1 §9.4.3: `"` also SETS word/char spacing from its
          // aw ac operands before showing. The executor never applied this, so
          // st.tw/st.tc stayed stale for every later op in the block and
          // rewriteShowOp's tc/tw-scaled advances used the pre-`"` values.
          // Applied before the rewrite (operator semantics, not rewrite
          // machinery — mirrors the T* advance above); rewriteShowOp in turn
          // no longer treats these operands as TJ kern displacements.
          const strIdx = lastIndexOfStr(operands);
          // locals: TS can't narrow operands[strIdx - n] through the union by
          // a check on a non-constant index expression
          const awTok = strIdx >= 2 ? operands[strIdx - 2] : null;
          const acTok = strIdx >= 2 ? operands[strIdx - 1] : null;
          if (awTok && acTok && awTok.t === 'num' && acTok.t === 'num') {
            st.tw = awTok.v;
            st.tc = acTok.v;
          }
        }
        // task 84 (triage P0-3 audit): `Tf` is required before any show op
        // (ISO 32000-1 §9.4.1); a show op with no font renders UNDEFINED —
        // some viewers fall back to a default font and paint glyphs the
        // redactor can neither measure nor test. The rewrite path is skipped
        // (fm is null); counting + surfacing keeps the skip visible instead
        // of silently fail-open. Zero-size fonts are NOT counted — size 0
        // glyphs paint nothing, the skip is correct there.
        if (rects.length > 0 && !st.fontDict) stats.fontlessShowOps++;
        const fm = st.fontDict ? fontMetrics(doc, st.fontDict) : null;
        if (fm && st.size !== 0 && rects.length > 0) {
          let elems: Array<{ kind: 'str'; bytes: Uint8Array } | { kind: 'num'; v: number }> | null = null;
          let opStart = -1;
          if (op === 'TJ') {
            // find the array in the operand buffer
            const closeIdx = operands.map((o) => o.t === 'arr' && !o.open).lastIndexOf(true);
            if (closeIdx >= 0) {
              const openIdx = operands.findIndex((o) => o.t === 'arr' && o.open);
              if (openIdx >= 0 && openIdx < closeIdx) {
                elems = operands.slice(openIdx + 1, closeIdx).map(tokToElem);
                opStart = operands[openIdx].start;
              }
            }
          } else if (op === '"') {
            const strIdx = lastIndexOfStr(operands);
            if (strIdx >= 1) {
              elems = [tokToElem(operands[strIdx - 2]), tokToElem(operands[strIdx - 1]), tokToElem(operands[strIdx])];
              opStart = operands[strIdx - 2].start;
            }
          } else {
            const strIdx = lastIndexOfStr(operands);
            if (strIdx >= 0) {
              elems = [tokToElem(operands[strIdx])];
              opStart = operands[strIdx].start;
            }
          }
          if (elems) {
            const rewritten = rewriteShowOp(ctx, st, fm, ctm, op, elems);
            if (rewritten.replacement !== null) {
              // copy everything BEFORE the op's first operand, write the
              // replacement, then jump past the original span INCLUDING the
              // operator token (tok.end covers operands + operator)
              if (opStart > lastCopied) out.pushBytes(src.subarray(lastCopied, opStart));
              out.pushAscii(rewritten.replacement);
              out.pushAscii(' ');
              lastCopied = tok.end;
              stats.glyphsKilled += rewritten.glyphsKilled;
              if (rewritten.fullyKilled) stats.opsFullyKilled++;
              else stats.opsPartiallyRewritten++;
            }
          }
        }
        break;
      }
      case 'Do': {
        const name = lastName(operands);
        if (name && depth < MAX_FORM_DEPTH && formsExecuted < MAX_FORM_EXECUTIONS) {
          const xo = dictGet(doc, resources, 'XObject');
          if (xo instanceof PDFDict) {
            const obj = lookupObj(doc, xo.get(PDFName.of(name)));
            if (obj instanceof PDFStream) {
              const sub = obj.dict.get(PDFName.of('Subtype'));
              const subType = sub instanceof PDFName ? sub.asString() : '';
              if (subType === '/Form') {
                formsExecuted++;
                stats.formsExecuted++;
                const mtxRaw = obj.dict.get(PDFName.of('Matrix'));
                const mtx = mtxRaw instanceof PDFArray && mtxRaw.size() === 6
                  ? ([
                      numOf(mtxRaw.get(0)) ?? 1,
                      numOf(mtxRaw.get(1)) ?? 0,
                      numOf(mtxRaw.get(2)) ?? 0,
                      numOf(mtxRaw.get(3)) ?? 1,
                      numOf(mtxRaw.get(4)) ?? 0,
                      numOf(mtxRaw.get(5)) ?? 0,
                    ] as Mat)
                  : ([...IDENTITY] as Mat);
                let res: PDFDict | undefined;
                const r = dictGet(doc, obj.dict, 'Resources');
                if (r instanceof PDFDict) res = r;
                else res = resources; // lenient fallback
                const savedTm = [...st.tm] as Mat;
                const savedTlm = [...st.tlm] as Mat;
                try {
                  const raw = decodePDFRawStream(obj as PDFRawStream).decode();
                  // Post-decode ceiling (SEC-B4) — executeStream is fully
                  // synchronous, so there is no streaming inflate here; the
                  // cap stops a bomb form from flowing into the recursive
                  // rewrite. Unlike an ordinary decode failure this is
                  // RETHROWN, not downgraded to a warning: the stream IS
                  // decodable, we only refuse its size, and silently skipping
                  // the form would leave its glyphs unredacted (a leak).
                  assertActualSize(`form xobject "${name}"`, raw.length);
                  // Form-space CTM: the child's base CTM concatenates the form
                  // /Matrix with the invoking CTM exactly like a cm operator
                  // (ISO 32000-1 §8.10.2) — Matrix maps form space first, then
                  // the parent ctm maps on to page user space, so kill boxes
                  // inside the form land where the viewer paints the glyphs.
                  // The old code built mul(ctm, mtx) (order inverted — it read
                  // the then-inverted mul note) and never passed it: the child
                  // executed with ctm = identity and tested rects against raw
                  // FORM-space coordinates — misses (leaks) and over-kills.
                  const innerCtm = mul(mtx, ctm);
                  const inner = executeStream(doc, raw, res, rects, stats, depth + 1, pendingWrites, innerCtm);
                  if (inner !== raw) {
                    // write the form stream back through its ref (or inline dict).
                    // R-02b: this used to be fire-and-forget (`void`) — the async
                    // deflate could still be pending when the exporter serialized,
                    // nondeterministically shipping the form's OLD bytes. Collect
                    // the promise instead; applyTrueRedaction awaits it and fails
                    // closed on rejection (an un-redacted form leaking is worse
                    // than a failed export).
                    pendingWrites.push(replaceStream(doc, obj as PDFRawStream, inner));
                  }
                } catch (error) {
                  if (error instanceof DecompressionLimitError) throw error; // fail closed — the page-level catch records it
                  // P0-2 (task 82): a RedactionAbortError raised INSIDE a child
                  // form (its own Do limits exhausted, or its 60k operand cap)
                  // must survive every nesting level — downgrading it to a
                  // warning here would ship the child's untested glyphs.
                  if (error instanceof RedactionAbortError) throw error; // fail closed — the page-level catch records it
                  stats.warnings.push(`form xobject "${name}" could not be processed`);
                }
                st.tm = savedTm;
                st.tlm = savedTlm;
              }
            }
          }
        } else if (name && rects.length > 0) {
          // P0-2 (task 82): execution limits exhausted — a skipped Form
          // XObject's glyphs are never tested against the kill boxes, so the
          // old silent skip shipped text the viewer renders but the redactor
          // never saw (leak). Fail closed the same way the 60k operand cap and
          // the post-decode ceiling do: abort via the page-level catch. Only
          // when redaction rects are active — rect-less runs keep the
          // historical silent skip, and non-form targets (/Image, missing
          // names) were never part of the rewrite contract.
          const xo = dictGet(doc, resources, 'XObject');
          if (xo instanceof PDFDict) {
            const obj = lookupObj(doc, xo.get(PDFName.of(name)));
            if (
              obj instanceof PDFStream &&
              obj.dict.get(PDFName.of('Subtype')) instanceof PDFName &&
              (obj.dict.get(PDFName.of('Subtype')) as PDFName).asString() === '/Form'
            ) {
              throw new RedactionAbortError(
                `redact: form XObject "${name}" not executed — form limits exhausted (depth ${depth}/${MAX_FORM_DEPTH}, executions ${formsExecuted}/${MAX_FORM_EXECUTIONS}) with redaction rects active — failing closed, aborting`,
              );
            }
          }
        }
        break;
      }
      default:
        break;
    }

    copyThrough(tok.end);
    lastCopied = tok.end;
    operands.length = 0;
  }
  copyThrough(src.length);

  if (out.length === src.length) {
    const a = out.toUint8Array();
    let same = true;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== src[i]) {
        same = false;
        break;
      }
    }
    if (same) return src;
  }
  return out.toUint8Array();
}

function tokToElem(tok: Tok): { kind: 'str'; bytes: Uint8Array } | { kind: 'num'; v: number } {
  if (tok.t === 'str') return { kind: 'str', bytes: tok.bytes };
  if (tok.t === 'num') return { kind: 'num', v: tok.v };
  return { kind: 'num', v: 0 };
}

function lastIndexOfStr(operands: Tok[]): number {
  for (let i = operands.length - 1; i >= 0; i--) if (operands[i].t === 'str') return i;
  return -1;
}

function lastNums(operands: Tok[], count: number): number[] | null {
  const nums: number[] = [];
  for (let i = operands.length - 1; i >= 0 && nums.length < count; i--) {
    const t = operands[i];
    if (t.t === 'num') nums.unshift(t.v);
    else break;
  }
  return nums.length === count ? nums : null;
}

function lastName(operands: Tok[]): string | null {
  for (let i = operands.length - 1; i >= 0; i--) {
    const t = operands[i];
    if (t.t === 'name') return t.v;
    if (t.t === 'num') continue;
    break;
  }
  return null;
}

function resolveFont(ctx: RunCtx, name: string): PDFDict | null {
  const fonts = dictGet(ctx.doc, ctx.resources, 'Font');
  if (!(fonts instanceof PDFDict)) return null;
  const f = lookupObj(ctx.doc, fonts.get(PDFName.of(name)));
  return f instanceof PDFDict ? f : null;
}

async function replaceStream(doc: PDFDocument, original: PDFRawStream, bytes: Uint8Array): Promise<void> {
  const deflated = await deflateBytes(bytes);
  // R-02: rebuild the dict from the ORIGINAL entries rather than a bare
  // {Length, Filter} skeleton. For page content streams the skeleton happened
  // to be enough, but the `Do` recursion hands us Form XObjects too — there it
  // destroyed /Type, /Subtype /Form, /BBox, /Matrix, /Resources and /Group,
  // leaving viewers rendering the whole form blank or erroring.
  const dict = doc.context.obj({});
  for (const [key, value] of original.dict.entries()) dict.set(key, value);
  // The rewritten bytes carry a different filter state: drop the old Filter
  // AND its DecodeParms unconditionally — a stale DecodeParms beside the new
  // single FlateDecode would corrupt the stream — then re-add the filter only
  // when deflate actually succeeded; uncompressed bytes must ship filterless.
  dict.delete(PDFName.of('Filter'));
  dict.delete(PDFName.of('DecodeParms'));
  dict.set(PDFName.of('Length'), PDFNumber.of(deflated ? deflated.data.length : bytes.length));
  if (deflated) dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
  // mutate in place so every reference to this stream sees the new bytes
  // (readonly is compile-time only — the fields are plain JS properties)
  const mutable = original as unknown as { dict: PDFDict; contents: Uint8Array };
  mutable.dict = dict;
  mutable.contents = deflated ? deflated.data : bytes;
}

// ---------------------------------------------------------------------------
// top-level API
// ---------------------------------------------------------------------------

function pageResources(doc: PDFDocument, pageNode: PDFDict): PDFDict | undefined {
  let node: unknown = pageNode;
  let guard = 0;
  while (node instanceof PDFDict && guard++ < 32) {
    const res = lookupObj(doc, node.get(PDFName.of('Resources')));
    if (res instanceof PDFDict) return res;
    node = lookupObj(doc, node.get(PDFName.of('Parent')));
  }
  return undefined;
}

function contentStreams(doc: PDFDocument, pageNode: PDFDict): PDFRawStream[] {
  const raw = lookupObj(doc, pageNode.get(PDFName.of('Contents')));
  const streams: PDFRawStream[] = [];
  if (raw instanceof PDFRawStream) streams.push(raw);
  else if (raw instanceof PDFArray) {
    for (let i = 0; i < raw.size(); i++) {
      const el = lookupObj(doc, raw.get(i));
      if (el instanceof PDFRawStream) streams.push(el);
    }
  }
  return streams;
}

function annotRect(doc: PDFDocument, dict: PDFDict): RedactRect | null {
  const r = lookupObj(doc, dict.get(PDFName.of('Rect')));
  if (!(r instanceof PDFArray) || r.size() < 4) return null;
  const nums = [0, 1, 2, 3].map((i) => numOf(r.get(i)));
  if (nums.some((v) => v === null)) return null;
  const x0 = Math.min(nums[0]!, nums[2]!);
  const x1 = Math.max(nums[0]!, nums[2]!);
  const y0 = Math.min(nums[1]!, nums[3]!);
  const y1 = Math.max(nums[1]!, nums[3]!);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function rectHitsAny(rects: RedactRect[], r: RedactRect): boolean {
  return rects.some((q) => rectsIntersect(q, r.x, r.y, r.x + r.w, r.y + r.h));
}

/**
 * Decode a page content stream under the decompression ceilings (tech-debt #18
 * / audit SEC-B4). FlateDecode-only streams take the streaming inflate first:
 * it refuses MID-FLIGHT once the expansion crosses the ceiling, so a lying
 * /Length can never materialize the bomb in full. Any other filter — or a
 * browser without DecompressionStream — keeps the original sync decode,
 * capped post-decode so oversized buffers never reach the tokenizer.
 */
async function decodeContentStreamWithCeiling(stream: PDFRawStream): Promise<Uint8Array> {
  const filter = stream.dict.lookup(PDFName.of('Filter'));
  let flateOnly = false;
  if (filter instanceof PDFName) {
    flateOnly = filter.asString() === '/FlateDecode';
  } else if (filter instanceof PDFArray && filter.size() === 1) {
    const first = filter.lookup(0);
    flateOnly = first instanceof PDFName && first.asString() === '/FlateDecode';
  }
  if (flateOnly) {
    try {
      const inflated = await inflateWithCeiling(stream.contents);
      if (inflated) {
        // Belt-and-braces: the streaming loop already caps its running total;
        // this only guards a future caller passing a larger custom ceiling.
        assertActualSize('page content stream', inflated.length);
        return inflated;
      }
    } catch (error) {
      if (error instanceof DecompressionLimitError) throw error; // bomb — fail the page (page-level catch records it)
      // Corrupt flate payload: fall through to the sync decode so the failure
      // mode (and its message) matches the pre-ceiling behavior exactly —
      // that is what keeps legitimate files byte-for-byte on the old path.
    }
  }
  const dec = decodePDFRawStream(stream).decode();
  // Post-decode cap for non-flate filters and the no-DecompressionStream
  // fallback: an oversized buffer must not reach executeStream's tokenizer and
  // rewrite machinery. Honest limitation of the sync path (audit SEC-B4): the
  // decode's own allocation spike is bounded only by the streaming path above.
  assertActualSize('page content stream', dec.length);
  return dec;
}

/**
 * Apply true redaction: remove every glyph/annotation/widget under the given
 * rects (page user space) from the document. Throws if a page cannot be
 * processed (fail-closed — a black box alone would silently leak text).
 */
export async function applyTrueRedaction(
  doc: PDFDocument,
  pageRects: Map<number, RedactRect[]>,
): Promise<RedactStats> {
  const stats: RedactStats = {
    pagesProcessed: 0,
    streamsRewritten: 0,
    opsFullyKilled: 0,
    opsPartiallyRewritten: 0,
    glyphsKilled: 0,
    formsExecuted: 0,
    verticalOpsDropped: 0,
    annotsRemoved: 0,
    fieldsRemoved: 0,
    bytesBefore: 0,
    bytesAfter: 0,
    warnings: [],
    fontlessShowOps: 0,
    xfaStripped: false,
  };
  const failedPages: number[] = [];
  // task 84 (XFA passthrough audit): strip /AcroForm /XFA FIRST — before the
  // field-removal block below calls doc.getForm() (pdf-lib strips XFA as an
  // undeclared side effect of getForm, PDFDocument.js:192) and before any
  // content work. The XFA XML template + merged values can carry the very
  // strings the content-stream pass is about to kill, recoverable by
  // inspecting the file's objects; data minimization removes the entry so the
  // shipped document's text surface is its real (redacted) page content plus
  // the flattened AcroForm. Idempotent with pdf-lib's own side effect (when
  // the exporter already called getForm() for flatten/field work, the entry
  // is gone before we get here — the byte-level guarantee holds either way;
  // the stat reports only strips THIS engine performed).
  try {
    const acro = doc.catalog.lookup(PDFName.of('AcroForm'));
    if (acro instanceof PDFDict && acro.get(PDFName.of('XFA'))) {
      acro.delete(PDFName.of('XFA'));
      stats.xfaStripped = true;
    }
  } catch {
    // no catalog/AcroForm — fine
  }
  // R-02b: the Do recursion rewrites Form XObject streams asynchronously, but
  // executeStream itself is synchronous, so those write-backs cannot be
  // awaited inline. Collect them here (one shared array across every page,
  // stream and recursion level) and drain before this function resolves — the
  // exporter awaits applyTrueRedaction before doc.save(), making this the last
  // defense against serializing a form's pre-rewrite bytes.
  const pendingFormWrites: Array<Promise<void>> = [];

  for (const [pageIndex, rects] of pageRects) {
    if (pageIndex < 0 || pageIndex >= doc.getPageCount()) continue;
    try {
      const page = doc.getPage(pageIndex);
      const node = page.node as unknown as PDFDict;
      const resources = pageResources(doc, node);
      const streams = contentStreams(doc, node);
      if (streams.length === 0) continue;
      stats.pagesProcessed++;

      for (const stream of streams) {
        const dec = await decodeContentStreamWithCeiling(stream);
        stats.bytesBefore += dec.length;
        // page content starts in page user space (identity) — the space the
        // rects are expressed in
        const out = executeStream(doc, dec, resources, rects, stats, 0, pendingFormWrites, IDENTITY);
        if (out !== dec) {
          stats.streamsRewritten++;
          await replaceStream(doc, stream, out);
          stats.bytesAfter += out.length;
        } else {
          stats.bytesAfter += dec.length;
        }
      }

      // remove PDF annotations under the rects
      const annots = lookupObj(doc, node.get(PDFName.of('Annots')));
      if (annots instanceof PDFArray) {
        const keep: unknown[] = [];
        for (let i = 0; i < annots.size(); i++) {
          const el = lookupObj(doc, annots.get(i));
          let remove = false;
          if (el instanceof PDFDict) {
            const ar = annotRect(doc, el);
            if (ar && rectHitsAny(rects, ar)) remove = true;
          }
          if (remove) stats.annotsRemoved++;
          else keep.push(annots.get(i));
        }
        if (keep.length !== annots.size()) {
          node.set(PDFName.of('Annots'), doc.context.obj(keep as unknown as Parameters<typeof doc.context.obj>[0]));
        }
      }
    } catch (error) {
      failedPages.push(pageIndex + 1);
      stats.warnings.push(`page ${pageIndex + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // remove AcroForm fields whose widgets sit under the rects
  try {
    const form = doc.getForm();
    const pageRefRects = new Map<string, RedactRect[]>();
    for (const [pageIndex, rects] of pageRects) {
      if (pageIndex >= doc.getPageCount()) continue;
      pageRefRects.set(doc.getPage(pageIndex).ref.toString(), rects);
    }
    for (const field of form.getFields()) {
      try {
        // pdf-lib 1.17 exposes widgets on the low-level acro field (runtime
        // prototype; not in the public d.ts — same cast pattern as exporter)
        const acro = (field as unknown as { acroField?: { getWidgets?: () => Array<{ dict: PDFDict }> } }).acroField;
        const widgets = acro?.getWidgets?.() ?? [];
        for (const widget of widgets) {
          const pageRef = widget.dict.get(PDFName.of('P'));
          const key = pageRef instanceof PDFRef ? pageRef.toString() : '';
          const rects = pageRefRects.get(key);
          if (!rects) continue;
          const rectRaw = lookupObj(doc, widget.dict.get(PDFName.of('Rect')));
          if (!(rectRaw instanceof PDFArray) || rectRaw.size() < 4) continue;
          const n0 = numOf(rectRaw.get(0));
          const n1 = numOf(rectRaw.get(1));
          const n2 = numOf(rectRaw.get(2));
          const n3 = numOf(rectRaw.get(3));
          if (n0 === null || n1 === null || n2 === null || n3 === null) continue;
          const wr: RedactRect = {
            x: Math.min(n0, n2),
            y: Math.min(n1, n3),
            w: Math.abs(n2 - n0),
            h: Math.abs(n3 - n1),
          };
          if (rectHitsAny(rects, wr)) {
            form.removeField(field);
            stats.fieldsRemoved++;
            break;
          }
        }
      } catch {
        // individual field — skip
      }
    }
  } catch {
    // no AcroForm — fine
  }

  if (stats.fontlessShowOps > 0) {
    stats.warnings.push(
      `${stats.fontlessShowOps} show op(s) ran without a set font under active redaction — skipped (non-conforming content; viewer fallback rendering cannot be measured or killed)`,
    );
  }

  // R-02b: drain every collected form write-back BEFORE resolving — fail
  // closed on rejection (a form whose rewritten bytes never landed would ship
  // its glyphs unredacted, which is worse than a failed export). Draining
  // before the failedPages throw also leaves no rejection orphaned when the
  // page-level failure path aborts the export.
  try {
    await Promise.all(pendingFormWrites);
  } catch (error) {
    throw new Error(
      `true redaction: form XObject rewrite failed to persist: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (failedPages.length) {
    const detail = stats.warnings.slice(0, 4).join(' | ');
    throw new Error(`true redaction failed on page(s) ${failedPages.join(', ')}${detail ? ` — ${detail}` : ''}`);
  }
  return stats;
}

/** Last export's redaction stats — surfaced via the debug hook for E2E. */
let lastStats: RedactStats | null = null;
export function getLastRedactStats(): RedactStats | null {
  return lastStats;
}
export function setLastRedactStats(s: RedactStats | null): void {
  lastStats = s;
}
