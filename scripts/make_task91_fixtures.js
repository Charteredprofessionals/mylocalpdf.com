// Task 91 fixtures — browser-E2E inputs for the feature batch.
// Run: bun scripts/make_task91_fixtures.js
//   public/qa-skew.pdf   — 2-page doc: page 1 text tilted +6°, page 2 straight
//                          (Clean-scan deskew target)
//   public/qa-signed.pdf — qa-dsc-form.pdf signed with qa-dsc-identity.p12
//                          (Verify-DSC panel target: Integrity Verified)
// (qa fixtures are never tracked — the push allowlist drops them.)
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import fs from 'node:fs';

(async () => {
  // ---- qa-skew.pdf ----------------------------------------------------------
  const skew = await PDFDocument.create();
  const font = await skew.embedFont(StandardFonts.Helvetica);
  const p1 = skew.addPage([595, 842]);
  // tilt the whole text block by 6° (lines slope down-right → deskew should
  // report ≈ +6° and straighten)
  for (let i = 0; i < 14; i++) {
    p1.drawText(`Skewed statement line ${i + 1} — balances carry 4,57,334.33`, {
      x: 60,
      y: 760 - i * 34,
      size: 13,
      font,
      color: rgb(0.05, 0.05, 0.05),
      rotate: degrees(6),
    });
  }
  const p2 = skew.addPage([595, 842]);
  for (let i = 0; i < 10; i++) {
    p2.drawText(`Straight page line ${i + 1}`, {
      x: 60,
      y: 760 - i * 34,
      size: 13,
      font,
      color: rgb(0.05, 0.05, 0.05),
    });
  }
  const skewBytes = await skew.save();
  fs.writeFileSync('public/qa-skew.pdf', skewBytes);
  console.log('wrote public/qa-skew.pdf', skewBytes.length, 'bytes');

  // ---- qa-signed.pdf --------------------------------------------------------
  // sign the Task-75 form fixture (single unsigned field on page 2) with the
  // served test identity — the Verify-DSC panel should report
  // integrity-verified + rsaVerified=true + field name sigfield2_07838737
  const formBytes = fs.readFileSync('public/qa-dsc-form.pdf');
  const { parsePkcs12 } = await import('../src/engine/sign/pkcs12');
  const { signPdfWithIdentity } = await import('../src/engine/sign/pdfsign');
  const identity = await parsePkcs12(new Uint8Array(fs.readFileSync('public/qa-dsc-identity.p12')), 'secret123');
  const signed = await signPdfWithIdentity(new Uint8Array(formBytes), identity, { visible: false });
  fs.writeFileSync('public/qa-signed.pdf', signed.bytes);
  console.log('wrote public/qa-signed.pdf', signed.bytes.length, 'bytes, fieldSigned:', signed.fieldSigned);
})();
