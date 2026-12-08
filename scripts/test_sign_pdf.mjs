// End-to-end PDF signing test suite (Tasks 74–75).
// Covers: rewrite-mode signing, INCREMENTAL sequential signing (Acrobat
// multi-signer parity), signing into pre-placed AcroForm signature fields,
// the real MCA form (AC8076143.pdf when present), structural integrity
// (qpdf --check) and text-layer preservation (pdftotext).
// Bundle step: bun build src/engine/sign/pdfsign.ts --outfile /tmp/signtest/pdfsign.mjs
import { PDFDocument, PDFName, PDFArray, PDFNumber, PDFString } from 'pdf-lib';
import { signPdfWithDsc, signPdfWithIdentity, listSignatureFields, listExistingSignatures } from '/tmp/signtest/pdfsign.mjs';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const OUT = '/tmp/signtest/out';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (name, cond, detail = '') => {
  if (cond) console.log(`ok   ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
};

const run = (cmd) => {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    return (e.stdout || '') + (e.stderr || '');
  }
};

/** pdfsig summary: [{ status, signers }] */
function pdfsigInfo(path) {
  const out = run(`pdfsig ${path}`);
  const statuses = [...out.matchAll(/Signature Validation: (.+)/g)].map((m) => m[1].trim().replace(/\.$/, ''));
  const totalM = /^Signature #(\d+):/m.exec(out) ? [...out.matchAll(/^Signature #(\d+):/gm)].length : 0;
  return { out, statuses, total: totalM };
}

function parsePkcs12Identity(p12Path, pass) {
  return { p12Path, pass };
}
void parsePkcs12Identity;

(async () => {
  const p12 = new Uint8Array(fs.readFileSync('/tmp/signtest/test-3des.p12'));
  const p12aes = new Uint8Array(fs.readFileSync('/tmp/signtest/test-aes.p12'));

  // ---- 0. base document ----
  const doc = await PDFDocument.create();
  const font = await doc.embedFont('Helvetica');
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Test page ${i + 1}`, { x: 50, y: 780, size: 18, font });
    page.drawText(`Signature form simulation — MCA parity suite`, { x: 50, y: 750, size: 10, font });
  }
  const baseBytes = new Uint8Array(await doc.save());
  fs.writeFileSync(`${OUT}/base.pdf`, baseBytes);

  // ---- 1. rewrite mode (unsigned document, new field, visible) ----
  const r1 = await signPdfWithDsc(baseBytes, p12, 'secret123', { page: 3, reason: 'Preparer', location: 'Hyderabad', visible: true });
  ok('1a rewrite mode selected', r1.mode === 'rewrite');
  ok('1b signer CN', r1.signerCN === 'Test Director', r1.signerCN);
  fs.writeFileSync(`${OUT}/signed1.pdf`, r1.bytes);
  const s1 = pdfsigInfo(`${OUT}/signed1.pdf`);
  ok('1c pdfsig: 1 signature valid', s1.total === 1 && s1.statuses[0] === 'Signature is Valid', JSON.stringify(s1.statuses));

  // ---- 2. INCREMENTAL mode (second signer appends a revision) ----
  const identityP12aes = p12aes;
  const r2b = await signPdfWithDsc(r1.bytes, identityP12aes, 'secret123', { page: 1, reason: 'Director', designation: 'Director', visible: true, x: 30, y: 700 });
  ok('2a incremental mode selected', r2b.mode === 'incremental');
  ok('2b prior signatures listed', r2b.priorSignatures.length === 1 && r2b.priorSignatures[0].name === 'Test Director', JSON.stringify(r2b.priorSignatures));
  fs.writeFileSync(`${OUT}/signed2.pdf`, r2b.bytes);
  const s2 = pdfsigInfo(`${OUT}/signed2.pdf`);
  ok('2c pdfsig: 2 signatures, BOTH valid', s2.total === 2 && s2.statuses.length === 2 && s2.statuses.every((s) => s === 'Signature is Valid'), JSON.stringify(s2.statuses));

  // ---- 3. synthetic MCA-style form: pre-placed unsigned sig fields ----
  const form = await PDFDocument.create();
  const ffont = await form.embedFont('Helvetica');
  const pages = [];
  for (let i = 0; i < 3; i++) {
    const page = form.addPage([595, 842]);
    page.drawText(`MCA-style form page ${i + 1}`, { x: 50, y: 790, size: 14, font: ffont });
    pages.push(page);
  }
  const context = form.context;
  const acro = context.obj({ Fields: context.obj([]) }) ;
  form.catalog.set(PDFName.of('AcroForm'), context.register(acro));
  const mkField = (name, pageIndex, rect) => {
    const dict = context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Widget'),
      FT: PDFName.of('Sig'),
      T: PDFString.of(name),
      Rect: context.obj([PDFNumber.of(rect[0]), PDFNumber.of(rect[1]), PDFNumber.of(rect[2]), PDFNumber.of(rect[3])]),
      P: pages[pageIndex].ref,
      F: PDFNumber.of(132),
    });
    const ref = context.register(dict);
    const annots = pages[pageIndex].node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots) annots.push(ref);
    else pages[pageIndex].node.set(PDFName.of('Annots'), context.obj([ref]));
    acro.lookup(PDFName.of('Fields'), PDFArray).push(ref);
    return ref;
  };
  mkField('sigfield_prep_00001', 0, [340, 700, 545, 764]);
  mkField('sigfield_dir_00002', 2, [340, 640, 545, 704]);
  const formBytes = new Uint8Array(await form.save({ useObjectStreams: false }));
  fs.writeFileSync(`${OUT}/form.pdf`, formBytes);
  const fields = await listSignatureFields(formBytes);
  ok('3a two unsigned fields listed', fields.length === 2 && !fields[0].signed && !fields[1].signed, JSON.stringify(fields.map((f) => [f.name, f.signed])));
  ok('3b field names + pages', fields[0].name === 'sigfield_prep_00001' && fields[0].page === 1 && fields[1].name === 'sigfield_dir_00002' && fields[1].page === 3, JSON.stringify(fields.map((f) => [f.name, f.page])));

  // ---- 4. sign INTO field 1 (rewrite + fill), then INTO field 2 (incremental + fill) ----
  const r4 = await signPdfWithDsc(formBytes, p12, 'secret123', { fieldRefNum: fields[0].refNum, reason: 'Internal Auditor' });
  ok('4a rewrite+fieldfill mode', r4.mode === 'rewrite' && r4.fieldSigned === 'sigfield_prep_00001');
  fs.writeFileSync(`${OUT}/form-signed1.pdf`, r4.bytes);
  const s4 = pdfsigInfo(`${OUT}/form-signed1.pdf`);
  ok('4b pdfsig valid on field-filled doc', s4.statuses.length === 1 && s4.statuses[0] === 'Signature is Valid', JSON.stringify(s4.statuses));

  const fieldsAfter = await listSignatureFields(r4.bytes);
  const dirField = fieldsAfter.find((f) => f.name === 'sigfield_dir_00002');
  ok('4c second field still unsigned', dirField && !dirField.signed);
  const r5 = await signPdfWithDsc(r4.bytes, p12, 'secret123', { fieldRefNum: dirField.refNum, reason: 'Director', designation: 'Director' });
  ok('4d incremental+fieldfill mode', r5.mode === 'incremental' && r5.fieldSigned === 'sigfield_dir_00002');
  fs.writeFileSync(`${OUT}/form-signed2.pdf`, r5.bytes);
  const s5 = pdfsigInfo(`${OUT}/form-signed2.pdf`);
  ok('4e pdfsig: 2 signatures BOTH valid (sequential field signing)', s5.total === 2 && s5.statuses.every((s) => s === 'Signature is Valid'), JSON.stringify(s5.statuses));

  const sigList = await listExistingSignatures(r5.bytes);
  ok('4f signature panel lists both signers', sigList.length === 2 && sigList[0].name === 'Test Director' && sigList[1].name === 'Test Director', JSON.stringify(sigList));

  // ---- 5. real MCA form (when present in upload/) ----
  const MCA = '/home/z/my-project/upload/AC8076143.pdf';
  if (fs.existsSync(MCA)) {
    const mcaBytes = new Uint8Array(fs.readFileSync(MCA));
    const mcaFields = await listSignatureFields(mcaBytes);
    console.log('     MCA fields:', JSON.stringify(mcaFields.map((f) => [f.name, f.page, f.signed])));
    const unsigned = mcaFields.find((f) => !f.signed);
    if (unsigned) {
      const rm = await signPdfWithDsc(mcaBytes, p12, 'secret123', { fieldRefNum: unsigned.refNum, reason: 'Company Secretary', designation: 'Director' });
      fs.writeFileSync(`${OUT}/mca-signed.pdf`, rm.bytes);
      const sm = pdfsigInfo(`${OUT}/mca-signed.pdf`);
      ok('5a MCA form signed in-field, pdfsig valid', sm.statuses.length >= 1 && sm.statuses.every((s) => s === 'Signature is Valid'), JSON.stringify(sm.statuses));
    } else {
      console.log('     (MCA form has no unsigned field — skipping 5a)');
    }
  } else {
    console.log('     (MCA form not present — skipping section 5)');
  }

  // ---- 6. structural integrity + text preservation ----
  for (const f of ['signed2.pdf', 'form-signed2.pdf']) {
    const q = run(`qpdf --check ${OUT}/${f}`);
    ok(`6 qpdf --check ${f}`, !/ERROR/.test(q), q.split('\n').find((l) => /ERROR/.test(l)) || '');
    const t = run(`pdftotext ${OUT}/${f} -`);
    ok(`6 pdftotext ${f} keeps text`, /Test page|MCA-style form page/.test(t), t.slice(0, 80));
  }

  // ---- 7. wrong password refused on 3DES p12 ----
  let threw = false;
  try {
    await signPdfWithDsc(baseBytes, p12, 'wrongpass', { visible: false });
  } catch {
    threw = true;
  }
  ok('7 wrong password refused', threw);

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})();
