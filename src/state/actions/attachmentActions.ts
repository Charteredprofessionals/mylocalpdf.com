// Attachment actions — document-level embedded files (Task 56). Follows the
// export-time-config pattern (watermark/bates/imageReplacements): mutations
// flow through set() + logAction (document-level state, not the annotation
// history — see ADR-009 for the undo scope rationale), and the full list is
// applied to the rebuilt PDF at Save (exportModifiedPdf → applyAttachmentsToDoc).
//
// Digital-signature gate: when the source document carries /ByteRange
// signatures, the FIRST attachment mutation opens the blocking 'sigwarning'
// modal; the pending operation is stashed and only runs on explicit
// confirmation (mutating a signed file invalidates its signatures).

import type { AppState } from '../appState';
import type { AttachmentRecord } from '@/engine/attachments';
// Helpers from ./attachmentMeta (pdf-lib-free) — importing them from
// attachments.ts used to drag the whole pdf-lib+pako graph into the
// first-load bundle via the static store graph (perf, 2026-12-10).
import {
  MAX_ATTACHMENT_BYTES,
  mimeOfSubtype,
  subtypeForName,
  uniquifyName,
} from '@/engine/attachmentMeta';
import { logAction } from '@/engine/audit';

export interface AttachmentCtx {
  getState: () => AppState;
  set: (patch: Partial<AppState>) => void;
  toast: (message: string, kind?: import("../appState").ToastKind) => void;
}

/** Op waiting for the signature-gate confirmation. */
let pendingAttachmentOp: (() => void) | null = null;

/** Discard a stashed signature-gate op (document switch — an op prepared for
 * one document must never apply to another). */
export function clearPendingAttachmentOp(): void {
  pendingAttachmentOp = null;
}

/** Bug-Hunt M-02 — hydration is ADDITIVE: the 0.5–2 s source parse must never
 * drop an attachment the user added while it ran (the old code reset the whole
 * list with `set({ attachments: records })`). Anything already in the list
 * wins; hydrated source records are appended unless they duplicate an existing
 * record — by id, or by name+size (case-insensitive, matching uniquifyName's
 * spirit). */
function mergeHydratedRecords(
  current: AttachmentRecord[],
  records: AttachmentRecord[],
): AttachmentRecord[] {
  if (records.length === 0) return current;
  const takenIds = new Set(current.map((a) => a.id));
  const takenKeys = new Set(current.map((a) => `${a.name.toLowerCase()}|${a.size}`));
  const additions = records.filter(
    (r) => !takenIds.has(r.id) && !takenKeys.has(`${r.name.toLowerCase()}|${r.size}`),
  );
  return additions.length ? [...current, ...additions] : current;
}

