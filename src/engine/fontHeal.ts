// fontHeal — Task 95 (v3.28.2): repair embedded TrueType font programs so
// Adobe Acrobat accepts them. Root cause of “Cannot extract the embedded
// font ‘<name>’” (reported on the SWACHH authority-letter export,
// 2026-12-25): @pdf-lib/fontkit’s TTFSubset.encode() ships the FontFile2
// program with ONLY {head, hhea, loca, maxp, glyf, hmtx, cvt , fpgm, prep}
// — its own source comments acknowledge “additional tables required for
// standalone fonts: name, cmap, OS/2, post” but emit none of them. pdf.js /
// Chrome render fine; Acrobat’s font engine refuses to extract such a
// program and warns on every open.
//
// Repair strategy (structure-only, zero glyph changes):
//   post   → synthesized version 3.0 header (glyph names not required).
//   cmap   → synthesized (3,0) format-4 symbolic map 0xF000+gid → gid
//            (the Adobe/Word subset convention; CID rendering never uses
//            cmap, but Acrobat wants a well-formed table), format 12
//            (3,10) when the subset exceeds the format-4 code space.
//   name   → grafted verbatim from the vendored source face when the
//            FontDescriptor name matches one (self-contained table), else
//            synthesized minimal format-0 name.
//   OS/2   → grafted verbatim when available (optional, skipped otherwise).
// Every pre-existing table is preserved BYTE-FOR-BYTE except head’s
// checkSumAdjustment, which is recomputed per spec. A program that does not
// parse as plain TrueType (sfnt 0x00010000) or lacks any core glyph table
// is left untouched — never guess on foreign data.

import { PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFDocument } from 'pdf-lib';

/** Core tables a healable glyph program must already contain. */
export const REQUIRED_TT_TABLES = ['head', 'hhea', 'hmtx', 'maxp', 'glyf', 'loca'] as const;
/** Tables this heal can synthesize or graft when absent. */
export const HEALABLE_TT_TABLES = ['name', 'post', 'cmap', 'OS/2'] as const;
/**
 * Tables whose absence triggers the rebuild (Acrobat's minimum for extracting
 * a TrueType program). OS/2 is optional per OpenType — it is grafted
 * opportunistically when a matching vendored face exists, but never required,
 * so heal passes converge (idempotence) even without a graft source.
 */
export const HEAL_TRIGGER_TABLES = ['name', 'post', 'cmap'] as const;

export interface TTFProgram {
  /** sfnt version magic of the source program (0x00010000 or legacy 'true') — preserved on rebuild. */
  sfntVersion: number;
  tables: Map<string, Uint8Array>;
  numGlyphs: number;
}

