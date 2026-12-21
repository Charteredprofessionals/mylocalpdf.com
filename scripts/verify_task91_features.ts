/**
 * Task 91 engine verification — bookmarks outline round-trip, external-signer
 * (token bridge) CMS contract, the Verify-DSC engine, and the .xlsx converter
 * package validity. Run: bun scripts/verify_task91_features.ts
 *
 * Sections:
 *   A  bookmarks: writeBookmarks → loadBookmarks round-trip (nested levels),
 *      exportModifiedPdfCore(outline) → /Outlines in the output
 *   B  signing: signPdfWithIdentity (p12 path) and signPdfWithExternalSigner
 *      (node-crypto stand-in for the PKCS#11 bridge) both verify as
 *      integrity-verified with rsaVerified=true; tamper → altered-after-
 *      signing; appended revision → signed-revision-intact
 *   C  xlsx: convertPdfToXlsx → valid OOXML parts, column-gap cell split,
 *      numeric <v> cells, bold header style, one sheet per page
 *   D  verify: no signatures → []; unsigned field only → []
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber } from 'pdf-lib';
import JSZip from 'jszip';
import { loadBookmarks, writeBookmarks, type BookmarkItem } from '../src/engine/bookmarks';
import { exportModifiedPdfCore } from '../src/engine/pdfExporter';
import { signPdfWithIdentity, signPdfWithExternalSigner, listSignatureFields } from '../src/engine/sign/pdfsign';
import { verifyPdfSignatures } from '../src/engine/sign/verify';
import { parsePkcs12 } from '../src/engine/sign/pkcs12';
import { rsaSignPkcs1RawDigest } from '../src/engine/sign/rsa';
import { convertPdfToXlsx } from '../src/engine/office/pdfToXlsx';
import type { PageInfo } from '../src/state/types';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// fetch shim — the export core fetches vendored fonts browser-style
const realFetch = globalThis.fetch.bind(globalThis);
(globalThis as unknown as { fetch: typeof fetch }).fetch = (async (url: unknown, init?: unknown) => {
  const s = String(url);
  if (s.startsWith('/fonts/')) {
    const p = join('public', s);
    if (!existsSync(p)) return new Response('not found', { status: 404 });
    return new Response(readFileSync(p), { status: 200 });
  }
  return realFetch(s as string, init as RequestInit | undefined);
}) as typeof fetch;

function makePages(n: number): PageInfo[] {
  return Array.from({ length: n }, (_, i) => ({
    index: i,
    originalIndex: i,
    width: 595,
    height: 842,
    rotation: 0 as PageInfo['rotation'],
    baseRotation: 0 as PageInfo['rotation'],
    isBlank: false,
  }));
}

async function makeMultiPagePdf(n: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont('Helvetica');
  for (let i = 0; i < n; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`PdfEditor Task 91 test — page ${i + 1}`, { x: 50, y: 780, size: 12, font });
  }
  return doc.save();
}

// ---------------------------------------------------------------------------
// A — bookmarks
// ---------------------------------------------------------------------------

console.log('A — bookmarks outline round-trip');
{
  const bytes = await makeMultiPagePdf(4);
  const items: BookmarkItem[] = [
    { id: 'a', title: 'Particulars', pageIndex: 0, level: 0 },
    { id: 'b', title: 'Annexure A', pageIndex: 1, level: 1 },
    { id: 'c', title: 'Annexure A.1', pageIndex: 2, level: 2 },
    { id: 'd', title: 'Declaration', pageIndex: 3, level: 0 },
  ];
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  await writeBookmarks(doc, items);
  const written = await doc.save({ useObjectStreams: false });
  const round = await loadBookmarks(written);
  check('A1 round-trip count', round.length === 4, `got ${round.length}`);
  check('A2 titles preserved', round.map((r) => r.title).join('|') === 'Particulars|Annexure A|Annexure A.1|Declaration', round.map((r) => r.title).join('|'));
  check('A3 levels preserved', round.map((r) => r.level).join(',') === '0,1,2,0', round.map((r) => r.level).join(','));
  check('A4 pages preserved', round.map((r) => r.pageIndex).join(',') === '0,1,2,3', round.map((r) => r.pageIndex).join(','));

  const parsed = await PDFDocument.load(written, { ignoreEncryption: true });
  const outlines = parsed.context.lookupMaybe(parsed.catalog.get(PDFName.of('Outlines')) as never, PDFDict);
  check('A5 output carries /Outlines', !!outlines);
  if (outlines) {
    const count = outlines.get(PDFName.of('Count'));
    check('A6 /Outlines Count = 4', count instanceof PDFNumber && count.asNumber() === 4, String(count?.toString()));
    const first = outlines.get(PDFName.of('First'));
    check('A7 /Outlines First is a ref', !!first, String(first?.toString()));
  }

  // export-core integration: the outline rides ExportInput into the output
  const exported = await exportModifiedPdfCore({
    fileName: 'task91.pdf',
    sourceBytes: bytes,
    pages: makePages(4),
    annotations: [],
    outline: items,
  });
  if ('bytes' in exported) {
    const expRound = await loadBookmarks(exported.bytes);
    check('A8 export core writes outline', expRound.length === 4, `got ${expRound.length}`);
    check('A9 export outline pages valid', expRound.every((r) => r.pageIndex >= 0 && r.pageIndex < 4));
  } else {
    check('A8 export core writes outline', false, 'export returned pendingBurn (unexpected)');
  }

  const empty = await loadBookmarks(bytes);
  check('A10 doc without outline loads empty', empty.length === 0);
}

// ---------------------------------------------------------------------------
// B — signing (p12 path + external/bridge path) and the verify engine
// ---------------------------------------------------------------------------

console.log('B — signing + verification');
let signedBytes: Uint8Array | null = null;
let signerCert: import('../src/engine/sign/cert').CertInfo | null = null;
{
  const p12Path = 'public/qa-dsc-identity.p12';
  check('B0 p12 fixture present', existsSync(p12Path));
  if (existsSync(p12Path)) {
    const base = await makeMultiPagePdf(2);
    const identity = await parsePkcs12(new Uint8Array(readFileSync(p12Path)), 'secret123');
    signerCert = identity.cert;
    const res = await signPdfWithIdentity(base, identity, { visible: false });
    signedBytes = res.bytes;
    check('B1 p12 sign produces bytes', res.bytes.length > base.length);
    const verdicts = await verifyPdfSignatures(res.bytes);
    check('B2 verify finds 1 signature', verdicts.length === 1, `got ${verdicts.length}`);
    check('B3 p12 path verdict integrity-verified', verdicts[0]?.verdict === 'integrity-verified', verdicts[0]?.verdict);
    check('B4 RSA check verified', verdicts[0]?.rsaVerified === true, String(verdicts[0]?.rsaVerified));
    check('B5 ByteRange covers whole doc', verdicts[0]?.coversWholeDocument === true);
    check('B6 signer CN matches identity', verdicts[0]?.signerCN === identity.cert.subjectCN, `${verdicts[0]?.signerCN} vs ${identity.cert.subjectCN}`);
    check('B7 digest algorithm SHA-256', (verdicts[0]?.digestOid ?? '').includes('2.16.840.1.101.3.4.2.1'), verdicts[0]?.digestOid ?? 'null');

    // external signer (the bridge contract): the SAME cert + key — the
    // callback stands in for the PKCS#11 helper: it receives ONLY the 32-byte
    // attrs digest and returns the raw RSASSA-PKCS1-v1_5 signature over
    // DigestInfo(SHA-256, digest) — exactly what bridge/pdfbridge.py does
    // with DigestInfo + C_Sign(CKM_RSA_PKCS).
    const DIGEST_INFO_PREFIX = new Uint8Array([0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20]);
    const ext = {
      cert: identity.cert,
      chain: [],
      sign: async (attrsDigest: Uint8Array) => {
        const wrapped = new Uint8Array(DIGEST_INFO_PREFIX.length + attrsDigest.length);
        wrapped.set(DIGEST_INFO_PREFIX, 0);
        wrapped.set(attrsDigest, DIGEST_INFO_PREFIX.length);
        return rsaSignPkcs1RawDigest(wrapped, identity.key);
      },
    };
    const extRes = await signPdfWithExternalSigner(base, ext, { visible: false });
    const extVerdicts = await verifyPdfSignatures(extRes.bytes);
    check('B8 external sign verifies', extVerdicts[0]?.verdict === 'integrity-verified', extVerdicts[0]?.verdict);
    check('B9 external RSA check verified', extVerdicts[0]?.rsaVerified === true, String(extVerdicts[0]?.rsaVerified));

    // tamper: flip one byte INSIDE the covered range → altered-after-signing
    const tampered = new Uint8Array(res.bytes);
    tampered[200] = tampered[200] ^ 0xff;
    const tamperVerdicts = await verifyPdfSignatures(tampered);
    check('B10 tamper → altered-after-signing', tamperVerdicts[0]?.verdict === 'altered-after-signing', tamperVerdicts[0]?.verdict);

    // append: extra bytes after the signed revision → signed-revision-intact
    const appended = new Uint8Array(res.bytes.length + 24);
    appended.set(res.bytes, 0);
    appended.set(new TextEncoder().encode('%appended-comment-pad'), res.bytes.length);
    const appVerdicts = await verifyPdfSignatures(appended);
    check('B11 append → signed-revision-intact', appVerdicts[0]?.verdict === 'signed-revision-intact', appVerdicts[0]?.verdict);
  }
}

// ---------------------------------------------------------------------------
// C — xlsx converter
// ---------------------------------------------------------------------------

console.log('C — xlsx conversion');
{
  // one baseline, two columns split by a wide gutter + a numeric cell + prose
  // (TWO pages — one sheet per page is part of the contract)
  const doc = await PDFDocument.create();
  const font = await doc.embedFont('Helvetica');
  const fontBold = await doc.embedFont('Helvetica-Bold');
  const page = doc.addPage([595, 842]);
  page.drawText('Total liabilities', { x: 50, y: 700, size: 12, font: fontBold });
  page.drawText('4,57,334.33', { x: 350, y: 700, size: 12, font });
  page.drawText('Notes to the financial statements for the year ended March 31', {
    x: 50, y: 660, size: 12, font,
  });
  const page2 = doc.addPage([595, 842]);
  page2.drawText('Second page prose', { x: 50, y: 700, size: 12, font });
  const bytes = await doc.save();

  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
  const pdfDoc = await task.promise;

  const infos: PageInfo[] = makePages(2);
  const xlsx = await convertPdfToXlsx(pdfDoc, infos, {});
  const zip = await JSZip.loadAsync(xlsx);
  check('C1 content types present', typeof zip.file('[Content_Types].xml')?.async === 'function');
  check('C2 two sheets', zip.file('xl/worksheets/sheet1.xml') !== null && zip.file('xl/worksheets/sheet2.xml') !== null);
  const sheet1 = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  const row1 = sheet1.match(/<row r="1">(.*?)<\/row>/)?.[1] ?? '';
  const cellCount = (row1.match(/<c /g) ?? []).length;
  check('C3 column gap splits into 2 cells', cellCount === 2, `got ${cellCount} cells: ${row1.slice(0, 220)}`);
  check('C4 header bold style applied', row1.includes('s="1"'));
  const row2 = sheet1.match(/<row r="2">(.*?)<\/row>/)?.[1] ?? '';
  check('C5 prose row intact (1 cell)', (row2.match(/<c /g) ?? []).length === 1, row2.slice(0, 160));
  const sheet2 = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  check('C6 sheet 2 has its prose', sheet2.includes('Second page prose'));
  const styles = await zip.file('xl/styles.xml')!.async('string');
  check('C7 styles carry a bold font', styles.includes('<b/>'));
  // numeric typing: the number lands as <v> (typed) in the parsed grid —
  // check Indian-grouped comma value parsed to a number
  check('C8 numeric cell typed', /<c r="B1"><v>457334\.33<\/v><\/c>/.test(row1) || /<v>457334\.33<\/v>/.test(row1), row1.slice(0, 240));
  await task.destroy();
}

// ---------------------------------------------------------------------------
// D — verify on unsigned documents
// ---------------------------------------------------------------------------

console.log('D — verify on unsigned docs');
{
  const plain = await makeMultiPagePdf(1);
  check('D1 no signatures → []', (await verifyPdfSignatures(plain)).length === 0);
  const formPath = 'public/qa-dsc-form.pdf';
  if (existsSync(formPath)) {
    const form = new Uint8Array(readFileSync(formPath));
    const fields = await listSignatureFields(form);
    check('D2 form fixture has 1 unsigned field', fields.length === 1 && !fields[0].signed, JSON.stringify(fields.map((f) => ({ n: f.name, s: f.signed }))));
    check('D3 unsigned field → no verdicts', (await verifyPdfSignatures(form)).length === 0);
  }
  check('D4 non-PDF bytes → []', (await verifyPdfSignatures(new Uint8Array([1, 2, 3, 4]))).length === 0);
}

console.log(failures === 0 ? '\nALL CHECKS PASS' : `\nFAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
