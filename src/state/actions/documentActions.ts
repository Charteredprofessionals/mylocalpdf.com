// Document lifecycle actions — open/convert/create-blank/restore/legacy
// recovery. Extracted from store.ts (Task 30 store split, tech-debt #4).
// Bytes loading itself (openBytes) stays in the base facade (store.ts) because
// it is the pivot every entry point funnels into; these actions receive it
// through ctx like any other core capability.

import { logAction, logCrash } from '@/engine/audit';
// Task 51: routeForFileName comes from the constants-only convertRoute module —
// importing it from convert.ts used to pull pdf-lib (via convert.ts's engine
// chain) into the first-load bundle through the STORE itself. The converter
// itself is dynamic-imported at the only call site below.
import { routeForFileName } from '@/engine/convertRoute';
import { destroyPdfDoc, loadDocument, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import { invalidateImageAnalysis } from '@/engine/imageReplaceShared';
import { HistoryManager } from '@/engine/historyManager';
import { addRecentFile } from '@/engine/storage';
import { clearPendingAttachmentOp } from './attachmentActions';
import { normalizeAnnotations } from '../normalize';
import type { AppState, ModalId } from '../appState';
import type { PageInfo } from '../types';

export interface DocumentCtx {
  getState: () => {
    passwordGate: { fileName: string; bytes: Uint8Array; size: number } | null;
    pdfDoc: PdfDocumentProxy | null;
    modal: ModalId | null;
  };
  set: (patch: Partial<AppState>) => void;
  ready: Promise<void>;
  openBytes: (bytes: Uint8Array, fileName: string, size: number, password?: string) => Promise<void>;
  /** Task 93: EPUB open — routed from openFile like openBytes, defined on the
   *  base facade (dynamic-imports engine/epub + JSZip on first book). */
  openEpub: (file: File) => Promise<void>;
  toast: (message: string, kind?: import("../appState").ToastKind) => void;
  openModal: (modal: ModalId, linkTargetId?: string | null) => void;
  setHistory: (h: HistoryManager | null) => void;
  flushPersistNow: () => Promise<void>;
}

export function documentActions(ctx: DocumentCtx) {
  const { getState, set, ready, openBytes, openEpub, toast, openModal, setHistory, flushPersistNow } = ctx;
  const actions = {
    async openFile(file: File): Promise<void> {
      // Task 93: EPUB opens into the dedicated reader (no PDF conversion) —
      // checked before every other route so '.epub' never reaches the
      // converters (which cannot read it and would honestly fail).
      if (file.name.toLowerCase().endsWith('.epub')) {
        await openEpub(file);
        return;
      }
      // Non-PDF files route through the local conversion pipeline (images,
      // text family, Office/OpenDocument XML — see engine/convert.ts).
      const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
      if (!isPdf) {
        const route = routeForFileName(file.name);
        if (!route) {
          set({ pendingModal: null }); // quick-tool promise dies with the failed open
          toast(`${file.name}: this format cannot be converted in-browser — see the Supported formats list`);
          return;
        }
        try {
          const { convertFileToPdfBytes } = await import('@/engine/convert');
          const result = await convertFileToPdfBytes(file);
          await openBytes(result.bytes, result.name, result.bytes.length);
          logAction('convert-open', file.name, route);
          toast(`Converted to PDF — ${result.note}`);
        } catch (error) {
          set({ pendingModal: null });
          logCrash('convertOpen', error);
          toast(`Conversion failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        await openBytes(bytes, file.name, file.size);
      } catch (error) {
        if (error instanceof Error && error.name === 'PasswordException') {
          // Encrypted source — hand to the Unlock password gate (store the raw
          // bytes so we can retry with a password; pdf.js renders encrypted docs).
          set({ passwordGate: { fileName: file.name, bytes, size: file.size } });
          openModal('password');
          return;
        }
        logCrash('openFile', error);
        toast(`Could not open file: ${error instanceof Error ? error.message : 'unknown error'}`);
        set({ pendingModal: null }); // quick-tool promise dies with the failed open
        throw error;
      }
    },

    /** Welcome-screen quick tools: pick a file, then jump straight into the
     *  tool (compress/protect/split/…) once the document is loaded. The
     *  pending modal is consumed by openBytes on success — including the
     *  encrypted path, where it survives until the password gate clears —
     *  and cleared on every openFile failure branch above, so it can never
     *  fire on a later unrelated open. */
    async openFileThen(file: File, modal: ModalId): Promise<void> {
      set({ pendingModal: modal });
      await actions.openFile(file);
    },

    /** Unlock flow: open an encrypted document with the user-provided password. */
    async openWithPassword(password: string): Promise<boolean> {
      const gate = getState().passwordGate;
      if (!gate) return false;
      try {
        await openBytes(gate.bytes, gate.fileName, gate.size, password);
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === 'PasswordException') {
          toast('Wrong password — try again');
          return false;
        }
        logCrash('openWithPassword', error);
        toast('Could not open encrypted file');
        set({ passwordGate: null });
        return false;
      }
    },

    cancelPasswordGate() {
      // pendingModal cleared too: cancelling unlock also cancels the quick-tool jump
      set({ passwordGate: null, pendingModal: null });
    },

    async createBlank(): Promise<void> {
      await ready;
      // C-04/M-08: a blank document is a document swap — the previous file's
      // image-analysis cache and any stashed signature-gate op must not leak
      // into it (an open gate modal closes with the op).
      invalidateImageAnalysis();
      clearPendingAttachmentOp();
      try {
        const { createBlankPdf } = await import('@/engine/exportOps');
        const bytes = await createBlankPdf(1);
        const { pdfDoc, pages } = await loadDocument(bytes);
        const prevDoc = getState().pdfDoc;
        const prevModal = getState().modal;
        setHistory(new HistoryManager({ annotations: [], pages }));
        set({
          fileName: 'Untitled.pdf',
          fileBytes: bytes,
          pdfDoc,
          pages,
          annotations: [],
          currentPageIndex: 0,
          zoom: 1,
          docLoaded: true,
          activeSection: 'edit',
          canUndo: false,
          canRedo: false,
          selectedAnnotationId: null,
          // Task 93: document swap — reader + reflow close with the old file
          reflowOpen: false,
          epubDoc: null,
          epubChapter: 0,
          epubTocOpen: false,
          // Bug-Hunt B8 — same per-document reset as openBytes
          watermark: null,
          bates: null,
          headerFooter: null,
          recovery: null,
          modal: prevModal === 'sigwarning' ? null : prevModal,
          recentFiles: addRecentFile('Untitled.pdf', bytes.length),
        });
        // M-04: tear down the previous document's pdf.js proxy AFTER the swap
        destroyPdfDoc(prevDoc);
        toast('Blank document created');
      } catch (error) {
        logCrash('createBlank', error);
        toast('Could not create blank document');
      }
    },

    goHome() {
      set({ activeSection: 'home', selectedAnnotationId: null, propertiesOpen: false });
    },

    dismissRecovery() {
      set({ recovery: null });
    },

    async restoreSession(): Promise<void> {
      await ready;
      // C-04/M-08: a restored session is a document swap — stale image-analysis
      // cache entries and a stashed signature-gate op must not carry into it.
      invalidateImageAnalysis();
      clearPendingAttachmentOp();
      const { loadSession, clearSession } = await import('@/engine/storage');
      const session = await loadSession();
      if (!session) {
        set({ recovery: null });
        return;
      }
      try {
        const bytes = new Uint8Array(session.fileBytes);
        const { pdfDoc } = await loadDocument(bytes);
        const prevDoc = getState().pdfDoc;
        // Preserve session page sequence, rotations and blank insertions
        const restoredPages: PageInfo[] = session.pages.map((p, i) => ({ ...p, index: i }));
        // M-06: the legacy recovery path used to feed session.annotations
        // straight into state + HistoryManager — old-schema/tampered sessions
        // reached renderers/exporters unvalidated. Run the same trust boundary
        // as the persist-middleware path (store.ts rehydrateDocument) and
        // clamp the page index into the restored range (Math.min alone could
        // produce a negative index; empty pages would yield -1).
        const restoredAnnotations = normalizeAnnotations(session.annotations, restoredPages.length);
        setHistory(new HistoryManager({ annotations: restoredAnnotations, pages: restoredPages }));
        const restoredIndex = Number.isFinite(session.currentPageIndex) ? session.currentPageIndex : 0;
        set({
          fileName: session.fileName,
          fileBytes: bytes,
          pdfDoc,
          pages: restoredPages,
          annotations: restoredAnnotations,
          currentPageIndex: Math.max(0, Math.min(restoredPages.length - 1, restoredIndex)),
          zoom: Number.isFinite(session.zoom) ? session.zoom : 1,
          docLoaded: true,
          activeSection: 'view',
          recovery: null,
          canUndo: false,
          canRedo: false,
          selectedAnnotationId: null,
          propertiesOpen: false,
          // Task 93: a restored session is a PDF — the reader and reflow
          // column close with the swap (books are transient)
          reflowOpen: false,
          epubDoc: null,
          epubChapter: 0,
          epubTocOpen: false,
        });
        // M-04: tear down the previous document's pdf.js proxy AFTER the swap
        destroyPdfDoc(prevDoc);
        toast('Session restored');
      } catch (error) {
        // Password-protected autosave: loadDocument without a password throws
        // PasswordException. Previously this path DELETED the autosaved session
        // (data loss). Keep the session — the user can reopen the file with its
        // password and redo, or restore again.
        if (error instanceof Error && error.name === 'PasswordException') {
          toast('Saved session is password-protected — reopen the file with its password');
          set({ recovery: null });
          return;
        }
        logCrash('restoreSession', error);
        await clearSession();
        set({ recovery: null });
        toast('Session could not be restored');
      }
    },

    /** Legacy hook — the persist middleware now writes every change itself
     * (debounced + pagehide flush); this just collapses any pending write. */
    autosave() {
      void flushPersistNow();
    },

    /** Set the OCR language used for automatic conversion pre-passes. */
    setOcrLanguage(ocrLanguage: string) {
      set({ ocrLanguage });
    },
  };
  return actions;
}