function u32be(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function u16be(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}
function tag4(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

/**
 * Parse a plain TrueType table directory. Both standard (0x00010000) and the
 * legacy Apple ('true', 0x74727565) sfnt magic are accepted — fontkit's
 * subsetter writes the latter, and fontTools/Acrobat both treat it as valid
 * plain TrueType. CFF ('OTTO') and collections ('ttcf') return null: those
 * are never healed here (CFF ships as FontFile3).
 */
export function parseTrueTypeProgram(program: Uint8Array): TTFProgram | null {
  if (program.length < 12) return null;
  const sfnt = u32be(program, 0);
  if (sfnt !== 0x00010000 && sfnt !== 0x74727565) return null;
  const numTables = u16be(program, 4);
  if (numTables < 1 || 12 + numTables * 16 > program.length) return null;
  const tables = new Map<string, Uint8Array>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const off = u32be(program, rec + 8);
    const len = u32be(program, rec + 12);
    if (off > program.length || len > program.length - off) return null; // corrupt — refuse
    tables.set(tag4(program, rec), program.subarray(off, off + len));
  }
  for (const req of REQUIRED_TT_TABLES) if (!tables.has(req)) return null;
  const maxp = tables.get('maxp')!;
  if (maxp.length < 6) return null;
  // numGlyphs is uint16 at offset 4 in BOTH maxp versions (0.5 and 1.0).
  const numGlyphs = u16be(maxp, 4);
  if (numGlyphs < 1) return null;
  const head = tables.get('head')!;
  if (head.length < 54) return null;
  const loca = tables.get('loca')!;
  const expectedLoca = (u16be(head, 50) === 0 ? 2 : 4) * (numGlyphs + 1);
  if (loca.length < expectedLoca) return null; // loca shorter than numGlyphs demands — corrupt
  return { sfntVersion: sfnt, tables, numGlyphs };
}

/** Per-table checksum (ISO 32000-1 / OpenType §6): uint32 sum, zero-padded tail. */
export function tableChecksum(data: Uint8Array): number {
  let sum = 0;
  const n4 = data.length & ~3;
  for (let i = 0; i < n4; i += 4) {
    sum = (sum + u32be(data, i)) >>> 0;
  }
  if (n4 < data.length) {
    let last = 0;
    for (let i = n4; i < data.length; i++) last = (last | (data[i] << (24 - 8 * (i - n4)))) >>> 0;
    sum = (sum + last) >>> 0;
  }
  return sum;
}

/** post version 3.0 — 32-byte header, no glyph-name array (valid TrueType). */
export function buildPostV3(): Uint8Array {
  const b = new Uint8Array(32);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, 0x00030000); // version 3.0
  dv.setInt16(8, -100); // underlinePosition (FUnits)
  dv.setInt16(10, 50); // underlineThickness
  return b;
}

/**
 * Synthetic (3,0) format-4 symbolic cmap: code 0xF000+gid → gid, plus the
 * spec-required 0xFFFF terminator segment. n must fit the format-4 code
 * space (0xF000 + n − 1 ≤ 0xFFFE ⇒ n ≤ 4095); callers pass n > 4095 to
 * buildCmapFormat12 instead.
 */
export function buildCmapFormat4(n: number): Uint8Array {
  if (n < 1 || n > 4095) throw new Error(`format-4 cmap needs 1..4095 glyphs, got ${n}`);
  const b = new Uint8Array(12 + 32);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, 0); // cmap version
  dv.setUint16(2, 1); // numTables
  dv.setUint16(4, 3); // platformID — Windows
  dv.setUint16(6, 0); // encodingID — symbolic
  dv.setUint32(8, 12); // subtable offset
  const s = 12;
  dv.setUint16(s + 0, 4); // format
  dv.setUint16(s + 2, 32); // length
  dv.setUint16(s + 4, 0); // language
  dv.setUint16(s + 6, 4); // segCountX2 = 2 segments
  dv.setUint16(s + 8, 4); // searchRange
  dv.setUint16(s + 10, 1); // entrySelector
  dv.setUint16(s + 12, 0); // rangeShift
  dv.setUint16(s + 14, 0xf000 + n - 1); // endCode[0]
  dv.setUint16(s + 16, 0xffff); // endCode[1] — terminator
  dv.setUint16(s + 18, 0); // reservedPad
  dv.setUint16(s + 20, 0xf000); // startCode[0]
  dv.setUint16(s + 22, 0xffff); // startCode[1]
  dv.setUint16(s + 24, 0x1000); // idDelta[0]: (0xF000+g + 0x1000) & 0xFFFF = g
  dv.setUint16(s + 26, 1); // idDelta[1]: 0xFFFF → 0
  dv.setUint16(s + 28, 0); // idRangeOffset[0]
  dv.setUint16(s + 30, 0); // idRangeOffset[1]
  return b;
}

