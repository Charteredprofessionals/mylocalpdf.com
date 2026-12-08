// Pure-JS legacy block ciphers needed to open PKCS#12 (.p12/.pfx) DSC files.
// Task 74 — Web Crypto has no DES/3DES/RC2/RC4, so 3DES (the classic DSC
// token export cipher), RC2 (classic certificate-bag cipher) and RC4 are
// implemented here per FIPS 46-3 / RFC 2268. Correctness is pinned by an
// openssl cross-check harness (scripts/test_sign_ciphers.mjs) using real
// reference vectors — do not edit tables without re-running it.

/* ------------------------------- DES / 3DES ------------------------------ */

// prettier-ignore
const IP = [
  58, 50, 42, 34, 26, 18, 10, 2,
  60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6,
  64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1,
  59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5,
  63, 55, 47, 39, 31, 23, 15, 7,
];
// prettier-ignore
const FP = [
  40, 8, 48, 16, 56, 24, 64, 32,
  39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30,
  37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28,
  35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26,
  33, 1, 41, 9, 49, 17, 57, 25,
];
// prettier-ignore
const E = [
  32, 1, 2, 3, 4, 5,
  4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13,
  12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21,
  20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29,
  28, 29, 30, 31, 32, 1,
];
// prettier-ignore
const S = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
   0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
   4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
   15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
   3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
   0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
   13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
   13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
   13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
   1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
   13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
   10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
   3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
   14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
   4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
   11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
   10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
   9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
   4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
   13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
   1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
   6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
   1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
   7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
   2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
];
// prettier-ignore
const P = [
  16, 7, 20, 21,
  29, 12, 28, 17,
  1, 15, 23, 26,
  5, 18, 31, 10,
  2, 8, 24, 14,
  32, 27, 3, 9,
  19, 13, 30, 6,
  22, 11, 4, 25,
];
// prettier-ignore
const PC1 = [
  57, 49, 41, 33, 25, 17, 9,
  1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27,
  19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15,
  7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29,
  21, 13, 5, 28, 20, 12, 4,
];
// prettier-ignore
const PC2 = [
  14, 17, 11, 24, 1, 5,
  3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8,
  16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55,
  30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53,
  46, 42, 50, 36, 29, 32,
];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

function getBit(data: Uint8Array, pos1: number): number {
  // pos1: 1-based bit position, MSB of byte 0 = bit 1
  return (data[(pos1 - 1) >>> 3] >>> (7 - ((pos1 - 1) & 7))) & 1;
}

function permute(input: Uint8Array, table: number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(table.length / 8));
  for (let i = 0; i < table.length; i++) {
    if (getBit(input, table[i])) out[i >>> 3] |= 0x80 >>> (i & 7);
  }
  return out;
}

/** Rotate the C and D halves (28 bits each) left by n bits, independently. */
function rotate56(cd: Uint8Array, n: number): void {
  const next = new Uint8Array(7); // zeroed — must not OR into the old bits
  const bit = (arr: Uint8Array, i: number) => getBit(arr, i + 1);
  const set = (arr: Uint8Array, i: number) => {
    arr[i >>> 3] |= 0x80 >>> (i & 7);
  };
  for (let i = 0; i < 28; i++) {
    if (bit(cd, (i + n) % 28)) set(next, i);          // C: bits 0..27
    if (bit(cd, 28 + ((i - 28 + n + 28) % 28))) set(next, 28 + i); // D: bits 28..55
  }
  cd.set(next);
}

/** Build the 16 round keys (each 48 bits packed into 6 bytes) from a 64-bit key. */
function desKeySchedule(key64: Uint8Array): Uint8Array[] {
  const cd = permute(key64, PC1); // 56 bits → 7 bytes
  const keys: Uint8Array[] = [];
  for (let r = 0; r < 16; r++) {
    rotate56(cd, SHIFTS[r]);
    keys.push(permute(cd, PC2)); // 48 bits → 6 bytes
  }
  return keys;
}

