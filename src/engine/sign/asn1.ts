// Minimal ASN.1 DER/BER codec for the DSC (digital signature) engine.
// Task 74 — read PKCS#12 (.p12/.pfx) containers and write CMS SignedData
// without any third-party dependency (ADR-0001). Only definite-length
// encodings are supported — every mainstream PKCS#12 exporter (openssl,
// Java keytool, Windows) emits definite lengths; an indefinite-length
// element raises a descriptive error instead of corrupting the parse.

export class Asn1Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Asn1Error';
  }
}

/** One parsed ASN.1 element: raw tag byte + content span. */
export interface Asn1Node {
  /** full tag byte (class | constructed | number) */
  tag: number;
  /** offset of the tag byte (full TLV start) */
  start: number;
  /** offset of the first content byte */
  contentStart: number;
  /** offset one past the last content byte */
  contentEnd: number;
}

export const TAG_SEQUENCE = 0x30;
export const TAG_SET = 0x31;
export const TAG_INTEGER = 0x02;
export const TAG_BIT_STRING = 0x03;
export const TAG_OCTET_STRING = 0x04;
export const TAG_NULL = 0x05;
export const TAG_OID = 0x06;
export const TAG_UTF8_STRING = 0x0c;
export const TAG_PRINTABLE_STRING = 0x13;
export const TAG_T61_STRING = 0x14;
export const TAG_IA5_STRING = 0x16;
export const TAG_UTC_TIME = 0x17;
export const TAG_GENERALIZED_TIME = 0x18;
export const TAG_BMP_STRING = 0x1e;

const TAG_CONTEXT = 0x80;

/** Read one TLV element at `pos`. Throws Asn1Error on malformed data. */
export function readTlv(buf: Uint8Array, pos: number, end = buf.length): Asn1Node {
  if (pos + 2 > end) throw new Asn1Error(`ASN.1 truncated at offset ${pos}`);
  const tag = buf[pos];
  let lenPos = pos + 1;
  let len = buf[lenPos];
  lenPos += 1;
  if (len & 0x80) {
    if (len === 0x80) {
      throw new Asn1Error('ASN.1 indefinite length is not supported (definite-length encodings only)');
    }
    const n = len & 0x7f;
    if (n > 6 || lenPos + n > end) throw new Asn1Error(`ASN.1 bad long-form length at offset ${pos}`);
    len = 0;
    for (let i = 0; i < n; i++) {
      len = len * 256 + buf[lenPos + i];
    }
    if (len > 0x20000000) throw new Asn1Error('ASN.1 element implausibly large');
    lenPos += n;
  }
  const contentStart = lenPos;
  const contentEnd = contentStart + len;
  if (contentEnd > end) throw new Asn1Error(`ASN.1 element at offset ${pos} overruns its parent`);
  return { tag, start: pos, contentStart, contentEnd };
}

/** Parse the children of a constructed element. */
export function readChildren(buf: Uint8Array, node: Asn1Node): Asn1Node[] {
  const out: Asn1Node[] = [];
  let pos = node.contentStart;
  while (pos < node.contentEnd) {
    const child = readTlv(buf, pos, node.contentEnd);
    out.push(child);
    pos = child.contentEnd;
  }
  return out;
}

/** Skip an [n] EXPLICIT wrapper (context-constructed tag). */
export function unwrapContext(buf: Uint8Array, node: Asn1Node, n: number): Asn1Node {
  const ctxMask = TAG_CONTEXT | n;
  if (node.tag !== ctxMask && node.tag !== (ctxMask | 0x20)) {
    throw new Asn1Error(`ASN.1 expected context tag [${n}], got 0x${node.tag.toString(16)}`);
  }
  return readTlv(buf, node.contentStart, node.contentEnd);
}

export function nodeBytes(buf: Uint8Array, node: Asn1Node): Uint8Array {
  return buf.subarray(node.contentStart, node.contentEnd);
}

/** The complete TLV encoding of a node (tag + length + content). */
export function nodeFullDer(buf: Uint8Array, node: Asn1Node): Uint8Array {
  return buf.subarray(node.start, node.contentEnd);
}

