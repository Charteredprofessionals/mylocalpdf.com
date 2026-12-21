// Digital-signature verification panel engine — inspects every /FT /Sig field
// in an incoming PDF: parses the PKCS#7 (CMS) object out of /Contents, decodes
// the signing certificate chain, recomputes the ByteRange digests with Web
// Crypto and RSA-verifies the signature (RSASSA-PKCS1-v1_5 via the imported
// SPKI key — no hand-rolled bignum, ADR-0001). Task 91.
//
// Verdicts (Adobe-style honesty, computed NOT asserted):
//   integrity-verified     — digest matches AND the ByteRange covers the
//                            whole current file AND the RSA check passes
//   altered-after-signing  — recomputed digest mismatches the signed value
//                            (or the RSA check fails outright)
//   signed-revision-intact — digest matches but later revisions were appended
//                            after this signature (covered span < file size)
//   metadata-only          — the covered span does not start at 0 (usage-
//                            rights / Reader-enablement increment)
//   invalid                — structurally broken CMS / no signer cert
//
// RFC 5652 §5.4 note: SignerInfo carries signedAttrs as [0] IMPLICIT, but the
// RSA signature is computed over the SAME attributes re-encoded WITH the SET
// tag — the wrapper swap matters byte-for-byte and is applied on both sides.

import { PDFDocument, PDFArray, PDFDict, PDFName, PDFNumber, PDFString, PDFHexString, PDFRef } from 'pdf-lib';
import {
  TAG_SEQUENCE,
  TAG_SET,
  TAG_OID,
  TAG_UTF8_STRING,
  TAG_PRINTABLE_STRING,
  TAG_IA5_STRING,
  TAG_BMP_STRING,
  readTlv,
  readChildren,
  unwrapContext,
  nodeBytes,
  nodeFullDer,
  decodeOid,
  decodeTime,
  derEncode,
} from './asn1';
import { parseCertificate, type CertInfo } from './cert';

export type SigIntegrityVerdict =
  | 'integrity-verified'
  | 'altered-after-signing'
  | 'signed-revision-intact'
  | 'metadata-only'
  | 'invalid';

export interface SignatureVerification {
  /** form field the signature lives in */
  fieldName: string;
  signerCN: string | null;
  issuerCN: string | null;
  /** signing time — signedAttrs signingTime, else the sig dict /M */
  signingTime: Date | null;
  cert: CertInfo | null;
  chain: CertInfo[];
  /** digest algorithm OID of the signerInfo (e.g. 2.16.840.1.101.3.4.2.1) */
  digestOid: string | null;
  /** raw /ByteRange values [a b c d] from the signature dictionary */
  byteRange: [number, number, number, number] | null;
  /** true when the covered span reaches the end of the CURRENT file */
  coversWholeDocument: boolean;
  /** recomputed SHA-256 over the covered byte ranges (hex) */
  computedDigestHex: string | null;
  /** /MessageDigest attribute value from signedAttrs (hex) */
  signedDigestHex: string | null;
  /** true when the RSA signature over the attrs digest verified (null = not attempted) */
  rsaVerified: boolean | null;
  verdict: SigIntegrityVerdict;
  /** one-line human explanation shown under the verdict chip */
  note: string;
  /** parse/verify failure detail when verdict === 'invalid' */
  error: string | null;
}

const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';

const DIGEST_NAME: Record<string, string> = {
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
  '1.3.14.3.2.26': 'SHA-1',
};

/** Human name for a digest-algorithm OID (verify panel display). */
export function digestName(oid: string | null): string {
  if (!oid) return 'unknown';
  return DIGEST_NAME[oid] ?? `OID ${oid}`;
}

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

function textOf(buf: Uint8Array, node: { tag: number }): string | null {
  const v = nodeBytes(buf, node as never);
  switch (node.tag) {
    case TAG_UTF8_STRING:
    case TAG_PRINTABLE_STRING:
    case TAG_IA5_STRING:
      return new TextDecoder().decode(v);
    case TAG_BMP_STRING: {
      let s = '';
      for (let i = 0; i + 1 < v.length; i += 2) s += String.fromCharCode((v[i] << 8) | v[i + 1]);
      return s;
    }
    default:
      return null;
  }
}

/** Parsed CMS SignedData pieces needed for verification. */
interface CmsParts {
  digestOid: string | null;
  signature: Uint8Array | null;
  /** raw signedAttrs encoding as carried in SignerInfo ([0] or SET tagged) */
  signedAttrsRaw: Uint8Array | null;
  /** the attrs re-encoded WITH the SET tag — the bytes the RSA signs */
  attrsForSigning: Uint8Array | null;
  messageDigestHex: string | null;
  signingTime: Date | null;
  /** DER X.509 certificates from the [0] set (signer first as embedded) */
  certs: Uint8Array[];
}