/** Synthetic (3,10) format-12 cmap for subsets beyond the format-4 code space. */
export function buildCmapFormat12(n: number): Uint8Array {
  const b = new Uint8Array(12 + 28);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, 0);
  dv.setUint16(2, 1);
  dv.setUint16(4, 3); // platformID — Windows
  dv.setUint16(6, 10); // encodingID — UCS-4
  dv.setUint32(8, 12);
  const s = 12;
  dv.setUint16(s + 0, 12); // format
  dv.setUint16(s + 2, 0); // reserved
  dv.setUint32(s + 4, 28); // length
  dv.setUint32(s + 8, 0); // language
  dv.setUint32(s + 12, 1); // nGroups
  dv.setUint32(s + 16, 0xf000); // startCharCode
  dv.setUint32(s + 20, 0xf000 + n - 1); // endCharCode
  dv.setUint32(s + 24, 0); // startGlyphID
  return b;
}

/** Minimal format-0 name table (Windows records, UTF-16BE) as the graft fallback. */
export function buildMinimalName(fontName: string): Uint8Array {
  const family = fontName || 'Embedded';
  const psName = family.replace(/[^A-Za-z0-9]/g, '') || 'Embedded';
  const strings: Array<[number, string]> = [
    [1, family],
    [2, 'Regular'],
    [4, family],
    [6, psName],
  ];
  const enc = (s: string): Uint8Array => {
    const out = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out[i * 2] = c >> 8;
      out[i * 2 + 1] = c & 0xff;
    }
    return out;
  };
  const payloads = strings.map(([, s]) => enc(s));
  const stringOffset = 6 + 12 * payloads.length;
  const total = stringOffset + payloads.reduce((a, p) => a + p.length, 0);
  const b = new Uint8Array(total);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, 0); // format
  dv.setUint16(2, payloads.length);
  dv.setUint16(4, stringOffset);
  let strOff = stringOffset;
  payloads.forEach((p, i) => {
    const rec = 6 + i * 12;
    dv.setUint16(rec + 0, 3); // platformID
    dv.setUint16(rec + 2, 1); // encodingID
    dv.setUint16(rec + 4, 0x0409); // languageID — en-US
    dv.setUint16(rec + 6, strings[i][0]); // nameID
    dv.setUint16(rec + 8, p.length);
    dv.setUint16(rec + 10, strOff);
    b.set(p, strOff);
    strOff += p.length;
  });
  return b;
}

/**
 * Rebuild an sfnt program from a table map: 4-byte-aligned payload, head
 * first, per-table checksums, and head.checkSumAdjustment recomputed over
 * the whole font with the adjustment field zeroed (OpenType §6.1.3).
 */
export function assembleTrueType(tables: Map<string, Uint8Array>, sfntVersion = 0x00010000): Uint8Array {
  const entries = [...tables.entries()].sort((a, b) =>
    a[0] === 'head' ? -1 : b[0] === 'head' ? 1 : 0,
  );
  const numTables = entries.length;
  let sr = 1;
  let es = 0;
  while (sr * 2 <= numTables) {
    sr *= 2;
    es++;
  }
  const searchRange = sr * 16;
  const entrySelector = es;
  const rangeShift = numTables * 16 - searchRange;
  const dirLen = 12 + numTables * 16;
  let bodyLen = 0;
  for (const [, d] of entries) bodyLen += (d.length + 3) & ~3;
  const out = new Uint8Array(dirLen + bodyLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, sfntVersion >>> 0);
  dv.setUint16(4, numTables);
  dv.setUint16(6, searchRange);
  dv.setUint16(8, entrySelector);
  dv.setUint16(10, rangeShift);
  let off = dirLen;
  let headOff = -1;
  entries.forEach(([tag, d], i) => {
    const rec = 12 + i * 16;
    for (let c = 0; c < 4; c++) out[rec + c] = c < tag.length ? tag.charCodeAt(c) : 0x20;
    dv.setUint32(rec + 4, tableChecksum(d));
    dv.setUint32(rec + 8, off);
    dv.setUint32(rec + 12, d.length);
    out.set(d, off);
    if (tag === 'head') headOff = off;
    off += (d.length + 3) & ~3;
  });
  if (headOff >= 0) {
    dv.setUint32(headOff + 8, 0); // zero checkSumAdjustment before whole-font sum
    let whole = 0;
    for (let i = 0; i < out.length; i += 4) whole = (whole + u32be(out, i)) >>> 0;
    dv.setUint32(headOff + 8, (0xb1b0afba - whole) >>> 0);
  }
  return out;
}

