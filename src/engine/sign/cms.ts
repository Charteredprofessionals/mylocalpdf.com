// CMS (PKCS#7) SignedData builder for PDF digital signatures —
// adbe.pkcs7.detached, one signer, RSA + SHA-256, signedAttrs
// (contentType, signingTime, messageDigest). RFC 5652 + RFC 3370. Task 74.

import {
  TAG_SEQUENCE,
  TAG_INTEGER,
  TAG_OCTET_STRING,
  TAG_NULL,
  derEncode,
  encodeOid,
  encodeSetOf,
  encodeUtcTimeContent,
  integerContent,
  concatBytes,
} from './asn1';
import type { CertInfo } from './cert';
import type { RsaPrivateKey } from './pkcs12';
import { rsaSignPkcs1RawDigest } from './rsa';

const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_ID_DATA = '1.2.840.113549.1.7.1';
const OID_SHA256_WITH_RSA = '1.2.840.113549.1.1.11';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3';
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';

// DigestInfo prefix for SHA-256 (RFC 8017 §9.2 note 1): the fixed DER header
// that, concatenated with the 32-byte digest, forms the RSASSA-PKCS1-v1_5 input.
const DIGEST_INFO_SHA256 = new Uint8Array([
  0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04,
  0x02, 0x01, 0x05, 0x00, 0x04, 0x20,
]);

function algId(oid: string): Uint8Array {
  return derEncode(TAG_SEQUENCE, concatBytes(encodeOid(oid), derEncode(TAG_NULL, new Uint8Array(0))));
}

/** The content bytes of one DER TLV (drops tag+length header). */
function nodeContentOf(der: Uint8Array): Uint8Array {
  // derEncode always emits a 1-byte tag; short-form length when < 128 bytes
  // (3 attributes ≈ 130 bytes → long form 0x81), so parse properly:
  let pos = 1;
  const lenByte = der[pos];
  if (lenByte & 0x80) pos += 1 + (lenByte & 0x7f);
  else pos += 1;
  return der.subarray(pos);
}

/** Attribute ::= SEQUENCE { type OID, values SET OF ANY } */
function attribute(oid: string, value: Uint8Array): Uint8Array {
  return derEncode(TAG_SEQUENCE, concatBytes(encodeOid(oid), derEncode(0x31, value)));
}

export interface CmsInput {
  cert: CertInfo;
  chain: CertInfo[];
  key: RsaPrivateKey;
  /** SHA-256 over the PDF bytes covered by the ByteRange */
  messageDigest: Uint8Array;
  signingTime: Date;
}

/** Task 91: external-signature variant — the RSA operation happens OUTSIDE
 *  this module (USB-token local bridge via PKCS#11/CryptoAPI), so the signer
 *  callback receives the SHA-256 digest of the DER-encoded signedAttrs and
 *  must return the RSASSA-PKCS1-v1_5 signature over DigestInfo(SHA-256,
 *  attrsDigest). Same CMS structure as buildSignedDataAsync — Adobe sees an
 *  identical PKCS#7, only the private-key holder differs. */
export interface ExternalCmsInput {
  cert: CertInfo;
  chain: CertInfo[];
  /** SHA-256 over the PDF bytes covered by the ByteRange */
  messageDigest: Uint8Array;
  signingTime: Date;
  /** signs SHA-256(signedAttrs DER) → raw RSA signature bytes */
  sign: (attrsDigest: Uint8Array) => Promise<Uint8Array>;
}

/**
 * Shared CMS assembly: everything after the RSA operation (signerInfo,
 * certificate set, SignedData + ContentInfo wrappers). `signedAttrsDer` is
 * the exact SET-tagged DER that was signed — its CONTENT (unwrapped) is what
 * the [0] IMPLICIT field carries, so reader-side re-encodes reproduce the
 * signed bytes byte-for-byte (RFC 5652 §5.4).
 */