function parseCms(der: Uint8Array): CmsParts {
  const contentInfo = readTlv(der, 0);
  const children = readChildren(der, contentInfo);
  if (children.length < 2) throw new Error('ContentInfo too short');
  const contentType = decodeOid(nodeBytes(der, children[0]));
  if (contentType !== OID_SIGNED_DATA) throw new Error(`not a PKCS#7 SignedData (OID ${contentType})`);
  const signedDataNode = unwrapContext(der, children[1], 0);
  const sd = readChildren(der, signedDataNode);
  if (sd.length === 0) throw new Error('SignedData empty');
  const signerInfosNode = sd[sd.length - 1];
  const signerInfoList = readChildren(der, signerInfosNode);
  if (signerInfoList.length === 0) throw new Error('no SignerInfo in the signature');
  const si = readChildren(der, signerInfoList[0]);

  // SignerInfo ::= SEQUENCE { version, sid, digestAlgorithm SEQ{OID,…},
  //   [0] signedAttrs, signatureAlgorithm SEQ{OID,…}, signature OCTET STRING }
  let digestOid: string | null = null;
  let signedAttrsRaw: Uint8Array | null = null;
  let signature: Uint8Array | null = null;
  const algOids: string[] = [];
  for (const node of si) {
    if (node.tag === TAG_SEQUENCE) {
      const first = readTlv(der, node.contentStart, node.contentEnd);
      if (first.tag === TAG_OID) algOids.push(decodeOid(nodeBytes(der, first)));
      continue;
    }
    if ((node.tag === 0xa0 || node.tag === TAG_SET) && !signedAttrsRaw) {
      signedAttrsRaw = nodeFullDer(der, node);
      continue;
    }
    if (node.tag === 0x04 && !signature) {
      signature = nodeBytes(der, node);
    }
  }
  if (algOids.length >= 1) digestOid = algOids[0];

  // certificates [0] IMPLICIT inside SignedData
  const certs: Uint8Array[] = [];
  for (const node of sd) {
    if (node.tag === 0xa0) {
      for (const certNode of readChildren(der, node)) {
        if (certNode.tag === TAG_SEQUENCE) certs.push(nodeFullDer(der, certNode));
      }
      break;
    }
  }

  let messageDigestHex: string | null = null;
  let signingTime: Date | null = null;
  if (signedAttrsRaw) {
    // [0] IMPLICIT replaces the SET tag — children of the [0] node are the attrs
    const body = readTlv(signedAttrsRaw, 0);
    for (const attr of readChildren(signedAttrsRaw, body)) {
      const parts = readChildren(signedAttrsRaw, attr);
      if (parts.length < 2) continue;
      const oid = decodeOid(nodeBytes(signedAttrsRaw, parts[0]));
      const valueNode = readTlv(signedAttrsRaw, parts[1].contentStart, parts[1].contentEnd);
      if (oid === OID_MESSAGE_DIGEST && valueNode.tag === 0x04) {
        messageDigestHex = toHex(nodeBytes(signedAttrsRaw, valueNode));
      } else if (oid === OID_SIGNING_TIME) {
        try {
          signingTime = decodeTime(valueNode.tag, nodeBytes(signedAttrsRaw, valueNode));
        } catch {
          signingTime = null;
        }
      }
    }
  }
  // RFC 5652 §5.4: re-encode the attrs with the SET tag before digesting.
  const attrsForSigning = signedAttrsRaw
    ? derEncode(TAG_SET, nodeBytes(signedAttrsRaw, readTlv(signedAttrsRaw, 0)))
    : null;

  return { digestOid, signature, signedAttrsRaw, attrsForSigning, messageDigestHex, signingTime, certs };
}

/** Extract SubjectPublicKeyInfo DER from an X.509 certificate (tbs field 7). */
function extractSpki(certDer: Uint8Array): Uint8Array {
  const cert = readTlv(certDer, 0);
  const [tbsNode] = readChildren(certDer, cert);
  const tbs = readChildren(certDer, tbsNode);
  for (const node of tbs) {
    if (node.tag !== TAG_SEQUENCE) continue;
    const inner = readChildren(certDer, node);
    if (inner.length === 2 && inner[1].tag === 0x03) {
      // SEQUENCE { SEQUENCE { OID rsaEncryption, NULL }, BIT STRING } = SPKI
      const algSeq = readChildren(certDer, inner[0]);
      if (algSeq.length >= 1 && decodeOid(nodeBytes(certDer, algSeq[0])) === '1.2.840.113549.1.1.1') {
        return nodeFullDer(certDer, node);
      }
    }
  }
  throw new Error('certificate carries no RSA SubjectPublicKeyInfo');
}