/** Inflate a zlib (RFC 1950) payload with the native DecompressionStream. */
async function inflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Compress to a zlib (RFC 1950) payload with the native CompressionStream. */
async function deflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Read the BaseFont name from the FontDescriptor that OWNS a FontFile2
 * stream. Note: PDFRawStream.dict is the stream's own dict (/Filter etc.) —
 * the /FontName lives on the referencing descriptor dict.
 */
function descriptorFontName(descriptor: PDFDict): string {
  const v = descriptor.get(PDFName.of('FontName'));
  if (!(v instanceof PDFName)) return '';
  const raw = v.asString().replace(/^\//, '');
  return raw.includes('+') ? (raw.split('+')[1] ?? '') : raw;
}

/**
 * Walk every FontFile2 stream in the document and rebuild programs whose
 * table set is incomplete (missing name/post/cmap/OS/2). Pre-existing
 * tables are preserved byte-for-byte (head.checkSumAdjustment excepted).
 * Foreign/corrupt programs that do not parse as plain TrueType are left
 * untouched. Returns the number of programs healed.
 */
export async function healEmbeddedTrueTypePrograms(
  doc: PDFDocument,
  resolveSourceTables?: (fontName: string) => Promise<Map<string, Uint8Array> | null>,
): Promise<number> {
  if (typeof DecompressionStream !== 'function') return 0; // very old browser — keep prior behavior
  let healed = 0;
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const stream = object.lookup(PDFName.of('FontFile2'));
    if (!(stream instanceof PDFRawStream)) continue;
    try {
      const isFlated = String(stream.dict.get(PDFName.of('Filter'))) === '/FlateDecode';
      const program = isFlated ? await inflateZlib(stream.contents) : stream.contents;
      const parsed = parseTrueTypeProgram(program);
      if (!parsed) continue; // not a healable plain-TrueType glyph program
      const missing = HEAL_TRIGGER_TABLES.filter((t) => !parsed.tables.has(t));
      if (!missing.length) continue; // already complete (idempotent re-entry)
      // object is the FontDescriptor owning this FontFile2 — /FontName lives there.
      const fontName = descriptorFontName(object);
      const src = fontName && resolveSourceTables ? await resolveSourceTables(fontName) : null;
      const tables = parsed.tables;
      if (!tables.has('post')) tables.set('post', buildPostV3());
      if (!tables.has('cmap')) {
        tables.set('cmap', parsed.numGlyphs <= 4095 ? buildCmapFormat4(parsed.numGlyphs) : buildCmapFormat12(parsed.numGlyphs));
      }
      if (!tables.has('name')) {
        tables.set('name', (src && src.get('name')) || buildMinimalName(fontName || 'Embedded'));
      }
      if (!tables.has('OS/2') && src && src.get('OS/2')) {
        tables.set('OS/2', (src.get('OS/2') as Uint8Array).slice());
      }
      const rebuilt = assembleTrueType(tables, parsed.sfntVersion);
      // swap in the healed program: pdf-lib recomputes /Length on serialize
      // (PDFStream.updateDict); /Length1 is stamped here per PDF 32000-1 §7.4.
      // contents is runtime-mutable but typed readonly — narrow deliberately.
      (stream as unknown as { contents: Uint8Array }).contents = await deflateZlib(rebuilt);
      stream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
      stream.dict.set(PDFName.of('Length1'), PDFNumber.of(rebuilt.length));
      healed++;
    } catch {
      // healing is best-effort hardening — a stream we cannot understand is
      // left byte-identical rather than guessed at.
    }
  }
  return healed;
}