function desBlock(block: Uint8Array, keys: Uint8Array[], decrypt: boolean): Uint8Array {
  const afterIp = permute(block, IP);
  let left = afterIp.subarray(0, 4);
  let right = afterIp.subarray(4, 8);
  for (let r = 0; r < 16; r++) {
    const ki = decrypt ? keys[15 - r] : keys[r];
    // f(R, K): expand → xor → S-boxes → P
    const expanded = permute(right, E); // 48 bits
    for (let i = 0; i < 6; i++) expanded[i] ^= ki[i];
    const sOut = new Uint8Array(4);
    for (let b = 0; b < 8; b++) {
      // the six S-box input bits live at bit positions 6b+1..6b+6 of the
      // 48-bit expanded value (1-based, MSB-first)
      const bitBase = b * 6;
      const bits: number[] = [];
      for (let k = 0; k < 6; k++) {
        const pos = bitBase + k + 1;
        bits.push((expanded[(pos - 1) >>> 3] >>> (7 - ((pos - 1) & 7))) & 1);
      }
      const row = (bits[0] << 1) | bits[5];
      const col = (bits[1] << 3) | (bits[2] << 2) | (bits[3] << 1) | bits[4];
      const val = S[b][row * 16 + col];
      const outBase = b * 4; // S output is packed at 4 bits per box
      for (let k = 0; k < 4; k++) {
        if ((val >>> (3 - k)) & 1) sOut[(outBase + k) >>> 3] |= 0x80 >>> ((outBase + k) & 7);
      }
    }
    const fOut = permute(sOut, P);
    // R' = L, L' = R xor f (Feistel swap) — computed into fresh buffers because
    // left/right alias the previous round's L/R buffers
    const newL = new Uint8Array(4);
    const newR = new Uint8Array(4);
    for (let i = 0; i < 4; i++) {
      newL[i] = right[i];
      newR[i] = left[i] ^ fOut[i];
    }
    left = newL;
    right = newR;
  }
  // preoutput: R16 L16 (swap back) then FP
  const pre = new Uint8Array(8);
  pre.set(right, 0);
  pre.set(left, 4);
  return permute(pre, FP);
}

function xorInto(a: Uint8Array, b: Uint8Array): void {
  for (let i = 0; i < a.length; i++) a[i] ^= b[i];
}

export function desEde3Cbc(data: Uint8Array, key: Uint8Array, iv: Uint8Array, decrypt: boolean): Uint8Array {
  if (key.length !== 24) throw new Error(`3DES key must be 24 bytes, got ${key.length}`);
  const k1 = desKeySchedule(key.subarray(0, 8));
  const k2 = desKeySchedule(key.subarray(8, 16));
  const k3 = desKeySchedule(key.subarray(16, 24));
  if (data.length % 8 !== 0) throw new Error(`3DES data length ${data.length} is not a block multiple`);
  const out = new Uint8Array(data.length);
  let prev = new Uint8Array(iv.subarray(0, 8));
  for (let off = 0; off < data.length; off += 8) {
    const block = new Uint8Array(data.subarray(off, off + 8));
    if (decrypt) {
      const nextCt = new Uint8Array(block);
      const t = desBlock(block, k3, true);
      const t2 = desBlock(t, k2, false);
      const pt = desBlock(t2, k1, true);
      xorInto(pt, prev);
      out.set(pt, off);
      prev = nextCt;
    } else {
      xorInto(block, prev);
      const t = desBlock(block, k1, false);
      const t2 = desBlock(t, k2, true);
      const ct = desBlock(t2, k3, false);
      out.set(ct, off);
      prev = new Uint8Array(ct);
    }
  }
  return out;
}

/* ---------------------------------- RC2 ---------------------------------- */

