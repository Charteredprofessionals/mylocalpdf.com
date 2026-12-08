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

/**
 * Build the DER-encoded ContentInfo(SignedData) — the value written into the
 * PDF signature /Contents hex string. (WebCrypto hashing is async, so the
 * whole construction happens here.)
 */
export async function buildSignedDataAsync(input: CmsInput): Promise<Uint8Array> {
  const { cert, chain, key, messageDigest, signingTime } = input;

  const attrs = [
    attribute(OID_CONTENT_TYPE, encodeOid(OID_ID_DATA)),
    attribute(OID_SIGNING_TIME, derEncode(0x17, encodeUtcTimeContent(signingTime))),
    attribute(OID_MESSAGE_DIGEST, derEncode(TAG_OCTET_STRING, messageDigest)),
  ];
  const attrsForSigning = encodeSetOf(attrs);
  const signedAttrsEmbedded = derEncode(0xa0, concatBytes(...attrs));

  const attrsHash = new Uint8Array(await crypto.subtle.digest('SHA-256', attrsForSigning as BufferSource));
  // RSASSA-PKCS1-v1_5 over the signedAttrs (RFC 8017): block-type-1 padding of
  // DigestInfo(SHA-256, attrsHash) — what OpenSSL/NSS/Adobe verify.
  const signature = rsaSignPkcs1RawDigest(concatBytes(DIGEST_INFO_SHA256, attrsHash), key);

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
      signedAttrsEmbedded,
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