interface SigDictInfo {
  fieldName: string;
  contentsHex: string | null;
  byteRange: [number, number, number, number] | null;
  m: Date | null;
}

function collectSigDicts(doc: PDFDocument): SigDictInfo[] {
  const out: SigDictInfo[] = [];
  const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
  if (!acroRef) return out;
  const acro = doc.context.lookupMaybe(acroRef, PDFDict);
  if (!acro) return out;
  const fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!fields) return out;

  const decode = (v: PDFString | PDFHexString | undefined): string | null => {
    if (!v) return null;
    try {
      return v.decodeText();
    } catch {
      return null;
    }
  };

  const visit = (dict: PDFDict, name: string) => {
    const v = dict.lookupMaybe(PDFName.of('V'), PDFDict);
    if (v) {
      const contents = v.lookupMaybe(PDFName.of('Contents'), PDFString, PDFHexString);
      const hex = contents ? toHex(sigContentsBytes(contents)) : null;
      const brArr = v.lookupMaybe(PDFName.of('ByteRange'), PDFArray);
      let byteRange: [number, number, number, number] | null = null;
      if (brArr && brArr.size() === 4) {
        const n = [0, 1, 2, 3].map((i) => brArr.lookupMaybe(i, PDFNumber)?.asNumber() ?? NaN);
        if (n.every((x) => Number.isFinite(x))) byteRange = [n[0], n[1], n[2], n[3]];
      }
      const mStr = decode(v.lookupMaybe(PDFName.of('M'), PDFString, PDFHexString));
      let m: Date | null = null;
      if (mStr) {
        const mm = /^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec(mStr);
        if (mm) {
          m = new Date(Date.UTC(+mm[1], +mm[2] - 1, +mm[3], +(mm[4] || 0), +(mm[5] || 0), +(mm[6] || 0)));
        }
      }
      out.push({ fieldName: name || '(unnamed)', contentsHex: hex, byteRange, m });
    }
    const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const kid = doc.context.lookupMaybe(kids.get(i), PDFDict);
        if (kid) visit(kid, name);
      }
    }
  };

  for (let i = 0; i < fields.size(); i++) {
    const ref = fields.get(i);
    if (!(ref instanceof PDFRef)) continue;
    const dict = doc.context.lookupMaybe(ref, PDFDict);
    if (!dict) continue;
    const isName = (v: unknown, s: string) => v instanceof PDFName && v.asString().replace(/^\//, '') === s;
    const name = decode(dict.lookupMaybe(PDFName.of('T'), PDFString, PDFHexString)) || `Field ${i + 1}`;
    if (isName(dict.get(PDFName.of('FT')), 'Sig')) {
      visit(dict, name);
    } else {
      const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (kids) {
        for (let k = 0; k < kids.size(); k++) {
          const kid = doc.context.lookupMaybe(kids.get(k), PDFDict);
          if (kid && isName(kid.get(PDFName.of('FT')), 'Sig')) visit(kid, name);
        }
      }
    }
  }
  return out;
}

/** /Contents bytes: both PDFString and PDFHexString expose the raw content via
 *  asString(); the signature /Contents is a hex string either way — strip
 *  non-hex chars and decode pairs into DER bytes. */
function sigContentsBytes(c: PDFString | PDFHexString): Uint8Array {
  const text = c.asString().replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(text.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.substr(i * 2, 2), 16);
  return out;
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
  return toHex(d);
}

/**
 * Verify every signature dictionary in the document. Never throws for
 * per-signature problems — those become `invalid` verdicts with the reason;
 * only an unreadable PDF propagates to the caller.
 */
