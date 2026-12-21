// Page/document-shape actions — rotation, reordering (audit B9 object-identity
// mapping), crop, undo/redo, protect configs, image replacements. Extracted
// from store.ts (Task 30 store split, tech-debt #4). Mutations flow through
// the injected core (set / commit / history accessors).

import { logAction } from '@/engine/audit';
import { cropFromMargins, effectiveDims } from '@/engine/geometry';
import { HistoryManager } from '@/engine/historyManager';
import { clearRenderCache, destroyPdfDoc, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { ImageReplacement } from '@/engine/imageReplace';
import { invalidateImageAnalysis, newReplacementId } from '@/engine/imageReplaceShared';
import { clearRecentFiles } from '@/engine/storage';
import { clearPendingAttachmentOp } from './attachmentActions';
import type { AppState } from '../appState';
import type {
  AnyAnnotation,
  BackgroundTask,
  BatesNumberConfig,
  CropRect,
  HeaderFooterConfig,
  PageInfo,
  Rotation,
  WatermarkConfig,
} from '../types';

export interface PageCtx {
  getState: () => Pick<
    AppState,
    | 'pages'
    | 'annotations'
    | 'currentPageIndex'
    | 'backgroundTask'
    | 'cropMarginsPreview'
    | 'imageReplacements'
    | 'fileName'
    | 'pdfDoc'
    | 'modal'
  >;
  set: (patch: Partial<AppState>) => void;
  commit: (
    annotations: AnyAnnotation[],
    pages: PageInfo[],
    patch?: Partial<AppState>,
    action?: string,
  ) => void;
  getHistory: () => HistoryManager | null;
  setHistory: (h: HistoryManager | null) => void;
  toast: (message: string, kind?: import("../appState").ToastKind) => void;
}

export function pageActions(ctx: PageCtx) {
  const { getState, set, commit, getHistory, setHistory, toast } = ctx;
  return {
    // ---- page operations ----

    rotatePage(pageIndex: number, dir: 'cw' | 'ccw') {
      const pages = getState().pages.map((p, i) => {
        if (i !== pageIndex) return p;
        const next = ((p.rotation + (dir === 'cw' ? 90 : 270)) % 360) as Rotation;
        return { ...p, rotation: next };
      });
      commit(getState().annotations, pages, undefined, 'rotate');
    },

    rotateAllPages(dir: 'cw' | 'ccw') {
      const pages = getState().pages.map((p) => ({
        ...p,
        rotation: ((p.rotation + (dir === 'cw' ? 90 : 270)) % 360) as Rotation,
      }));
      commit(getState().annotations, pages, undefined, 'rotateAll');
    },

    deletePage(pageIndex: number) {
      const s = getState();
      if (s.pages.length <= 1) {
        toast('Cannot delete the only page');
        return;
      }
      const pages = s.pages
        .filter((_, i) => i !== pageIndex)
        .map((p, i) => ({ ...p, index: i }));
      // annotations on removed page are dropped; others reindexed
      const annotations = s.annotations
        .filter((a) => a.pageIndex !== pageIndex)
        .map((a) => ({
          ...a,
          pageIndex: a.pageIndex > pageIndex ? a.pageIndex - 1 : a.pageIndex,
        }));
      commit(annotations, pages, {
        currentPageIndex: Math.min(s.currentPageIndex, pages.length - 1),
      }, 'deletePage');
      toast('Page deleted');
    },

    insertBlankPage(afterIndex: number) {
      const s = getState();
      const ref = s.pages[Math.min(afterIndex, s.pages.length - 1)];
      const blank: PageInfo = {
        index: 0,
        originalIndex: -1,
        width: ref?.width ?? 612,
        height: ref?.height ?? 792,
        rotation: 0,
        baseRotation: 0,
        isBlank: true,
      };
      const pages = [...s.pages];
      pages.splice(afterIndex + 1, 0, blank);
      const fixed = pages.map((p, i) => ({ ...p, index: i }));
      const annotations = s.annotations.map((a) =>
        a.pageIndex > afterIndex ? { ...a, pageIndex: a.pageIndex + 1 } : a,
      );
      commit(annotations, fixed, { currentPageIndex: afterIndex + 1 }, 'insertPage');
      toast('Blank page inserted');
    },

    reorderPages(from: number, to: number) {
      const s = getState();
      const n = s.pages.length;
      if (from === to || from < 0 || to < 0 || from >= n || to >= n) return;
      const pages = [...s.pages];
      const [moved] = pages.splice(from, 1);
      pages.splice(to, 0, moved);
      // R2 fix (audit bug B9): walk the positional permutation by OBJECT
      // IDENTITY. The previous remap matched pages by (originalIndex, isBlank),
      // which is ambiguous — blank pages all share originalIndex -1 and merged
      // documents can legitimately contain the same source page twice, so a
      // findIndex by those fields could attach annotations to the wrong page.
      // Splice moves the exact same object references, so identity is precise.
      const oldPos = new Map<PageInfo, number>();
      s.pages.forEach((p, i) => oldPos.set(p, i));
      const mapping = new Map<number, number>();
      pages.forEach((p, newIdx) => {
        const oldIdx = oldPos.get(p);
        if (oldIdx !== undefined && !mapping.has(oldIdx)) mapping.set(oldIdx, newIdx);
      });
      const fixed = pages.map((p, i) => ({ ...p, index: i }));
      const annotations = s.annotations.map((a) => ({
        ...a,
        pageIndex: mapping.get(a.pageIndex) ?? a.pageIndex,
      }));
      commit(annotations, fixed, { currentPageIndex: to }, 'reorder');
    },

    applyPages(newPages: PageInfo[], newAnnotations?: AnyAnnotation[]) {
      const s = getState();
      const fixed = newPages.map((p, i) => ({ ...p, index: i }));
      // Same B9-class fix as reorderPages: when the caller passes a PERMUTED
      // sequence of the current page objects (PageReorganizer), annotations must
      // follow their page by object identity — sequence-position attachment
      // would leave them on whatever content lands at their old index.
      let annotations = newAnnotations ?? s.annotations;
      if (!newAnnotations) {
        const oldPos = new Map<PageInfo, number>();
        s.pages.forEach((p, i) => oldPos.set(p, i));
        const mapping = new Map<number, number>();
        newPages.forEach((p, newIdx) => {
          const oldIdx = oldPos.get(p);
          if (oldIdx !== undefined && !mapping.has(oldIdx)) mapping.set(oldIdx, newIdx);
        });
        const isPermutation = mapping.size === s.pages.length;
        if (isPermutation) {
          annotations = s.annotations.map((a) => ({
            ...a,
            pageIndex: mapping.get(a.pageIndex) ?? a.pageIndex,
          }));
        }
      }
      commit(annotations, fixed, undefined, 'applyPages');
    },

    setPdfDoc(pdfDoc: PdfDocumentProxy) {
      clearRenderCache(); // backing document object changed — rasters are stale
      set({ pdfDoc });
    },

    /** Replace the whole document (merge result / image→pdf). History resets.
     *  `resetAnnotations` (Bug-Hunt B7): WHOLESALE swaps like Image→PDF must
     *  start annotation-free — the old code carried the previous document's
     *  boxes onto the new pages with an empty undo stack, so they silently
     *  shipped in the saved file. The merge path keeps them (deliberate). */
    replaceDocument(bytes: Uint8Array, pdfDoc: PdfDocumentProxy, pages: PageInfo[], fileName?: string, resetAnnotations = false) {
      const s = getState();
      const annotations = resetAnnotations ? [] : s.annotations;
      setHistory(new HistoryManager({ annotations, pages }));
      clearRenderCache(); // new backing document — rasters are stale
      // C-04: the image-analysis cache is per source document — without this,
      // Edit Image on doc B after doc A returned doc A's placements.
      invalidateImageAnalysis();
      // M-08: a stashed signature-gate op belongs to the OLD document — it
      // must never run against the rebuilt one, and an open gate modal
      // closes with it.
      clearPendingAttachmentOp();
      set({
        fileBytes: bytes,
        pdfDoc,
        pages,
        annotations,
        fileName: fileName ?? s.fileName,
        currentPageIndex: 0,
        canUndo: false,
        canRedo: false,
        selectedAnnotationId: null,
        propertiesOpen: false,
        // M-08: the rebuilt document has not been signature-scanned — reset
        // the gate to the same fresh-open state openBytes starts from.
        hasDigitalSignatures: false,
        signatureGateAck: false,
        modal: s.modal === 'sigwarning' ? null : s.modal,
      });
      // M-04: the previous proxy is unreferenced now — tear down its worker
      // and parsed data AFTER the swap (any in-flight render on it rejects,
      // which the render hook's cancel/epoch handling discards).
      destroyPdfDoc(s.pdfDoc);
      logAction('replace-doc', fileName ?? s.fileName, `${pages.length} pages`);
    },

    // ---- history ----

    undo() {
      const history = getHistory();
      if (!history) return;
      const snap = history.undo();
      if (!snap) return;
      set({
        annotations: snap.annotations,
        pages: snap.pages,
        // M-03: the restored page set may be smaller than the current one
        // (redo of a delete-last-page, then undo) — an unclamped index left
        // the viewport showing "Page 9 of 8" / nothing.
        currentPageIndex: Math.max(0, Math.min(snap.pages.length - 1, getState().currentPageIndex)),
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        selectedAnnotationId: null,
      });
      logAction('undo');
    },

    redo() {
      const history = getHistory();
      if (!history) return;
      const snap = history.redo();
      if (!snap) return;
      set({
        annotations: snap.annotations,
        pages: snap.pages,
        // M-03: same clamp — redoing a delete-last-page restores FEWER pages.
        currentPageIndex: Math.max(0, Math.min(snap.pages.length - 1, getState().currentPageIndex)),
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        selectedAnnotationId: null,
      });
      logAction('redo');
    },

    // ---- background tasks (OCR etc.) ----

    setBackgroundTask(task: BackgroundTask | null) {
      set({ backgroundTask: task });
    },

    setWatermark(watermark: WatermarkConfig | null) {
      set({ watermark });
      logAction('watermark', watermark ? watermark.text : 'off');
    },

    setBates(bates: BatesNumberConfig | null) {
      set({ bates });
      logAction('bates', bates ? 'on' : 'off');
    },

    setHeaderFooter(headerFooter: HeaderFooterConfig | null) {
      set({ headerFooter });
      logAction('headerfooter', headerFooter ? 'on' : 'off');
    },

    setFlattenForms(flattenForms: boolean) {
      set({ flattenForms });
    },

    setFlattenAnnotations(flattenAnnotations: boolean) {
      set({ flattenAnnotations });
      logAction('flatten-annotations', flattenAnnotations ? 'on' : 'off');
    },

    // ---- image XObject replacement (Task 26) ----

    addImageReplacement(rep: Omit<ImageReplacement, 'id'>): void {
      const id = newReplacementId();
      const cur = getState().imageReplacements;
      set({
        imageReplacements: [
          ...cur.filter((x) => !(x.pageIndex === rep.pageIndex && x.imageName === rep.imageName)),
          { ...rep, id },
        ],
      });
      logAction('image-replace', `p${rep.pageIndex}/${rep.imageName}`, rep.fileName);
    },

    removeImageReplacement(id: string): void {
      set({ imageReplacements: getState().imageReplacements.filter((x) => x.id !== id) });
      logAction('image-replace-reset', id);
    },

    selectImage(selectedImage: { pageIndex: number; imageName: string } | null): void {
      // opening the panel mirrors store.select() behavior for annotations
      set({ selectedImage, propertiesOpen: !!selectedImage });
    },

    // ---- crop ----

    setPageCrop(pageIndex: number, crop: CropRect | null) {
      const pages = getState().pages.map((p, i) => {
        if (i !== pageIndex) return p;
        const next = { ...p };
        if (crop) next.crop = crop;
        else delete next.crop;
        return next;
      });
      commit(getState().annotations, pages, undefined, 'crop');
    },

    setAllPagesCrop(crop: CropRect) {
      const pages = getState().pages.map((p) => {
        // clamp the same crop rect to each page's effective (rotated) bounds
        const effW = p.rotation === 90 || p.rotation === 270 ? p.height : p.width;
        const effH = p.rotation === 90 || p.rotation === 270 ? p.width : p.height;
        const x = Math.max(0, Math.min(crop.x, effW - 12));
        const y = Math.max(0, Math.min(crop.y, effH - 12));
        const width = Math.max(12, Math.min(crop.width, effW - x));
        const height = Math.max(12, Math.min(crop.height, effH - y));
        return { ...p, crop: { x, y, width, height } };
      });
      commit(getState().annotations, pages, undefined, 'cropAll');
    },

    /** Trim fixed margins off every targeted page's edges (Organize → Crop margins). */
    setCropMargins(
      margins: { top: number; bottom: number; left: number; right: number },
      scope: 'all' | 'odd' | 'even',
    ) {
      const s = getState();
      let applied = 0;
      let changed = false;
      const pages = s.pages.map((p, i) => {
        // 1-based display parity: "odd pages" = 1st, 3rd, … (index 0, 2, …)
        const want = scope === 'all' || (scope === 'odd' ? i % 2 === 0 : i % 2 === 1);
        if (!want) return p;
        applied++;
        const eff = effectiveDims(p.width, p.height, p.rotation);
        const crop = cropFromMargins(eff.width, eff.height, margins);
        const cur = p.crop;
        if (
          !cur ||
          cur.x !== crop.x ||
          cur.y !== crop.y ||
          cur.width !== crop.width ||
          cur.height !== crop.height
        ) {
          changed = true;
        }
        return { ...p, crop };
      });
      // M-09: a no-op must not consume an undo step ("even" scope on a 1-page
      // doc used to commit unchanged pages and toast "applied to 0 pages").
      if (applied === 0) {
        set({ cropMarginsPreview: null });
        toast('No pages match this scope — nothing to crop');
        return;
      }
      if (!changed) {
        set({ cropMarginsPreview: null });
        toast('Crop margins already match — nothing to change');
        return;
      }
      commit(s.annotations, pages, undefined, 'cropMargins');
      set({ cropMarginsPreview: null });
      toast(`Crop applied to ${applied} page${applied === 1 ? '' : 's'}`);
    },

    /** Live on-page preview of the pending margins crop (visual only). */
    setCropMarginsPreview(preview: { pageIndex: number; rect: CropRect } | null) {
      const cur = getState().cropMarginsPreview;
      if (cur === preview) return;
      if (
        cur &&
        preview &&
        cur.pageIndex === preview.pageIndex &&
        cur.rect.x === preview.rect.x &&
        cur.rect.y === preview.rect.y &&
        cur.rect.width === preview.rect.width &&
        cur.rect.height === preview.rect.height
      ) {
        return;
      }
      set({ cropMarginsPreview: preview });
    },

    clearAllCrops() {
      const pages = getState().pages.map((p) => {
        if (!p.crop) return p;
        const next = { ...p };
        delete next.crop;
        return next;
      });
      commit(getState().annotations, pages, undefined, 'cropReset');
      toast('Crops reset');
    },

    setSaving(saving: boolean) {
      set({ saving, ...(saving ? {} : { lastSavedAt: Date.now() }) });
    },

    updateBackgroundTaskProgress(id: string, progress: number) {
      const task = getState().backgroundTask;
      if (task?.id === id) {
        set({ backgroundTask: { ...task, progress } });
      }
    },

    clearRecent() {
      set({ recentFiles: clearRecentFiles() });
    },
  };
}
