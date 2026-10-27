## ADR-004: PAdES digital signatures via WebCrypto/WASM
Context: v2.0 stores signatures as PNG images (B3) — no certificate, no cryptographic proof, no timestamp; worthless for eIDAS/ESIGN/UETA-bound enterprises.
Decision: Create src/engine/signatures.ts: import PKCS#12, build CMS/PKCS#7 via WebCrypto or a WASM crypto lib, embed /Sig annotation with timestamp + LTV; replace PNG-image signature path.
Alternatives: Keep image signatures (non-compliant); commercial signing SDK (cost/network).
Consequences: Signatures validate in Acrobat/Reader; supports smart-card/CAC later; core stays offline.
