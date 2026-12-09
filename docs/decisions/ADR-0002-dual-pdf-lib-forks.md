---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code
---
# ADR-0002: Dual pdf-lib fork strategy (encryption isolation)

**Status**: Accepted
**Context**: pdf-lib 1.17.1 cannot write standard-security-handler encryption. The `@cantoo/pdf-lib` fork (^2.11.1) implements it. The app needs both crypto (Protect) and general byte rewriting (export).
**Decision**: General export uses `pdf-lib` (`src/engine/pdfExporter.ts`, 5 importing files). AES encryption/decryption uses `@cantoo/pdf-lib` exclusively, imported ONLY in `src/engine/protect.ts:7` (grep-verified single import site).
**Alternatives** (evidenced): standardize entirely on @cantoo fork — rejected for now: unverified behavioral parity across all export paths; bundling two forks is accepted cost.
**Consequences**: Two PDF libraries ship in the client bundle (tech-debt #7); byte behavior may differ subtly between protect-then-export paths; `scripts/audit-verify-encrypted-export.mjs` exists to verify encrypted output at byte level.
**Do not change unless**: a byte-level audit proves @cantoo parity for every export op in `pdfExporter.ts` — then consolidate to one fork and delete this boundary.
**Evidence**: `worklog.md` protect task; `src/engine/protect.ts:2-7` header comment ("Uses the @cantoo/pdf-lib fork which implements standard security handlers").
