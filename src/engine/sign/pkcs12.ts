// PKCS#12 (.p12/.pfx) container reader — opens DSC (Digital Signature
// Certificate) files exported from Indian CA token software (eMudhra, Sify,
// NIC, Trust Key) or openssl/Java keytool. Task 74.
//
// Supported: RFC 7292 PFX with SafeBags (keyBag / pkcs8ShroudedKeyBag /
// certBag), PKCS#12 PBE (SHA-1 + 3DES / RC2-128 / RC2-40 / RC4-128 / RC4-40)
// and PBES2 (PBKDF2 + AES-128/192/256-CBC or 3DES-CBC), password integrity
// MAC (SHA-1/224/256/384/512), RSA private keys (PKCS#8 / PKCS#1).
// All crypto primitives are local (ADR-0001: no new dependencies).

import {
  type Asn1Node,
  TAG_SEQUENCE,
  TAG_INTEGER,
  TAG_OCTET_STRING,
  readTlv,
  readChildren,
  unwrapContext,
  decodeOid,
  integerToBigint,
  nodeBytes,
  concatBytes,
  Asn1Error,
} from './asn1';
import { desEde3Cbc, rc2Cbc, rc4, aesCbcDecryptRaw, stripPkcs7 } from './ciphers';
import { parseCertificate, type CertInfo } from './cert';

export class Pkcs12Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Pkcs12Error';
  }
}

export interface RsaPrivateKey {
  n: bigint;
  e: bigint;
  d: bigint;
  p: bigint;
  q: bigint;
  dp: bigint;
  dq: bigint;
  qinv: bigint;
}

export interface P12Identity {
  cert: CertInfo;
  chain: CertInfo[];
  key: RsaPrivateKey;
  friendlyName: string;
}

const OID_PKCS7_DATA = '1.2.840.113549.1.7.1';
const OID_ENCRYPTED_DATA = '1.2.840.113549.1.7.6';
const OID_KEY_BAG = '1.2.840.113549.1.12.10.1.1';
const OID_PKCS8_SHROUDED_KEY_BAG = '1.2.840.113549.1.12.10.1.2';
const OID_CERT_BAG = '1.2.840.113549.1.12.10.1.3';
const OID_FRIENDLY_NAME = '1.2.840.113549.1.9.20';
const OID_LOCAL_KEY_ID = '1.2.840.113549.1.9.21';
const OID_X509_CERT_TYPE = '1.2.840.113549.1.9.22.1';
const OID_PBE_RC4_128_SHA1 = '1.2.840.113549.1.12.1.1';
const OID_PBE_RC4_40_SHA1 = '1.2.840.113549.1.12.1.2';
const OID_PBE_3DES_SHA1 = '1.2.840.113549.1.12.1.3';
const OID_PBE_2DES_SHA1 = '1.2.840.113549.1.12.1.4';
const OID_PBE_RC2_128_SHA1 = '1.2.840.113549.1.12.1.5';
const OID_PBE_RC2_40_SHA1 = '1.2.840.113549.1.12.1.6';
const OID_PBES2 = '1.2.840.113549.1.5.13';
const OID_PBKDF2 = '1.2.840.113549.1.5.12';
const OID_HMAC_WITH_SHA1 = '1.2.840.113549.2.7';
const OID_HMAC_WITH_SHA224 = '1.2.840.113549.2.8';
const OID_HMAC_WITH_SHA256 = '1.2.840.113549.2.9';
const OID_HMAC_WITH_SHA384 = '1.2.840.113549.2.10';
const OID_HMAC_WITH_SHA512 = '1.2.840.113549.2.11';
const OID_DES_EDE3_CBC = '1.2.840.113549.3.7';
const OID_RC2_CBC = '1.2.840.113549.3.2';
const OID_AES128_CBC = '2.16.840.1.101.3.4.1.2';
const OID_AES192_CBC = '2.16.840.1.101.3.4.1.22';
const OID_AES256_CBC = '2.16.840.1.101.3.4.1.42';
const OID_SHA1 = '1.3.14.3.2.26';
const OID_SHA224 = '2.16.840.1.101.3.4.2.4';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_SHA384 = '2.16.840.1.101.3.4.2.2';
const OID_SHA512 = '2.16.840.1.101.3.4.2.3';
const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';

