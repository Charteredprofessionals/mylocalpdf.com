---
last-verified: 2026-12-05
commit-sha: acb5a36d41a1cf2a11de4afb13db61a6f10455a6
source-of-truth: Code
---
# ADR-0008: Browser-local persistence (IndexedDB autosave + localStorage prefs)

**Status**: Accepted
**Context**: Long editing sessions must survive accidental reloads; recents and prefs need persistence; all storage must remain local (ADR-0001).
**Decision**: Autosave/recovery blob lives in IndexedDB db `pdfedito`, store `workingState` (`src/engine/storage.ts`), accessed lazily from the store (`src/state/store.ts:274,493`). Recents are a validated, capped (10), never-throwing LRU in `localStorage['pdfedito_recent_files']`. Discrete prefs use plain keys: `pdfedit.scanNotice.dismissed` (`ScannedNotice.tsx:15`), theme/prefs keys (see data-model.md table).
**Alternatives** (evidenced): localStorage for everything — rejected for large blobs (session bytes); server sync — violates ADR-0001.
**Consequences**: Single-slot `workingState` is last-writer-wins across tabs (open-questions #7); schema evolution requires `DB_VERSION` bump + migration; storage code is defensive (never throws on quota/private-mode).
**Do not change unless**: adding multi-session support (then design versioned slots, not key renames — localStorage keys are unversioned and renames are destructive).
**Evidence**: `src/engine/storage.ts:2-3` header comment, `ERROR_CODES.STORAGE_FAILED` usage, `store.ts` lazy imports.
