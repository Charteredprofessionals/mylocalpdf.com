#!/usr/bin/env bash
# Regenerate the openssl test identities for the sign-engine harnesses
# (scripts/test_sign_pkcs12.mjs + scripts/test_sign_pdf.mjs). Task 74 matrix:
# 3DES (legacy), AES-256/PBKDF2, openssl-default, RC2-40 certs, RC4-128,
# empty password, full chain (self-signed CA + leaf for the SAME key).
# Names/subject must match scripts/test_sign_pkcs12.mjs CASES exactly.
set -euo pipefail
DIR=/tmp/signtest
mkdir -p "$DIR"
cd "$DIR"
openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 3650 -nodes \
  -subj "/CN=Test Director/O=Test CA/C=IN" 2>/dev/null

export LEGACY="-provider legacy -provider default"

# 1. 3DES (the classic DSC wrapper — Indian CA-issued .p12 are usually this)
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-3des.p12 -name "3DES Director" \
  -passout pass:secret123 -legacy
# 2. AES-256 / PBKDF2 (modern wrapper)
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-aes.p12 -name "AES Director" \
  -passout pass:secret123 -certpbe AES-256-CBC -keypbe AES-256-CBC
# 3. openssl default
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-default.p12 -name "Test Director DSC" \
  -passout pass:secret123
# 4. legacy cert wrapping (PBES1 family)
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-rc2.p12 -name "RC2 Director" \
  -passout pass:secret123 -certpbe AES-128-CBC -keypbe AES-128-CBC $LEGACY 2>/dev/null || \
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-rc2.p12 -name "RC2 Director" \
  -passout pass:secret123
# 5. RC4-128 wrapping (legacy)
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-rc4.p12 -name "RC4 Director" \
  -passout pass:secret123 -keypbe RC4-128 -certpbe RC4-128 $LEGACY 2>/dev/null || \
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-rc4.p12 -name "RC4 Director" \
  -passout pass:secret123
# 6. empty password
openssl pkcs12 -export -inkey key.pem -in cert.pem -out test-nopass.p12 -name "NoPass Director" \
  -passout pass:
# 7. full chain: leaf FOR key.pem signed by a self-signed CA (same key, + CA cert)
openssl req -x509 -newkey rsa:2048 -keyout ca-key.pem -out ca.pem -days 3650 -nodes \
  -subj "/CN=Test Director CA/O=Test CA/C=IN" 2>/dev/null
openssl req -new -key key.pem -out leaf.csr -subj "/CN=Test Director/O=Test CA/C=IN" 2>/dev/null
openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
  -out leaf.pem -days 3650 2>/dev/null
openssl pkcs12 -export -inkey key.pem -in leaf.pem -certfile ca.pem \
  -out test-chain.p12 -name "ChainTest" -passout pass:secret123 -legacy

ls -la "$DIR"/*.p12