type HashName = 'SHA-1' | 'SHA-224' | 'SHA-256' | 'SHA-384' | 'SHA-512';

const HASH_UV: Record<HashName, { u: number; v: number }> = {
  'SHA-1': { u: 20, v: 64 },
  'SHA-224': { u: 28, v: 64 },
  'SHA-256': { u: 32, v: 64 },
  'SHA-384': { u: 48, v: 128 },
  'SHA-512': { u: 64, v: 128 },
};

function hashOidToName(oid: string): HashName {
  switch (oid) {
    case OID_SHA1:
    case OID_HMAC_WITH_SHA1:
      return 'SHA-1';
    case OID_SHA224:
    case OID_HMAC_WITH_SHA224:
      return 'SHA-224';
    case OID_SHA256:
    case OID_HMAC_WITH_SHA256:
      return 'SHA-256';
    case OID_SHA384:
    case OID_HMAC_WITH_SHA384:
      return 'SHA-384';
    case OID_SHA512:
    case OID_HMAC_WITH_SHA512:
      return 'SHA-512';
    default:
      throw new Pkcs12Error(`unsupported hash OID ${oid}`);
  }
}

/** PKCS#12 password encoding: BMPString (UTF-16BE) with 2 zero-byte terminator (RFC 7292 B.1). */
export function pkcs12PasswordBytes(password: string): Uint8Array {
  const out = new Uint8Array(password.length * 2 + 2);
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    out[i * 2] = code >>> 8;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

/** RFC 7292 Appendix B.2 key/IV derivation. ID: 1=key material, 2=IV, 3=MAC key. */
export async function pkcs12Kdf(
  id: 1 | 2 | 3,
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  nBytes: number,
  hashName: HashName,
): Promise<Uint8Array> {
  const { u, v } = HASH_UV[hashName];
  const tile = (buf: Uint8Array, len: number) => {
    if (!buf.length) return new Uint8Array(0);
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = buf[i % buf.length];
    return out;
  };
  const D = new Uint8Array(v).fill(id);
  const S = tile(salt, v * Math.ceil(salt.length / v));
  const P = tile(password, v * Math.ceil(password.length / v));
  const I = concatBytes(S, P);
  const c = Math.ceil(nBytes / u);
  const A: Uint8Array[] = [];
  for (let round = 0; round < c; round++) {
    // A_i = H^r(D || I) — hash r times, first over D||I then over each result
    let x = concatBytes(D, I);
    for (let iter = 0; iter < iterations; iter++) {
      x = new Uint8Array(await crypto.subtle.digest(hashName, x as BufferSource));
    }
    A.push(x);
    // modify I: I_j = (I_j + B + 1) mod 2^v for each v-byte block, B = A_i tiled to v
    const B = tile(x, v);
    for (let j = 0; j + v <= I.length; j += v) {
      let carry = 1; // the "+1"
      for (let t = v - 1; t >= 0; t--) {
        const sum = I[j + t] + B[t] + carry;
        I[j + t] = sum & 0xff;
        carry = sum >> 8;
      }
    }
  }
  return concatBytes(...A).subarray(0, nBytes);
}

/** AlgorithmIdentifier → { oid, paramsNode }. */
function parseAlgId(buf: Uint8Array, node: Asn1Node): { oid: string; params?: Asn1Node } {
  const parts = readChildren(buf, node);
  if (!parts.length) throw new Asn1Error('empty AlgorithmIdentifier');
  const oid = decodeOid(nodeBytes(buf, parts[0]));
  return { oid, params: parts.length > 1 ? parts[1] : undefined };
}

/** Decrypt one PKCS#12 PBE-protected blob (3DES/RC2/RC4 family, SHA-1 KDF). */
async function decryptPkcs12Pbe(
  buf: Uint8Array,
  oid: string,
  paramsNode: Asn1Node,
  data: Uint8Array,
  password: string,
): Promise<Uint8Array> {
  const params = readChildren(buf, paramsNode);
  if (params.length < 2) throw new Pkcs12Error('PBE params missing salt/iterations');
  const salt = nodeBytes(buf, params[0]);
  const iterations = Number(integerToBigint(nodeBytes(buf, params[1])));
  const pass = pkcs12PasswordBytes(password);
  // key lengths fixed by the PBE OID (RFC 7292 §4.1.1 / B.2)
  const keyLen =
    oid === OID_PBE_RC4_40_SHA1 || oid === OID_PBE_RC2_40_SHA1 ? 5
    : oid === OID_PBE_RC4_128_SHA1 || oid === OID_PBE_RC2_128_SHA1 || oid === OID_PBE_2DES_SHA1 ? 16
    : 24; // 3DES
  const key = await pkcs12Kdf(1, pass, salt, iterations, keyLen, 'SHA-1');
  switch (oid) {
    case OID_PBE_RC4_128_SHA1:
    case OID_PBE_RC4_40_SHA1:
      return rc4(data, key);
    case OID_PBE_3DES_SHA1:
    case OID_PBE_2DES_SHA1: {
      const iv = await pkcs12Kdf(2, pass, salt, iterations, 8, 'SHA-1');
      const k24 = key.length === 16 ? concatBytes(key, key.subarray(0, 8)) : key;
      return stripPkcs7(desEde3Cbc(data, k24, iv, true), 8);
    }
    case OID_PBE_RC2_128_SHA1:
    case OID_PBE_RC2_40_SHA1: {
      const iv = await pkcs12Kdf(2, pass, salt, iterations, 8, 'SHA-1');
      const effective = oid === OID_PBE_RC2_40_SHA1 ? 40 : 128;
      return stripPkcs7(rc2Cbc(data, key, iv, effective, true), 8);
    }
    default:
      throw new Pkcs12Error(`unsupported PKCS#12 PBE OID ${oid}`);
  }
}

/** Decrypt PBES2 (PBKDF2 + AES-CBC / 3DES-CBC). */
async function decryptPbes2(
  buf: Uint8Array,
  paramsNode: Asn1Node,
  data: Uint8Array,
  password: string,
): Promise<Uint8Array> {
  const parts = readChildren(buf, paramsNode);
  if (parts.length < 2) throw new Pkcs12Error('PBES2 params missing');
  const kdf = parseAlgId(buf, parts[0]);
  if (kdf.oid !== OID_PBKDF2) throw new Pkcs12Error(`PBES2 KDF ${kdf.oid} not supported`);
  const kdfParams = kdf.params ? readChildren(buf, kdf.params) : [];
  if (kdfParams.length < 2) throw new Pkcs12Error('PBKDF2 params missing');
  const salt = nodeBytes(buf, kdfParams[0]);
  const iterations = Number(integerToBigint(nodeBytes(buf, kdfParams[1])));
  let keyLen = 0;
  let hashName: HashName = 'SHA-1';
  for (let i = 2; i < kdfParams.length; i++) {
    const p = kdfParams[i];
    if (p.tag === TAG_INTEGER) {
      keyLen = Number(integerToBigint(nodeBytes(buf, p)));
    } else if (p.tag === TAG_SEQUENCE) {
      hashName = hashOidToName(decodeOid(nodeBytes(buf, readChildren(buf, p)[0])));
    }
  }
  const scheme = parseAlgId(buf, parts[1]);
  // OpenSSL 3 omits the PBKDF2 keyLength field — derive it from the scheme OID
  if (!keyLen) {
    switch (scheme.oid) {
      case OID_AES128_CBC:
        keyLen = 16;
        break;
      case OID_AES192_CBC:
        keyLen = 24;
        break;
      case OID_AES256_CBC:
        keyLen = 32;
        break;
      case OID_DES_EDE3_CBC:
        keyLen = 24;
        break;
      case OID_RC2_CBC:
        keyLen = 16;
        break;
      default:
        throw new Pkcs12Error(`cannot infer key length for scheme ${scheme.oid}`);
    }
  }
  // derive the key
  const passBytes = new TextEncoder().encode(password); // PBKDF2 uses UTF-8 password
  const paramsForWebCrypto: Pbkdf2Params = {
    name: 'PBKDF2',
    hash: hashName,
    salt: salt as BufferSource,
    iterations,
  };
  const cryptoKey = await crypto.subtle.importKey('raw', passBytes as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(paramsForWebCrypto, cryptoKey, keyLen * 8);
  const key = new Uint8Array(bits);
  switch (scheme.oid) {
    case OID_AES128_CBC:
    case OID_AES192_CBC:
    case OID_AES256_CBC: {
      const iv = scheme.params ? nodeBytes(buf, scheme.params) : new Uint8Array(16);
      // Web Crypto strips PKCS#7 padding itself
      return aesCbcDecryptRaw(data, key, iv);
    }
    case OID_DES_EDE3_CBC: {
      const iv = scheme.params ? nodeBytes(buf, scheme.params) : new Uint8Array(8);
      return stripPkcs7(desEde3Cbc(data, key, iv, true), 8);
    }
    default:
      throw new Pkcs12Error(`unsupported PBES2 encryption scheme ${scheme.oid}`);
  }
}

/** Decrypt EncryptedPrivateKeyInfo / encrypted ContentInfo payload. */
async function decryptEncrypted(
  buf: Uint8Array,
  algIdNode: Asn1Node,
  encrypted: Uint8Array,
  password: string,
): Promise<Uint8Array> {
  const alg = parseAlgId(buf, algIdNode);
  if (!alg.params) throw new Pkcs12Error('missing encryption parameters');
  if (alg.oid === OID_PBES2) return decryptPbes2(buf, alg.params, encrypted, password);
  return decryptPkcs12Pbe(buf, alg.oid, alg.params, encrypted, password);
}

/** Parse PKCS#8 PrivateKeyInfo → RSA key (PKCS#1 inside). */
export function parsePkcs8RsaKey(buf: Uint8Array, node: Asn1Node): RsaPrivateKey {
  const parts = readChildren(buf, node);
  if (parts.length < 3) throw new Pkcs12Error('bad PrivateKeyInfo');
  const alg = parseAlgId(buf, parts[1]);
  if (alg.oid !== OID_RSA_ENCRYPTION) {
    throw new Pkcs12Error('certificate key is not RSA — DSC signing supports RSA certificates');
  }
  const pkcs1 = readTlv(buf, parts[2].contentStart, parts[2].contentEnd);
  const ints = readChildren(buf, pkcs1);
  if (ints.length < 9) throw new Pkcs12Error('bad RSAPrivateKey');
  const big = (n: Asn1Node) => integerToBigint(nodeBytes(buf, n));
  return {
    n: big(ints[1]),
    e: big(ints[2]),
    d: big(ints[3]),
    p: big(ints[4]),
    q: big(ints[5]),
    dp: big(ints[6]),
    dq: big(ints[7]),
    qinv: big(ints[8]),
  };
}

/** Bag attribute helper: find attribute values by OID. */
function findAttribute(buf: Uint8Array, attrs: Asn1Node[], oid: string): Asn1Node[] {
  // attrs = the bag's attribute SEQUENCEs (AttributeTypeAndValue each):
  // SEQUENCE { type OID, values SET OF ANY }
  for (const atv of attrs) {
    const parts = readChildren(buf, atv);
    if (parts.length >= 2 && decodeOid(nodeBytes(buf, parts[0])) === oid) {
      return readChildren(buf, parts[1]);
    }
  }
  return [];
}

function decodeBmpStringNode(buf: Uint8Array, node: Asn1Node): string {
  const value = nodeBytes(buf, node);
  let s = '';
  for (let i = 0; i + 1 < value.length; i += 2) s += String.fromCharCode((value[i] << 8) | value[i + 1]);
  return s;
}

/** Verify the password-integrity MAC (MacData) if present. */
async function verifyMac(
  buf: Uint8Array,
  macData: Asn1Node | null,
  authSafeData: Uint8Array,
  password: string,
): Promise<void> {
  if (!macData) return;
  const parts = readChildren(buf, macData);
  if (parts.length < 2) return;
  const mac = readChildren(buf, parts[0]);
  if (mac.length < 2) return;
  const alg = parseAlgId(buf, mac[0]);
  const expected = nodeBytes(buf, mac[1]);
  const macSalt = nodeBytes(buf, parts[1]);
  const iterations = parts.length > 2 && parts[2].tag === TAG_INTEGER ? Number(integerToBigint(nodeBytes(buf, parts[2]))) : 1;
  const hashName = hashOidToName(alg.oid);
  const { u } = HASH_UV[hashName];
  const pass = pkcs12PasswordBytes(password);
  const macKey = await pkcs12Kdf(3, pass, macSalt, iterations, u, hashName);
  const keyObj = await crypto.subtle.importKey('raw', macKey as BufferSource, { name: 'HMAC', hash: hashName }, false, ['sign']);
  const actual = new Uint8Array(await crypto.subtle.sign('HMAC', keyObj, authSafeData as BufferSource));
  let same = actual.length === expected.length;
  for (let i = 0; same && i < actual.length; i++) same = actual[i] === expected[i];
  if (!same) throw new Pkcs12Error('wrong password (PKCS#12 MAC check failed)');
}

/**
 * Parse a PKCS#12 container and extract the signing identity.
 * Throws Pkcs12Error with a user-facing message on failure.
 */
export async function parsePkcs12(bytes: Uint8Array, password: string): Promise<P12Identity> {
  let buf: Uint8Array;
  let root: Asn1Node;
  try {
    buf = bytes;
    root = readTlv(buf, 0);
  } catch (e) {
    throw new Pkcs12Error('not a valid .p12/.pfx file (ASN.1 parse failed)');
  }
  if (root.tag !== TAG_SEQUENCE) throw new Pkcs12Error('not a PKCS#12 container');
  const pfx = readChildren(buf, root);
  if (pfx.length < 2) throw new Pkcs12Error('PKCS#12 container too short');
  // pfx[0] = version, pfx[1] = authSafe ContentInfo, pfx[2] = optional macData
  const authSafeInfo = readChildren(buf, pfx[1]);
  if (authSafeInfo.length < 2) throw new Pkcs12Error('bad authSafe');
  const authSafeType = decodeOid(nodeBytes(buf, authSafeInfo[0]));
  if (authSafeType !== OID_PKCS7_DATA) throw new Pkcs12Error('unexpected authSafe content type');
  const contentWrapper = unwrapContext(buf, authSafeInfo[1], 0); // → OCTET STRING node
  const authSafeData = nodeBytes(buf, contentWrapper); // raw DER of AuthenticatedSafe
  const macData = pfx.length > 2 ? pfx[2] : null;

  const certs: CertInfo[] = [];
  const certKeyIds: (Uint8Array | null)[] = [];
  const names: string[] = [];
  let key: RsaPrivateKey | null = null;
  let keyId: Uint8Array | null = null;

  const processSafeContents = async (data: Uint8Array) => {
    const sc = readTlv(data, 0);
    if (sc.tag !== TAG_SEQUENCE) throw new Pkcs12Error('bad SafeContents');
    for (const bag of readChildren(data, sc)) {
      const bagParts = readChildren(data, bag);
      if (bagParts.length < 2) continue;
      const bagId = decodeOid(nodeBytes(data, bagParts[0]));
      const bagValue = unwrapContext(data, bagParts[1], 0);
      const attrs = bagParts.length > 2 ? readChildren(data, bagParts[2]) : [];
      if (bagId === OID_CERT_BAG) {
        const certBagParts = readChildren(data, bagValue);
        if (certBagParts.length < 2) continue;
        const certType = decodeOid(nodeBytes(data, certBagParts[0]));
        if (certType !== OID_X509_CERT_TYPE) continue;
        const octet = unwrapContext(data, certBagParts[1], 0);
        const certDer = nodeBytes(data, octet);
        try {
          certs.push(parseCertificate(new Uint8Array(certDer)));
          const localIds = findAttribute(data, attrs, OID_LOCAL_KEY_ID);
          certKeyIds.push(localIds.length ? new Uint8Array(nodeBytes(data, localIds[0])) : null);
          const friendly = findAttribute(data, attrs, OID_FRIENDLY_NAME);
          names.push(friendly.length ? decodeBmpStringNode(data, friendly[0]) : '');
        } catch {
          // skip unparseable certificates
          certs.pop();
          certKeyIds.pop();
          names.pop();
        }
      } else if (bagId === OID_PKCS8_SHROUDED_KEY_BAG) {
        const keyParts = readChildren(data, bagValue);
        if (keyParts.length < 2) continue;
        const decrypted = await decryptEncrypted(data, keyParts[0], nodeBytes(data, keyParts[1]), password);
        const p8 = readTlv(decrypted, 0);
        if (!key) {
          key = parsePkcs8RsaKey(decrypted, p8);
          const localIds = findAttribute(data, attrs, OID_LOCAL_KEY_ID);
          keyId = localIds.length ? new Uint8Array(nodeBytes(data, localIds[0])) : null;
        }
      } else if (bagId === OID_KEY_BAG) {
        if (!key) {
          key = parsePkcs8RsaKey(data, bagValue);
          const localIds = findAttribute(data, attrs, OID_LOCAL_KEY_ID);
          keyId = localIds.length ? new Uint8Array(nodeBytes(data, localIds[0])) : null;
        }
      }
    }
  };

  await verifyMac(buf, macData, authSafeData, password);
  const safe = readTlv(authSafeData, 0); // AuthenticatedSafe SEQUENCE OF ContentInfo
  if (safe.tag !== TAG_SEQUENCE) throw new Pkcs12Error('bad AuthenticatedSafe');
  for (const info of readChildren(authSafeData, safe)) {
    const parts = readChildren(authSafeData, info);
    if (parts.length < 2) continue;
    const contentType = decodeOid(nodeBytes(authSafeData, parts[0]));
    if (contentType === OID_PKCS7_DATA) {
      const wrapper = unwrapContext(authSafeData, parts[1], 0); // → OCTET STRING node
      await processSafeContents(nodeBytes(authSafeData, wrapper));
    } else if (contentType === OID_ENCRYPTED_DATA) {
      const encData = unwrapContext(authSafeData, parts[1], 0); // → EncryptedData SEQUENCE
      const encParts = readChildren(authSafeData, encData);
      if (encParts.length < 2) continue;
      const encInfo = readChildren(authSafeData, encParts[1]); // EncryptedContentInfo
      if (encInfo.length < 3) continue;
      const encryptedNode = encInfo[2];
      // [0] IMPLICIT primitive (or plain OCTET STRING in some exporters)
      const encrypted = nodeBytes(authSafeData, encryptedNode);
      const decrypted = await decryptEncrypted(authSafeData, encInfo[1], encrypted, password);
      await processSafeContents(decrypted);
    }
  }

  if (!key) throw new Pkcs12Error('no private key found in the .p12 file');
  if (!certs.length) throw new Pkcs12Error('no certificate found in the .p12 file');
  // prefer the certificate whose localKeyId matches the key; else the first RSA cert
  let certIdx = certs.findIndex((_, i) => {
    const id = certKeyIds[i];
    return !!(id && keyId && id.length === keyId.length && id.every((b, j) => b === keyId![j]));
  });
  if (certIdx < 0) {
    certIdx = certs.findIndex((c) => c.isRsaKey);
  }
  if (certIdx < 0) certIdx = 0;
  const cert = certs[certIdx];
  if (!cert.isRsaKey) {
    throw new Pkcs12Error('the certificate key is not RSA — DSC signing supports RSA certificates');
  }
  const chain = certs.filter((_, i) => i !== certIdx);
  return {
    cert,
    chain,
    key,
    friendlyName: names[certIdx] || cert.subjectCN,
  };
}
