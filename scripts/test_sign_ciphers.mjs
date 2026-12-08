// Cipher verification harness (Task 74): cross-checks src/engine/sign/ciphers.ts
// against openssl reference vectors and the RFC 2268 official RC2 test vectors.
// Compile step: npx tsc src/engine/sign/ciphers.ts --outDir /tmp/signtest --module commonjs --target es2020
import { desEde3Cbc, rc2Cbc, rc4 } from '/tmp/signtest/ciphers.js';

let failures = 0;
const hex = (b) => Buffer.from(b).toString('hex');
const fromHex = (s) => new Uint8Array(Buffer.from(s.replace(/\s+/g, ''), 'hex'));

function check(name, actual, expected) {
  const expHex = typeof expected === 'string' ? expected.replace(/\s+/g, '') : hex(expected);
  const ok = hex(actual) === expHex;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}\n  got      ${hex(actual)}\n  expected ${expHex}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

const key24 = fromHex('000102030405060708090a0b0c0d0e0f1011121314151617');
const iv8 = fromHex('0102030405060708');
const pt16 = fromHex('0102030405060708090a0b0c0d0e0f' + '01'); // openssl padded 15B plaintext with PKCS#7 (1x01)

// openssl: printf pt15 | openssl enc -des-ede3-cbc -K <key24> -iv <iv8>
const des3Ct = '894bc3085426a4419d11f7d22f4ad431';
check('3DES-CBC encrypt (openssl ref)', desEde3Cbc(pt16, key24, iv8, false), des3Ct);
check('3DES-CBC decrypt (openssl ref)', desEde3Cbc(fromHex(des3Ct), key24, iv8, true), pt16);

// openssl: printf pt15 | openssl enc -rc2-cbc -provider legacy -provider default -K <key16> -iv <iv8>
const key16 = fromHex('000102030405060708090a0b0c0d0e0f');
const rc2Ct = '9c4bfe6dfe739c2bc270bd69ed790472';
check('RC2-CBC 128 encrypt (openssl ref)', rc2Cbc(pt16, key16, iv8, 128, false), rc2Ct);
check('RC2-CBC 128 decrypt (openssl ref)', rc2Cbc(fromHex(rc2Ct), key16, iv8, 128, true), pt16);

// openssl: printf pt15 | openssl enc -rc4 -provider legacy -provider default -K <key16>
check('RC4 (openssl ref)', rc4(fromHex('0102030405060708090a0b0c0d0e0f'), key16), 'e89e43fd42e41ec40fd19cca03d325');

// RFC 2268 §5 official RC2 ECB test vectors (single blocks)
const rc2Vec = (keyHex, t1, ptHex, ctHex) => {
  const K = rc2Cbc(fromHex(ptHex), fromHex(keyHex), fromHex('0000000000000000'), t1, false);
  check(`RC2 RFC2268 T1=${t1} key=${keyHex.slice(0, 16)}…`, K.subarray(0, 8), ctHex);
  const back = rc2Cbc(K.subarray(0, 8), fromHex(keyHex), fromHex('0000000000000000'), t1, true);
  check(`RC2 RFC2268 T1=${t1} decrypt`, back, ptHex);
};
rc2Vec('0000000000000000', 63, '0000000000000000', 'ebb773f993278eff');
rc2Vec('ffffffffffffffff', 64, 'ffffffffffffffff', '278b27e42e2f0d49');
rc2Vec('3000000000000000', 64, '1000000000000001', '30649edf9be7d2c2');
rc2Vec('88', 64, '0000000000000000', '61a8a244adacccf0');
rc2Vec('88bca90e90875a', 64, '0000000000000000', '6ccf4308974c267f');
rc2Vec('88bca90e90875a7f0f79c384627bafb2', 64, '0000000000000000', '1a807d272bbe5db1');
rc2Vec('88bca90e90875a7f0f79c384627bafb2', 128, '0000000000000000', '2269552ab0f85ca6');
rc2Vec('88bca90e90875a7f0f79c384627bafb216f80a6f85920584c42fceb0be255daf1e', 129, '0000000000000000', '5b78d3a43dfff1f1');

// multi-block 3DES round-trip (5 blocks) — catches CBC chaining bugs
const rtKey = new Uint8Array(24).map((_, i) => (i * 7 + 3) & 0xff);
const rtIv = new Uint8Array(8).map((_, i) => (i * 31) & 0xff);
const rtPt = new Uint8Array(40).map((_, i) => (i * 13 + 5) & 0xff);
const rtCt = desEde3Cbc(rtPt, rtKey, rtIv, false);
check('3DES-CBC 5-block round-trip', desEde3Cbc(rtCt, rtKey, rtIv, true), rtPt);

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL CIPHER CHECKS PASSED');
if (failures) process.exit(1);