export function attachmentActions(ctx: AttachmentCtx) {
  const { getState, set, toast } = ctx;

  /** Signature gate: run op immediately, or block through the warning modal. */
  function guardSignature(op: () => void): void {
    const s = getState();
    if (!s.hasDigitalSignatures || s.signatureGateAck) {
      op();
      return;
    }
    pendingAttachmentOp = op;
    set({ modal: 'sigwarning' });
  }

  return {
    /** Hydrate source-document attachments after load (called from openBytes). */
    hydrateAttachments(records: AttachmentRecord[], hasSignatures: boolean): void {
      // M-02: additive — never drop records already present (same merge rule
      // as the async loadSourceAttachments path below).
      set({
        attachments: mergeHydratedRecords(getState().attachments, records),
        hasDigitalSignatures: hasSignatures,
        signatureGateAck: false,
        attachmentsOpenOnLaunch: false,
        attachmentsDrawerOpen: false,
      });
      if (records.length > 0) {
        logAction('attachments-hydrate', getState().fileName, `${records.length} embedded`);
      }
      if (hasSignatures) {
        logAction('signatures-detected', getState().fileName, '/ByteRange');
      }
    },

    /** Parse source bytes → hydrate. Fire-and-forget helper for openBytes. */
    async loadSourceAttachments(bytes: Uint8Array): Promise<void> {
      try {
        const { PDFDocument } = await import('pdf-lib');
        const { parseSourceAttachments, hasDigitalSignatures } = await import(
          '@/engine/attachments'
        );
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        // Bug-Hunt A4 — a password-opened document's embedded files are still
        // ciphertext to plain pdf-lib: hydration listed mojibake names and
        // "Download" silently wrote garbage. Encrypted sources keep the drawer
        // empty (same honesty as the exporter's assertNotEncrypted guard).
        if (doc.isEncrypted) {
          if (getState().fileBytes !== bytes) return;
          // M-02: the user may have added attachments during the parse — an
          // encrypted source contributes no records, so only the gate flags
          // reset; the list itself is left untouched.
          set({
            hasDigitalSignatures: false,
            signatureGateAck: false,
            attachmentsOpenOnLaunch: false,
            attachmentsDrawerOpen: false,
          });
          return;
        }
        // Doc-switch guard: the user may have opened another file meanwhile.
        if (getState().fileBytes !== bytes) return;
        const parsed = await parseSourceAttachments(doc);
        if (getState().fileBytes !== bytes) return;
        const records: AttachmentRecord[] = parsed.map((r, i) => ({
          id: `src-${i}`,
          name: r.name,
          size: r.size,
          subtype: r.subtype,
          description: r.description ?? '',
          modified: r.modified ?? Date.now(),
          origin: 'source' as const,
          bytes: r.bytes,
          streamFilter: r.streamFilter ?? null,
        }));
        const hasSignatures = hasDigitalSignatures(doc);
        if (getState().fileBytes !== bytes) return; // re-check after async parse
        set({
          // M-02: merge, don't overwrite — the list was reset to [] at open and
          // may have gained user-added records during this 0.5–2 s parse.
          attachments: mergeHydratedRecords(getState().attachments, records),
          hasDigitalSignatures: hasSignatures,
          signatureGateAck: false,
          attachmentsOpenOnLaunch: false,
          attachmentsDrawerOpen: false,
        });
        if (records.length > 0) {
          logAction('attachments-hydrate', getState().fileName, `${records.length} embedded`);
        }
        if (hasSignatures) {
          logAction('signatures-detected', getState().fileName, '/ByteRange');
        }
      } catch (error) {
        // Attachment hydration must never block or break document open.
        logAction(
          'attachments-parse-error',
          getState().fileName,
          error instanceof Error ? error.message : String(error),
        );
      }
    },

    /** Add an in-session attachment from a picked/dropped File. */
    async addAttachment(file: File): Promise<void> {
      guardSignature(() => {
        void (async () => {
          if (file.size > MAX_ATTACHMENT_BYTES) {
            toast(`Attachment too large (max ${Math.floor(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB)`);
            return;
          }
          const bytes = new Uint8Array(await file.arrayBuffer());
          const cur = getState().attachments;
          const name = uniquifyName(file.name, new Set(cur.map((a) => a.name.toLowerCase())));
          const rec: AttachmentRecord = {
            id: `att-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
            name,
            size: bytes.length,
            subtype: subtypeForName(name),
            description: '',
            modified: Number.isFinite(file.lastModified) ? file.lastModified : Date.now(),
            origin: 'added',
            bytes,
            streamFilter: null,
          };
          set({ attachments: [...cur, rec] });
          logAction('attachment-add', getState().fileName, `${name} (${bytes.length} B)`);
          if (name !== file.name) toast(`Renamed to ${name} — attachment names must be unique`);
        })();
      });
    },

    deleteAttachment(id: string): void {
      guardSignature(() => {
        const rec = getState().attachments.find((a) => a.id === id);
        if (!rec) return;
        set({ attachments: getState().attachments.filter((a) => a.id !== id) });
        logAction('attachment-delete', getState().fileName, rec.name);
        toast(`Attachment deleted: ${rec.name}`);
      });
    },

    /** Rename (Save-as semantics: bytes + metadata untouched, tree key changes). */
    renameAttachment(id: string, newName: string): void {
      guardSignature(() => {
        const name = newName.trim();
        if (!name) return;
        const cur = getState().attachments;
        const rec = cur.find((a) => a.id === id);
        if (!rec || rec.name === name) return;
        const taken = new Set(cur.filter((a) => a.id !== id).map((a) => a.name.toLowerCase()));
        const finalName = uniquifyName(name, taken);
        set({
          attachments: cur.map((a) =>
            a.id === id
              ? { ...a, name: finalName, subtype: a.origin === 'added' ? subtypeForName(finalName) : a.subtype }
              : a,
          ),
        });
        logAction('attachment-rename', getState().fileName, `${rec.name} → ${finalName}`);
      });
    },

    updateAttachmentDescription(id: string, description: string): void {
      guardSignature(() => {
        const cur = getState().attachments;
        const rec = cur.find((a) => a.id === id);
        if (!rec || rec.description === description) return;
        set({ attachments: cur.map((a) => (a.id === id ? { ...a, description } : a)) });
        logAction('attachment-desc', getState().fileName, rec.name);
      });
    },

    setAttachmentsOpenOnLaunch(open: boolean): void {
      guardSignature(() => {
        set({ attachmentsOpenOnLaunch: open });
        logAction('attachment-openonlaunch', getState().fileName, open ? 'on' : 'off');
      });
    },

    /** Download one attachment to the user's device (data export, not a save). */
    extractAttachment(id: string): void {
      const rec = getState().attachments.find((a) => a.id === id);
      if (!rec) return;
      void import('@/engine/storage').then(({ triggerAutoDownload }) => {
        triggerAutoDownload(rec.name, rec.bytes as unknown as BlobPart, mimeOfSubtype(rec.subtype));
        logAction('attachment-extract', getState().fileName, rec.name);
        toast(`Downloading ${rec.name}`);
      });
    },

    toggleAttachmentsDrawer(open?: boolean): void {
      const next = open ?? !getState().attachmentsDrawerOpen;
      set({ attachmentsDrawerOpen: next });
    },

    /** Signature-gate modal resolution. */
    confirmSignatureGate(): void {
      const op = pendingAttachmentOp;
      pendingAttachmentOp = null;
      set({ signatureGateAck: true, modal: null });
      logAction('signature-gate-ack', getState().fileName, 'attachment mutation allowed');
      op?.();
    },

    cancelSignatureGate(): void {
      pendingAttachmentOp = null;
      set({ modal: null });
      logAction('signature-gate-cancel', getState().fileName);
    },
  };
}
