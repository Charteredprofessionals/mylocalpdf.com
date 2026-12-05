// Annotation actions — add/update/erase/reorder of the annotation list.
// Extracted from store.ts (Task 30 store split, tech-debt #4). All mutations
// flow through the injected core (set / commit / uid) so history and the
// persist middleware see exactly one change path. `ctx` carries the store
// core; nothing here reaches into module globals.

import { eraseInkPass } from '@/engine/ink';
import type { AppState, NewAnnotation } from '../appState';
import type { AnyAnnotation, PageInfo } from '../types';

export interface AnnotationCtx {
  getState: () => { annotations: AnyAnnotation[]; pages: PageInfo[] };
  set: (patch: Partial<AppState>) => void;
  commit: (
    annotations: AnyAnnotation[],
    pages: PageInfo[],
    patch?: Partial<AppState>,
    action?: string,
  ) => void;
  uid: () => string;
}

export function annotationActions(ctx: AnnotationCtx) {
  const { getState, set, commit, uid } = ctx;
  return {
    addAnnotation(ann: NewAnnotation<AnyAnnotation>): AnyAnnotation {
      const full = { ...ann, id: ann.id ?? uid() } as AnyAnnotation;
      commit([...getState().annotations, full], getState().pages, { selectedAnnotationId: full.id });
      return full;
    },

    /** Atomic multi-insert (e.g. edit-text = whiteout + replacement, one undo step). */
    addAnnotations(list: Array<NewAnnotation<AnyAnnotation>>): AnyAnnotation[] {
      if (!list.length) return [];
      const fulls = list.map((ann) => ({ ...ann, id: ann.id ?? uid() })) as AnyAnnotation[];
      commit([...getState().annotations, ...fulls], getState().pages, {
        selectedAnnotationId: fulls[fulls.length - 1].id,
      });
      return fulls;
    },

    /**
     * Atomic remove+insert in ONE history step (Task 41). Re-editing an
     * already-edited text line used to STACK a second whiteout+text pair over
     * the first — double-printed text in the editor and in the burned export.
     * The Edit-Text commit now swaps the stale pair for the new one with a
     * single undo step that restores the pre-edit state exactly.
     */
    replaceAnnotations(
      removeIds: string[],
      addList: Array<NewAnnotation<AnyAnnotation>>,
    ): AnyAnnotation[] {
      const remove = new Set(removeIds);
      const fulls = addList.map((ann) => ({ ...ann, id: ann.id ?? uid() })) as AnyAnnotation[];
      commit(
        [...getState().annotations.filter((a) => !remove.has(a.id)), ...fulls],
        getState().pages,
        fulls.length ? { selectedAnnotationId: fulls[fulls.length - 1].id } : {},
      );
      return fulls;
    },

    /** Live update without history (drag move / resize in progress). */
    updateAnnotationLive(id: string, patch: Partial<AnyAnnotation> | Record<string, unknown>) {
      set({
        annotations: getState().annotations.map((a) =>
          a.id === id ? ({ ...a, ...patch } as AnyAnnotation) : a,
        ),
      });
    },

    /**
     * Eraser gesture (live, no history): run one erase pass with the eraser path
     * so far over the page's ink strokes. Fully-hit strokes are removed,
     * partially-hit strokes split into their surviving runs — all in ONE state
     * update so the canvas never shows a torn intermediate. The gesture ends
     * with commitAnnotationHistory() (single undo step).
     * Returns the number of strokes touched by this pass.
     */
    eraseInkLive(pageIndex: number, path: Array<{ x: number; y: number }>, radius: number): number {
      const s = getState();
      const strokes = s.annotations.filter(
        (a): a is Extract<AnyAnnotation, { type: 'draw' }> =>
          a.type === 'draw' && a.pageIndex === pageIndex,
      );
      if (!strokes.length || path.length === 0) return 0;
      const result = eraseInkPass<Extract<AnyAnnotation, { type: 'draw' }>>(strokes, path, radius);
      if (result.erasedCount === 0) return 0;
      const removed = new Set(result.removedIds);
      const additions: AnyAnnotation[] = result.added.map((run) => ({
        ...run,
        id: uid(),
      }));
      set({
        annotations: [
          ...s.annotations.filter((a) => !removed.has(a.id)),
          ...additions,
        ],
      });
      return result.erasedCount;
    },

    /** Commit after live interaction ends — pushes one history entry. */
    commitAnnotationHistory() {
      commit(getState().annotations, getState().pages);
    },

    updateAnnotation(id: string, patch: Partial<AnyAnnotation> | Record<string, unknown>) {
      commit(
        getState().annotations.map((a) =>
          a.id === id ? ({ ...a, ...patch } as AnyAnnotation) : a,
        ),
        getState().pages,
      );
    },

    deleteAnnotation(id: string) {
      commit(
        getState().annotations.filter((a) => a.id !== id),
        getState().pages,
        { selectedAnnotationId: null, propertiesOpen: false },
        'delete',
      );
    },

    duplicateAnnotation(id: string): AnyAnnotation | null {
      const s = getState();
      const src = s.annotations.find((a) => a.id === id);
      if (!src) return null;
      const copy = { ...JSON.parse(JSON.stringify(src)), id: uid(), x: src.x + 12, y: src.y + 12 };
      commit([...s.annotations, copy], s.pages, { selectedAnnotationId: copy.id }, 'duplicate');
      return copy;
    },

    bringToFront(id: string) {
      const s = getState();
      const ann = s.annotations.find((a) => a.id === id);
      if (!ann) return;
      // M-09: already frontmost — re-appending would push an identical
      // snapshot as a fresh undo step. Bail before the commit.
      if (s.annotations[s.annotations.length - 1] === ann) return;
      commit(
        [...s.annotations.filter((a) => a.id !== id), ann],
        s.pages,
        undefined,
        'bringToFront',
      );
    },
  };
}
