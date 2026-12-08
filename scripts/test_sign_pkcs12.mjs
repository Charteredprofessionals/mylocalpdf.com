// PKCS#12 + RSA verification harness (Task 74): parses the openssl-generated
// .p12 files, cross-checks cert/key against openssl output, and validates the
// raw-RSA signature by re-deriving the padded block.
import { parsePkcs12 } from '/tmp/signtest/pkcs12.mjs';
import { bytesToBigint, modPow, bigintToBytes, rsaSignPkcs1RawDigest } from '/tmp/signtest/rsa.mjs';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

let failures = 0;
const ok = (name) => console.log(`ok   ${name}`);
const bad = (name, info) => { failures++; console.log(`FAIL ${name} ${info || ''}`); };

const CASES = [
  ['test-3des.p12', 'secret123', '3DES Director'],
  ['test-aes.p12', 'secret123', 'AES Director'],
  ['test-default.p12', 'secret123', 'Test Director DSC'],
  ['test-rc2.p12', 'secret123', 'RC2 Director'],
  ['test-rc4.p12', 'secret123', 'RC4 Director'],
  ['test-nopass.p12', '', 'NoPass Director'],
  ['test-chain.p12', 'secret123', 'ChainTest'],
];

// ground truth: modulus from openssl text output (colon-separated hex across lines)
const keyText = execSync(`openssl pkey -in /tmp/signtest/key.pem -text -noout`).toString();
const gtN = BigInt('0x' + keyText.split('modulus:')[1].split('publicExponent:')[0].replace(/[^0-9a-f]/g, '').replace(/^00/, ''));
const gtE = BigInt(keyText.match(/publicExponent: (\d+)/)[1]);

(async () => {
  for (const [file, password, name] of CASES) {
    try {
      const bytes = new Uint8Array(fs.readFileSync(`/tmp/signtest/${file}`));
      const id = await parsePkcs12(bytes, password);
      const checks = [];
      checks.push(['subjectCN', id.cert.subjectCN === 'Test Director']);
      checks.push(['friendlyName', id.friendlyName === name]);
      checks.push(['key n', id.key.n === gtN]);
      checks.push(['key e', id.key.e === gtE]);
      checks.push(['chain has CA', file === 'test-chain.p12' ? id.chain.length >= 1 : true]);
      checks.push(['validity', id.cert.notBefore < new Date() && id.cert.notAfter > new Date()]);
      checks.push(['rsa key flag', id.cert.isRsaKey]);
      const failed = checks.filter(([, pass]) => !pass);
      if (failed.length) bad(file, JSON.stringify(Object.fromEntries(failed)));
      else ok(`${file} (${name})`);

      // raw-RSA round trip: sign DigestInfo(sha256,digest), verify EM = s^e mod n
      const digest = new Uint8Array(32).map((_, i) => (i * 11 + 3) & 0xff);
      const digestInfo = Buffer.concat([
        Buffer.from([0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20]),
        digest,
      ]);
      const sig = rsaSignPkcs1RawDigest(new Uint8Array(digestInfo), id.key);
      const emSize = bigintToBytes(id.key.n).length;
      const em = bigintToBytes(modPow(bytesToBigint(sig), gtE, gtN), emSize);
      const expectEm = Buffer.alloc(emSize);
      expectEm[0] = 0x00; expectEm[1] = 0x01;
      for (let i = 2; i < emSize - digestInfo.length - 1; i++) expectEm[i] = 0xff;
      expectEm[emSize - digestInfo.length - 1] = 0x00;
      digestInfo.copy(expectEm, emSize - digestInfo.length);
      if (Buffer.from(em).toString('hex') === expectEm.toString('hex')) ok(`${file} raw-RSA EM`);
      else bad(`${file} raw-RSA EM`, hexdiff(em, expectEm));

      // wrong password must throw
      if (password) {
        try {
          await parsePkcs12(bytes, password === 'secret123' ? 'wrongpass' : 'x');
          bad(`${file} wrong-password (no throw)`);
        } catch {
          ok(`${file} wrong-password rejected`);
        }
      }
    } catch (e) {
      bad(file, `${e.message} :: ${e.stack.split('\n')[1] || ''}`);
    }
  }
  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PKCS12/RSA CHECKS PASSED');
  if (failures) process.exit(1);
})();

function hexdiff(a, b) {
  return `\n  got      ${Buffer.from(a).toString('hex').slice(0, 120)}\n  expected ${b.toString('hex').slice(0, 120)}`;
}