// RFC 2268 §2 PITABLE (digits of pi), verbatim.
// prettier-ignore
const PIT = [
  0xd9, 0x78, 0xf9, 0xc4, 0x19, 0xdd, 0xb5, 0xed, 0x28, 0xe9, 0xfd, 0x79, 0x4a, 0xa0, 0xd8, 0x9d,
  0xc6, 0x7e, 0x37, 0x83, 0x2b, 0x76, 0x53, 0x8e, 0x62, 0x4c, 0x64, 0x88, 0x44, 0x8b, 0xfb, 0xa2,
  0x17, 0x9a, 0x59, 0xf5, 0x87, 0xb3, 0x4f, 0x13, 0x61, 0x45, 0x6d, 0x8d, 0x09, 0x81, 0x7d, 0x32,
  0xbd, 0x8f, 0x40, 0xeb, 0x86, 0xb7, 0x7b, 0x0b, 0xf0, 0x95, 0x21, 0x22, 0x5c, 0x6b, 0x4e, 0x82,
  0x54, 0xd6, 0x65, 0x93, 0xce, 0x60, 0xb2, 0x1c, 0x73, 0x56, 0xc0, 0x14, 0xa7, 0x8c, 0xf1, 0xdc,
  0x12, 0x75, 0xca, 0x1f, 0x3b, 0xbe, 0xe4, 0xd1, 0x42, 0x3d, 0xd4, 0x30, 0xa3, 0x3c, 0xb6, 0x26,
  0x6f, 0xbf, 0x0e, 0xda, 0x46, 0x69, 0x07, 0x57, 0x27, 0xf2, 0x1d, 0x9b, 0xbc, 0x94, 0x43, 0x03,
  0xf8, 0x11, 0xc7, 0xf6, 0x90, 0xef, 0x3e, 0xe7, 0x06, 0xc3, 0xd5, 0x2f, 0xc8, 0x66, 0x1e, 0xd7,
  0x08, 0xe8, 0xea, 0xde, 0x80, 0x52, 0xee, 0xf7, 0x84, 0xaa, 0x72, 0xac, 0x35, 0x4d, 0x6a, 0x2a,
  0x96, 0x1a, 0xd2, 0x71, 0x5a, 0x15, 0x49, 0x74, 0x4b, 0x9f, 0xd0, 0x5e, 0x04, 0x18, 0xa4, 0xec,
  0xc2, 0xe0, 0x41, 0x6e, 0x0f, 0x51, 0xcb, 0xcc, 0x24, 0x91, 0xaf, 0x50, 0xa1, 0xf4, 0x70, 0x39,
  0x99, 0x7c, 0x3a, 0x85, 0x23, 0xb8, 0xb4, 0x7a, 0xfc, 0x02, 0x36, 0x5b, 0x25, 0x55, 0x97, 0x31,
  0x2d, 0x5d, 0xfa, 0x98, 0xe3, 0x8a, 0x92, 0xae, 0x05, 0xdf, 0x29, 0x10, 0x67, 0x6c, 0xba, 0xc9,
  0xd3, 0x00, 0xe6, 0xcf, 0xe1, 0x9e, 0xa8, 0x2c, 0x63, 0x16, 0x01, 0x3f, 0x58, 0xe2, 0x89, 0xa9,
  0x0d, 0x38, 0x34, 0x1b, 0xab, 0x33, 0xff, 0xb0, 0xbb, 0x48, 0x0c, 0x5f, 0xb9, 0xb1, 0xcd, 0x2e,
  0xc5, 0xf3, 0xdb, 0x47, 0xe5, 0xa5, 0x9c, 0x77, 0x0a, 0xa6, 0x20, 0x68, 0xfe, 0x7f, 0xc1, 0xad,
];

function rc2ExpandKey(keyBytes: Uint8Array, effectiveBits: number): Uint8Array {
  const L = new Uint8Array(128);
  const T = keyBytes.length;
  L.set(keyBytes.subarray(0, Math.min(T, 128)));
  const T8 = (effectiveBits + 7) >>> 3;
  const TM = 255 % (1 << (8 + effectiveBits - 8 * T8));
  for (let i = T; i < 128; i++) L[i] = PIT[(L[i - 1] + L[i - T]) & 0xff];
  L[128 - T8] = PIT[L[128 - T8] & TM];
  for (let i = 127 - T8; i >= 0; i--) L[i] = PIT[L[i + 1] ^ L[i + T8]];
  return L;
}

function rc2EncryptBlock(K: Uint8Array, block: Uint8Array): Uint8Array {
  const R = new Uint8Array(block);
  const w = (i: number) => (R[2 * i] | (R[2 * i + 1] << 8)) >>> 0;
  const setW = (i: number, v: number) => {
    R[2 * i] = v & 0xff;
    R[2 * i + 1] = (v >>> 8) & 0xff;
  };
  const kw = new Uint16Array(64); // K words are 16-bit (RFC 2268: K[i]=L[2i]+256*L[2i+1])
  for (let i = 0; i < 64; i++) kw[i] = (K[2 * i] | (K[2 * i + 1] << 8)) >>> 0;
  let j = 0;
  const rotl16 = (x: number, k: number) => ((x << k) | (x >>> (16 - k))) & 0xffff;
  const mix = (i: number) => {
    const s = [1, 2, 3, 5];
    const im1 = (i + 3) % 4;
    const im2 = (i + 2) % 4;
    const im3 = (i + 1) % 4;
    let v = (w(i) + kw[j] + (w(im1) & w(im2)) + ((~w(im1)) & w(im3))) & 0xffff;
    v = rotl16(v, s[i]);
    setW(i, v);
    j = (j + 1) & 63;
  };
  const mash = (i: number) => {
    const im1 = (i + 3) % 4;
    setW(i, (w(i) + kw[w(im1) & 63]) & 0xffff);
  };
  const rounds = (count: number) => {
    for (let n = 0; n < count; n++) {
      mix(0); mix(1); mix(2); mix(3);
    }
  };
  rounds(5);
  mash(0); mash(1); mash(2); mash(3);
  rounds(6);
  mash(0); mash(1); mash(2); mash(3);
  rounds(5);
  return R;
}