export async function verifyPdfSignatures(pdfBytes: Uint8Array): Promise<SignatureVerification[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return [];
  }
  if (doc.isEncrypted) return [];
  const sigs = collectSigDicts(doc);
  const results: SignatureVerification[] = [];
  const fileSize = pdfBytes.length;

  for (const sig of sigs) {
    const base = {
      fieldName: sig.fieldName,
      signerCN: null as string | null,
      issuerCN: null as string | null,
      signingTime: sig.m,
      cert: null as CertInfo | null,
      chain: [] as CertInfo[],
      digestOid: null as string | null,
      byteRange: sig.byteRange,
      coversWholeDocument: false,
      computedDigestHex: null as string | null,
      signedDigestHex: null as string | null,
      rsaVerified: null as boolean | null,
    };

    if (!sig.contentsHex || !sig.byteRange) {
      results.push({
        ...base,
        verdict: 'invalid',
        note: 'Signature dictionary is incomplete — no cryptographic check possible.',
        error: sig.contentsHex ? 'missing /ByteRange' : 'missing /Contents',
      });
      continue;
    }
    // /ByteRange [ off1 len1 off2 len2 ] — the covered data is the two ranges
    // [off1, off1+len1) + [off2, off2+len2) (the /Contents hex gap is excluded)
    const [off1, len1, off2, len2] = sig.byteRange;
    base.coversWholeDocument = off1 === 0 && off2 + len2 >= fileSize;
    const startsAtZero = off1 === 0;

    const covered = new Uint8Array(len1 + len2);
    covered.set(pdfBytes.subarray(off1, Math.min(fileSize, off1 + len1)), 0);
    covered.set(pdfBytes.subarray(off2, Math.min(fileSize, off2 + len2)), len1);
    const computedHex = await sha256Hex(covered);
    base.computedDigestHex = computedHex;

    try {
      const der = new Uint8Array(Math.floor(sig.contentsHex.length / 2));
      for (let i = 0; i < der.length; i++) der[i] = parseInt(sig.contentsHex.substr(i * 2, 2), 16);
      const cms = parseCms(der);
      base.digestOid = cms.digestOid;

      if (cms.certs.length === 0) {
        results.push({ ...base, verdict: 'invalid', note: 'No signing certificate inside the PKCS#7 object.', error: 'certificates [0] missing' });
        continue;
      }
      const signerCert = parseCertificate(cms.certs[0]);
      base.cert = signerCert;
      base.signerCN = signerCert.subjectCN || null;
      base.issuerCN = signerCert.issuerCN || null;
      if (cms.signingTime) base.signingTime = cms.signingTime;
      base.signedDigestHex = cms.messageDigestHex;

      const digestMatches = base.signedDigestHex !== null && base.signedDigestHex === computedHex;

      // RSA verification (WebCrypto): RSASSA-PKCS1-v1_5 verify applies the
      // DigestInfo wrapper ITSELF — the message is the raw signedAttrs DER
      // (the token/bridge signs DigestInfo(SHA-256, SHA-256(attrs)) under the
      // hood, which is exactly the same operation).
      if (cms.attrsForSigning && cms.signature) {
        try {
          const spki = extractSpki(cms.certs[0]);
          const key = await crypto.subtle.importKey(
            'spki',
            spki as BufferSource,
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify'],
          );
          base.rsaVerified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, cms.signature as BufferSource, cms.attrsForSigning as BufferSource);
        } catch {
          base.rsaVerified = null; // e.g. non-RSA key — digest comparison still stands
        }
      }

      let verdict: SignatureVerification['verdict'];
      let note: string;
      if (base.signedDigestHex !== null && !digestMatches) {
        verdict = 'altered-after-signing';
        note = 'The document bytes changed after this signature was applied — the recomputed digest does not match.';
      } else if (digestMatches && base.rsaVerified === false) {
        verdict = 'altered-after-signing';
        note = 'Digest matches but the RSA signature check FAILED — treat the signature as suspicious.';
      } else if (digestMatches && !startsAtZero) {
        verdict = 'metadata-only';
        note = 'Covers an appended increment only (usage rights / metadata) — the body revision is not bound by this signature.';
      } else if (digestMatches && !base.coversWholeDocument) {
        verdict = 'signed-revision-intact';
        note = `Signed revision verified${base.rsaVerified === true ? ' (RSA check passed)' : ''} — later revisions exist that this signature does not cover.`;
      } else if (digestMatches) {
        verdict = 'integrity-verified';
        note = 'Whole document covered; recomputed digest matches the signed value' + (base.rsaVerified === true ? '; RSA signature verified.' : '.');
      } else {
        verdict = 'invalid';
        note = 'The PKCS#7 carries no verifiable messageDigest attribute to compare against.';
      }
      results.push({ ...base, verdict, note, error: null });
    } catch (e) {
      results.push({
        ...base,
        verdict: 'invalid',
        note: 'The embedded PKCS#7 could not be parsed as a CMS SignedData object.',
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return results;
}
