# Data Model & State Schema

## In-Memory Document State (`DocumentState`) [FACT: `src/state/types.ts`]

- `fileName`: string
- `fileBytes`: Uint8Array | null
- `pages`: PageInfo[]
- `annotations`: AnyAnnotation[]
- `textEdits`: TextEdit[]
- `formValues`: Record<string, FormValue>
- `insertedAssets`: InsertedAsset[]
- `metadata`: Record<string, unknown>

## History Snapshot Model (`HistorySnapshot`) [FACT: `src/state/types.ts`]

Captures the 5 core undoable state fields:
1. `annotations`: AnyAnnotation[]
2. `pages`: PageInfo[]
3. `textEdits`: TextEdit[]
4. `formValues`: Record<string, FormValue>
5. `insertedAssets`: InsertedAsset[]
