// Minimal X.509 certificate reader — only what PDF signing needs: subject CN,
// issuer name (raw DER for CMS IssuerAndSerialNumber), serial number, validity
// window and an RSA public-key check. No chain validation (the user's DSC is
// trusted by the portal/Adobe, not by us).
// Task 74.

import {
  type Asn1Node,
  TAG_SEQUENCE,
  TAG_INTEGER,
  TAG_UTF8_STRING,
  TAG_PRINTABLE_STRING,
  TAG_T61_STRING,
  TAG_IA5_STRING,
  TAG_BMP_STRING,
  readTlv,
  readChildren,
  decodeOid,
  decodeTime,
  integerToBigint,
  nodeBytes,
  nodeFullDer,
  Asn1Error,
} from './asn1';

export interface CertInfo {
  /** full DER encoding of the certificate (embedded in the CMS) */
  der: Uint8Array;
  subjectCN: string;
  issuerCN: string;
  /** raw DER of the issuer Name element (for CMS IssuerAndSerialNumber) */
  issuerDer: Uint8Array;
  /** raw DER of the serialNumber content */
  serial: bigint;
  notBefore: Date;
  notAfter: Date;
  isRsaKey: boolean;
}

const OID_CN = '2.5.4.3';
const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';

function decodeDirectoryName(buf: Uint8Array, name: Asn1Node): { cn: string; raw: Uint8Array } {
  // Name ::= SEQUENCE OF SET OF { OID, ANY-string }
  let cn = '';
  for (const rdn of readChildren(buf, name)) {
    for (const atv of readChildren(buf, rdn)) {
      const parts = readChildren(buf, atv);
      if (parts.length < 2) continue;
      const oid = decodeOid(nodeBytes(buf, parts[0]));
      if (oid !== OID_CN) continue;
      const valueNode = parts[1];
      const value = nodeBytes(buf, valueNode);
      switch (valueNode.tag) {
        case TAG_UTF8_STRING:
        case TAG_IA5_STRING:
        case TAG_PRINTABLE_STRING:
          cn = new TextDecoder().decode(value);
          break;
        case TAG_BMP_STRING: {
          // UTF-16BE
          let s = '';
          for (let i = 0; i + 1 < value.length; i += 2) {
            s += String.fromCharCode((value[i] << 8) | value[i + 1]);
          }
          cn = s;
          break;
        }
        case TAG_T61_STRING:
          // Teletex — treat bytes as latin-1 (best effort)
          cn = Array.from(value, (b) => String.fromCharCode(b)).join('');
          break;
        default:
          cn = new TextDecoder().decode(value);
      }
    }
  }
  return { cn, raw: nodeFullDer(buf, name) };
}

export function parseCertificate(der: Uint8Array): CertInfo {
  const root = readTlv(der, 0);
  if (root.tag !== TAG_SEQUENCE) throw new Asn1Error('certificate is not a SEQUENCE');
  const [tbsNode, , sigValueNode] = readChildren(der, root);
  if (tbsNode.tag !== TAG_SEQUENCE) throw new Asn1Error('tbsCertificate is not a SEQUENCE');
  const children = readChildren(der, tbsNode);
  let idx = 0;
  // optional [0] EXPLICIT version
  if (children[idx].tag === 0xa0) idx++;
  const serialNode = children[idx++];
  if (serialNode.tag !== TAG_INTEGER) throw new Asn1Error('bad serialNumber');
  const serial = integerToBigint(nodeBytes(der, serialNode));
  idx++; // signature AlgorithmIdentifier
  const issuerNode = children[idx++];
  if (issuerNode.tag !== TAG_SEQUENCE) throw new Asn1Error('bad issuer');
  const issuer = decodeDirectoryName(der, issuerNode);
  const validity = children[idx++];
  if (validity.tag !== TAG_SEQUENCE) throw new Asn1Error('bad validity');
  const [nb, na] = readChildren(der, validity);
  const notBefore = decodeTime(nb.tag, nodeBytes(der, nb));
  const notAfter = decodeTime(na.tag, nodeBytes(der, na));
  const subjectNode = children[idx++];
  const subject = decodeDirectoryName(der, subjectNode);
  // subjectPublicKeyInfo — check the key algorithm
  let isRsaKey = false;
  const spki = children[idx++];
  const spkiChildren = readChildren(der, spki);
  if (spkiChildren.length >= 1) {
    const alg = readChildren(der, spkiChildren[0]);
    if (alg.length >= 1 && decodeOid(nodeBytes(der, alg[0])) === OID_RSA_ENCRYPTION) isRsaKey = true;
  }
  void sigValueNode;
  return {
    der,
    subjectCN: subject.cn || '(no CN)',
    issuerCN: issuer.cn || '',
    issuerDer: issuer.raw,
    serial,
    notBefore,
    notAfter,
    isRsaKey,
  };
}