/** Decode an OID content to dotted string. */
export function decodeOid(content: Uint8Array): string {
  if (!content.length) throw new Asn1Error('empty OID');
  const parts: number[] = [];
  let val = 0;
  for (let i = 0; i < content.length; i++) {
    const b = content[i];
    val = val * 128 + (b & 0x7f);
    if (!(b & 0x80)) {
      if (!parts.length) {
        parts.push(Math.floor(val / 40));
        parts.push(val % 40);
      } else {
        parts.push(val);
      }
      val = 0;
    }
  }
  if (val !== 0) throw new Asn1Error('OID ends mid-subidentifier');
  return parts.join('.');
}

/** DER-encode an OID dotted string. */
export function encodeOid(oid: string): Uint8Array {
  const parts = oid.split('.').map((p) => parseInt(p, 10));
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    throw new Asn1Error(`bad OID ${oid}`);
  }
  const body: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    const v = parts[i];
    if (v < 128) {
      body.push(v);
    } else {
      // big-endian base-128 with continuation bits
      const stack: number[] = [];
      let x = v;
      stack.push(x & 0x7f);
      x >>>= 7;
      while (x > 0) {
        stack.push((x & 0x7f) | 0x80);
        x >>>= 7;
      }
      for (let j = stack.length - 1; j >= 0; j--) body.push(stack[j]);
    }
  }
  return derEncode(TAG_OID, new Uint8Array(body));
}

/** Unsigned big-endian integer content for a non-negative number. */
export function integerContent(value: number | bigint): Uint8Array {
  let v = BigInt(value);
  const ZERO = BigInt(0);
  if (v < ZERO) throw new Asn1Error('negative integers not supported');
  const bytes: number[] = [];
  do {
    bytes.unshift(Number(v & BigInt(255)));
    v >>= BigInt(8);
  } while (v > ZERO);
  let out = new Uint8Array(bytes);
  // DER: a leading zero is required when the high bit is set (keeps the value positive)
  if (out.length && out[0] & 0x80) {
    const padded = new Uint8Array(out.length + 1);
    padded.set(out, 1);
    out = padded;
  }
  return out;
}

/** Encode the unsigned-integer content bytes of an Asn1Node back to a BigInt. */
export function integerToBigint(content: Uint8Array): bigint {
  let v = BigInt(0);
  for (const b of content) v = (v << BigInt(8)) | BigInt(b);
  return v;
}

/** Decode a UTCTime/GeneralizedTime content to a JS Date (UTC). */
export function decodeTime(tag: number, content: Uint8Array): Date {
  const s = new TextDecoder().decode(content);
  // UTCTime: YYMMDDHHMMSSZ (YY: 00-49 → 20xx, 50-99 → 19xx); GeneralizedTime: YYYYMMDDHHMMSSZ
  if (tag === TAG_UTC_TIME) {
    const m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z?$/);
    if (!m) throw new Asn1Error(`bad UTCTime ${s}`);
    const yy = parseInt(m[1], 10);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return new Date(Date.UTC(year, parseInt(m[2], 10) - 1, parseInt(m[3], 10), parseInt(m[4], 10), parseInt(m[5], 10), m[6] ? parseInt(m[6], 10) : 0));
  }
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z?$/);
  if (!m) throw new Asn1Error(`bad GeneralizedTime ${s}`);
  return new Date(Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), parseInt(m[4], 10), parseInt(m[5], 10), m[6] ? parseInt(m[6], 10) : 0));
}

/** Encode a UTC-style date string for a CMS signingTime UTCTime. */
export function encodeUtcTimeContent(date: Date): Uint8Array {
  const p = (x: number) => String(x).padStart(2, '0');
  const yy = date.getUTCFullYear() % 100;
  const s = `${p(yy)}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
  return new TextEncoder().encode(s);
}

/** DER-encode one element. */
export function derEncode(tag: number, content: Uint8Array): Uint8Array {
  const len = content.length;
  let header: number[];
  if (len < 0x80) {
    header = [tag, len];
  } else {
    const lenBytes: number[] = [];
    let v = len;
    while (v > 0) {
      lenBytes.unshift(v & 0xff);
      v >>>= 8;
    }
    header = [tag, 0x80 | lenBytes.length, ...lenBytes];
  }
  const out = new Uint8Array(header.length + len);
  out.set(header, 0);
  out.set(content, header.length);
  return out;
}

/** Concatenate byte arrays. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** DER SET OF: children must be sorted by their encoded bytes. */
export function encodeSetOf(elements: Uint8Array[]): Uint8Array {
  const sorted = [...elements].sort((a, b) => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
  });
  return derEncode(TAG_SET, concatBytes(...sorted));
}