function assembleSignedData(
  cert: CertInfo,
  chain: CertInfo[],
  signingTime: Date,
  messageDigest: Uint8Array,
  signature: Uint8Array,
  signedAttrsDer: Uint8Array,
): Uint8Array {
  // IssuerAndSerialNumber ::= SEQUENCE { issuer Name (raw DER), serialNumber INTEGER }
  const issuerAndSerial = derEncode(
    TAG_SEQUENCE,
    concatBytes(cert.issuerDer, derEncode(TAG_INTEGER, integerContent(cert.serial))),
  );

  const signerInfo = derEncode(
    TAG_SEQUENCE,
    concatBytes(
      derEncode(TAG_INTEGER, integerContent(1)),
      issuerAndSerial,
      algId(OID_SHA256),
      // [0] IMPLICIT — same sorted content the SET-tagged signature covers
      derEncode(0xa0, nodeContentOf(signedAttrsDer)),
      algId(OID_SHA256_WITH_RSA),
      derEncode(TAG_OCTET_STRING, signature),
    ),
  );

  // certificates [0] IMPLICIT — signer first, then any chain certs from the p12
  const certSet = concatBytes(cert.der, ...chain.map((c) => c.der));

  const signedData = derEncode(
    TAG_SEQUENCE,
    concatBytes(
      derEncode(TAG_INTEGER, integerContent(1)),
      derEncode(0x31, algId(OID_SHA256)), // digestAlgorithms SET
      // encapContentInfo — detached: eContent ABSENT
      derEncode(TAG_SEQUENCE, encodeOid(OID_ID_DATA)),
      derEncode(0xa0, certSet), // certificates [0] IMPLICIT
      derEncode(0x31, signerInfo), // signerInfos SET OF
    ),
  );

  return derEncode(TAG_SEQUENCE, concatBytes(encodeOid(OID_SIGNED_DATA), derEncode(0xa0, signedData)));
}

/** signedAttrs (contentType, signingTime, messageDigest) — DER SET, plus the
 *  attributes without the SET wrapper ([0] IMPLICIT form embedded in SignerInfo). */
function buildSignedAttrs(messageDigest: Uint8Array, signingTime: Date): Uint8Array[] {
  return [
    attribute(OID_CONTENT_TYPE, encodeOid(OID_ID_DATA)),
    attribute(OID_SIGNING_TIME, derEncode(0x17, encodeUtcTimeContent(signingTime))),
    attribute(OID_MESSAGE_DIGEST, derEncode(TAG_OCTET_STRING, messageDigest)),
  ];
}

/**
 * Build the DER-encoded ContentInfo(SignedData) — the value written into the
 * PDF signature /Contents hex string. (WebCrypto hashing is async, so the
 * whole construction happens here.)
 */
export async function buildSignedDataAsync(input: CmsInput): Promise<Uint8Array> {
  const { cert, chain, key, messageDigest, signingTime } = input;

  const attrs = buildSignedAttrs(messageDigest, signingTime);
  const attrsForSigning = encodeSetOf(attrs); // DER SET OF: children sorted

  const attrsHash = new Uint8Array(await crypto.subtle.digest('SHA-256', attrsForSigning as BufferSource));
  // RSASSA-PKCS1-v1_5 over the signedAttrs (RFC 8017): block-type-1 padding of
  // DigestInfo(SHA-256, attrsHash) — what OpenSSL/NSS/Adobe verify.
  const signature = rsaSignPkcs1RawDigest(concatBytes(DIGEST_INFO_SHA256, attrsHash), key);

  return assembleSignedData(cert, chain, signingTime, messageDigest, signature, attrsForSigning);
}

/**
 * Task 91: CMS assembly with an EXTERNAL signature (USB token / local bridge).
 * The attrs digest handed to the signer is SHA-256 over the DER SET OF
 * signedAttrs — the same value the p12 path signs internally — so the output
 * is byte-for-byte the CMS shape Adobe expects.
 */
export async function buildSignedDataExternalAsync(input: ExternalCmsInput): Promise<Uint8Array> {
  const { cert, chain, messageDigest, signingTime, sign } = input;

  const attrs = buildSignedAttrs(messageDigest, signingTime);
  const attrsForSigning = encodeSetOf(attrs);
  const attrsHash = new Uint8Array(await crypto.subtle.digest('SHA-256', attrsForSigning as BufferSource));
  const signature = await sign(attrsHash);
  if (!signature || signature.length === 0) {
    throw new Error('the token bridge returned an empty signature');
  }
  return assembleSignedData(cert, chain, signingTime, messageDigest, signature, attrsForSigning);
}
