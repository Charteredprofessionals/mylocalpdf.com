// Raw RSA PKCS#1 v1.5 signing for the CMS signature — the CMS SignerInfo with
// signatureAlgorithm=rsaEncryption requires a block-type-1 padded RAW digest
// (no DigestInfo wrapper), which Web Crypto's RSASSA-PKCS1-v1_5 cannot emit.
// Implemented with BigInt + CRT (fast for 2048/4096-bit DSC keys). Task 74.

import type { RsaPrivateKey } from './pkcs12';

export function bytesToBigint(bytes: Uint8Array): bigint {
  let v = BigInt(0);
  const SHIFT8 = BigInt(8);
  for (const b of bytes) v = (v << SHIFT8) | BigInt(b);
  return v;
}

export function bigintToBytes(v: bigint, length?: number): Uint8Array {
  if (v < BigInt(0)) throw new Error('negative bigint');
  const out: number[] = [];
  let x = v;
  const SHIFT8 = BigInt(8);
  do {
    out.unshift(Number(x & BigInt(255)));
    x >>= SHIFT8;
  } while (x > BigInt(0));
  let arr = new Uint8Array(out);
  if (length !== undefined) {
    if (arr.length > length) throw new Error('bigint does not fit target length');
    const padded = new Uint8Array(length);
    padded.set(arr, length - arr.length);
    arr = padded;
  }
  return arr;
}

/** Modular exponentiation (square-and-multiply). */
export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod <= BigInt(0)) throw new Error('bad modulus');
  const ZERO = BigInt(0);
  const ONE = BigInt(1);
  const SHIFT1 = BigInt(1);
  let result = ONE;
  let b = base % mod;
  let e = exp;
  while (e > ZERO) {
    if (e & ONE) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= SHIFT1;
  }
  return result;
}

/**
 * RSA PKCS#1 v1.5 block-type-1 signature over arbitrary signed data:
 * EM = 0x00 0x01 FF..FF 0x00 || data, signature = EM^d mod n (CRT).
 * For CMS signatures the caller passes DigestInfo(SHA-256, attrsHash) as
 * `data` — RSASSA-PKCS1-v1_5 semantics per RFC 8017 (this is exactly what
 * OpenSSL / NSS / Adobe expect when verifying rsaEncryption/SHA-256 CMS).
 */
export function rsaSignPkcs1RawDigest(data: Uint8Array, key: RsaPrivateKey): Uint8Array {
  const k = bigintToBytes(key.n).length;
  if (data.length > k - 11) throw new Error('data too long for RSA key');
  const padLen = k - data.length - 3;
  const em = new Uint8Array(k);
  em[0] = 0x00;
  em[1] = 0x01;
  em.fill(0xff, 2, 2 + padLen);
  em[2 + padLen] = 0x00;
  em.set(data, 3 + padLen);
  const m = bytesToBigint(em);
  // CRT: faster than plain modPow for 2048+ bit keys
  const m1 = modPow(m % key.p, key.dp, key.p);
  const m2 = modPow(m % key.q, key.dq, key.q);
  const h = (((key.qinv * (m1 - m2)) % key.p) + key.p) % key.p;
  const s = (m2 + h * key.q) % key.n;
  return bigintToBytes(s, k);
}
