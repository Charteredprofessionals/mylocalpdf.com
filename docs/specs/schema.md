# PdfEditor v3.0 — Data Model & Schema (Phase 1, Data Engineer)

> Client-side app: no server DB. "Schema" = the in-memory document model, persistence shape, and security/signature/audit records.

## 1. Core Document Model
```ts
interface PDFDocumentState {
  fileName: string;
  fileBytes: Uint8Array;            // original source bytes
  pdfDoc: PDFDocumentProxy;         // pdfjs proxy (not serialized)
  pages: PageInfo[];
  annotations: AnyAnnotation[];     // v2.0 model
  metadata: DocumentMetadata;
  security: DocumentSecurityOptions;
}

interface PageInfo {
  index: number;
  originalIndex: number;
  width: number;                    // un-rotated logical width
  height: number;
  rotation: 0 | 90 | 180 | 270;     // effective display rotation
  isBlank: boolean;
}
```

## 2. Annotation Model (extends v2.0)
`AnyAnnotation` union already covers: text, shape, drawing, stamp, symbol, image, signature, link, form, stickynote, whiteout, redact.
**v3.0 additions for B6 (full undo):**
- `TextEditAnnotation` — represents an actual content-stream text replacement (B4), distinct from overlay `text`.
- `AssetInsertion` — signature/image insertions tracked as first-class history entries (not just annotations) so undo removes the asset, not just the pixels.
- `FormValue` — AcroForm field values (B5) stored separately from drawn rectangles.

## 3. History Snapshot (fix B6)
```ts
interface HistorySnapshot {
  annotations: AnyAnnotation[];
  pages: PageInfo[];
  textEdits: TextEditAnnotation[];   // NEW
  formValues: FormValue[];            // NEW (B5)
  insertedAssets: AssetInsertion[];   // NEW
}
```
`historyManager.push/undo/redo` must snapshot ALL five fields; toolbar `canUndo/canRedo` derive reactively from the store (fixes B6 desync).

## 4. Persistence
### IndexedDB `pdfedito` (replaces fragile localStorage working state — B10)
- **store `workingState`**: `{ docId, bytes, annotations, textEdits, formValues, updatedAt }` — autosaved; recovered on launch.
- **store `keyStore`**: imported PAdES keys/certs, encrypted at rest via `crypto.subtle` (AES-GCM with a user passphrase-derived key).
- **store `auditLog`**: append-only `AuditEntry[]`.

### localStorage `pdfedito_recent_files` (LRU, guarded — B10)
```ts
type RecentFile = { name: string; lastOpened: number; sizeBytes?: number };
// Read: validate JSON, cap to 10, drop corrupt entries (no throw).
```

## 5. Security Model (fix B1/B2/B3)
```ts
interface DocumentSecurityOptions {
  userPassword?: string;
  ownerPassword?: string;
  encryption: 'AES-256';             // NEW: actually applied in exporter
  allowPrinting: boolean;
  allowCopying: boolean;
  allowModifying: boolean;
  compressionLevel: 'standard' | 'compact' | 'maximum';
}

interface RedactionRegion {
  pageIndex: number; x: number; y: number; width: number; height: number;
  removeText: boolean;   // strip text-showing ops in region (B2)
  removeImages: boolean; // strip image XObjects in region
  overlayText?: string;
}

interface PadesSignature {            // B3 (replaces image signature)
  cert: ArrayBuffer;                 // imported X.509/PKCS#12
  signedBy: string;
  signedAt: string;                  // ISO + timestamp token
  location?: string;
  reason?: string;
  cms: ArrayBuffer;                  // encoded CMS/PKCS#7 signature
  hash: string;                      // document hash
}
```

## 6. Audit Log (§5 compliance)
```ts
interface AuditEntry {
  ts: string;
  action: 'open' | 'edit' | 'redact' | 'sign' | 'export' | 'encrypt';
  target: string;                    // page/id
  hashBefore: string;
  hashAfter: string;
}
```

## 7. Forms Model (fix B5)
```ts
interface AcroFormField {
  name: string;
  fieldType: 'text' | 'checkbox' | 'radio' | 'dropdown';
  value: string | boolean;
  rect: { x: number; y: number; width: number; height: number };
  pageIndex: number;
  options?: string[];                // dropdown/radio
}
// Exported as real /AcroForm widget annotations (fillable + savable in any reader).
```

## 8. Bates Model (fix B9)
```ts
interface BatesNumberConfig {
  enabled: boolean; prefix: string; suffix: string;
  startNumber: number; minDigits: number; fontSize: number;
  color: string;
  position: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
  continuousAcrossDocs: boolean;     // NEW: running counter across a batch
  // Positioning MUST use effective (rotated) width/height (fix B9).
}
```