function rc2DecryptBlock(K: Uint8Array, block: Uint8Array): Uint8Array {
  const R = new Uint8Array(block);
  const w = (i: number) => (R[2 * i] | (R[2 * i + 1] << 8)) >>> 0;
  const setW = (i: number, v: number) => {
    R[2 * i] = v & 0xff;
    R[2 * i + 1] = (v >>> 8) & 0xff;
  };
  const kw = new Uint16Array(64); // K words are 16-bit (RFC 2268: K[i]=L[2i]+256*L[2i+1])
  for (let i = 0; i < 64; i++) kw[i] = (K[2 * i] | (K[2 * i + 1] << 8)) >>> 0;
  const rotr16 = (x: number, k: number) => ((x >>> k) | (x << (16 - k))) & 0xffff;
  const rmix = (i: number) => {
    const s = [1, 2, 3, 5];
    const im1 = (i + 3) % 4;
    const im2 = (i + 2) % 4;
    const im3 = (i + 1) % 4;
    let v = rotr16(w(i), s[i]);
    v = (v - kw[j] - (w(im1) & w(im2)) - ((~w(im1)) & w(im3))) & 0xffff;
    setW(i, v);
    j = (j - 1) & 63;
  };
  const rmash = (i: number) => {
    const im1 = (i + 3) % 4;
    setW(i, (w(i) - kw[w(im1) & 63]) & 0xffff);
  };
  let j = 63;
  for (let pass = 0; pass < 5; pass++) { rmix(3); rmix(2); rmix(1); rmix(0); }
  rmash(3); rmash(2); rmash(1); rmash(0);
  for (let pass = 0; pass < 6; pass++) { rmix(3); rmix(2); rmix(1); rmix(0); }
  rmash(3); rmash(2); rmash(1); rmash(0);
  for (let pass = 0; pass < 5; pass++) { rmix(3); rmix(2); rmix(1); rmix(0); }
  return R;
}

export function rc2Cbc(data: Uint8Array, key: Uint8Array, iv: Uint8Array, effectiveBits: number, decrypt: boolean): Uint8Array {
  const K = rc2ExpandKey(key, effectiveBits);
  if (data.length % 8 !== 0) throw new Error(`RC2 data length ${data.length} is not a block multiple`);
  const out = new Uint8Array(data.length);
  let prev = new Uint8Array(iv.subarray(0, 8));
  for (let off = 0; off < data.length; off += 8) {
    const block = new Uint8Array(data.subarray(off, off + 8));
    if (decrypt) {
      const nextCt = new Uint8Array(block);
      const pt = rc2DecryptBlock(K, block);
      xorInto(pt, prev);
      out.set(pt, off);
      prev = nextCt;
    } else {
      xorInto(block, prev);
      const ct = rc2EncryptBlock(K, block);
      out.set(ct, off);
      prev = new Uint8Array(ct);
    }
  }
  return out;
}

/* ---------------------------------- RC4 ---------------------------------- */

export function rc4(data: Uint8Array, key: Uint8Array, decrypt = false): Uint8Array {
  void decrypt; // symmetric
  const sBox = new Uint8Array(256);
  for (let i = 0; i < 256; i++) sBox[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + sBox[i] + key[i % key.length]) & 0xff;
    const t = sBox[i];
    sBox[i] = sBox[j];
    sBox[j] = t;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let n = 0; n < data.length; n++) {
    i = (i + 1) & 0xff;
    j = (j + sBox[i]) & 0xff;
    const t = sBox[i];
    sBox[i] = sBox[j];
    sBox[j] = t;
    out[n] = data[n] ^ sBox[(sBox[i] + sBox[j]) & 0xff];
  }
  return out;
}

/* ------------------------------- AES-CBC --------------------------------- */

/** AES-CBC decrypt through Web Crypto (async). PKCS#7 padding is NOT removed. */
export async function aesCbcDecryptRaw(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-CBC', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, cryptoKey, data as BufferSource);
  return new Uint8Array(plain);
}

/** PKCS#7 (RFC 5652 §6.3) padding check + strip. */
export function stripPkcs7(data: Uint8Array, blockSize: number): Uint8Array {
  if (!data.length || data.length % blockSize !== 0) throw new Error('bad padded length');
  const pad = data[data.length - 1];
  if (pad < 1 || pad > blockSize) throw new Error('bad PKCS#7 padding');
  for (let i = data.length - pad; i < data.length; i++) {
    if (data[i] !== pad) throw new Error('bad PKCS#7 padding');
  }
  return data.subarray(0, data.length - pad);
}
