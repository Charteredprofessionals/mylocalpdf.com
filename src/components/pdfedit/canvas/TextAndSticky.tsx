'use client';

// TextAndSticky — renderers for 'text' and 'sticky' annotations, the OpenAcro
// locate-mode emerald paragraph-block overlays, the block hover highlight and
// the in-place line editor used by the edit-existing-text tool (B4 + Task 42).
// Extracted verbatim from PageCanvas.tsx.

import type { ReactNode, RefObject } from 'react';
import { store } from '@/state/store';
import { FONT_FAMILY_CSS, type AnyAnnotation, type StickyAnnotation, type TextAnnotation } from '@/state/types';
import type { TextBlock, TextLine } from '@/engine/textEdit';
import { placeCaretEnd, type AnnotationCtx } from './shared';

export function textView(ann: TextAnnotation, ctx: AnnotationCtx): ReactNode {
  const { zoom, editingId, setEditingId } = ctx;
  const isEditing = editingId === ann.id;
  return (
    <div
      className={`ann-text ${isEditing ? 'editing' : ''}`}
      style={{
        fontFamily: FONT_FAMILY_CSS[ann.fontFamily],
        fontSize: ann.fontSize * zoom,
        color: ann.color,
        fontWeight: ann.bold ? 700 : 400,
        fontStyle: ann.italic ? 'italic' : 'normal',
        textAlign: ann.align,
        minHeight: ann.fontSize * 1.35 * zoom,
        lineHeight: 1.25,
        transform: 'translateY(-15%)',
      }}
      contentEditable={isEditing}
      suppressContentEditableWarning
      ref={(el) => {
        if (el && isEditing && !el.dataset.focused) {
          el.dataset.focused = '1';
          // Seed the editable ONCE on entering edit mode. While editing the
          // div is UNCONTROLLED (children: null below) — React must never
          // render children into a live contentEditable, or every keystroke's
          // store update patches the text node and the browser resets the
          // caret to offset 0, so typed text comes out REVERSED (QA sweep
          // 2026-12-07: "ABC-123" → "321-CBA" in the new-Text draft editor).
          if (el.innerText !== ann.text) el.innerText = ann.text;
          el.focus();
          placeCaretEnd(el);
        }
        if (el && !isEditing) delete el.dataset.focused;
      }}
      onInput={(e) =>
        store.updateAnnotationLive(ann.id, {
          text: (e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, ''),
        } as Partial<AnyAnnotation>)
      }
      onBlur={(e) => {
        const text = (e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, '');
        setEditingId(null);
        if (!text.trim()) store.deleteAnnotation(ann.id);
        else store.commitAnnotationHistory();
      }}
      onKeyDown={(e) => {
        // Task 43: let Ctrl/Cmd+S through to the app handler (see editDraftEditor).
        const saveCombo = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
        if (!saveCombo) e.stopPropagation();
        if (e.key === 'Escape') (e.currentTarget as HTMLDivElement).blur();
      }}
    >
      {isEditing ? null : ann.text}
    </div>
  );
}

export function stickyView(ann: StickyAnnotation, ctx: AnnotationCtx): ReactNode {
  return ctx.editingId === ann.id ? (
    <textarea
      className="pe-scroll"
      defaultValue={ann.text}
      autoFocus
      onBlur={(e) => {
        const text = e.currentTarget.value;
        ctx.setEditingId(null);
        store.updateAnnotation(ann.id, { text } as Partial<AnyAnnotation>);
      }}
      onKeyDown={(e) => {
        // Task 43: let Ctrl/Cmd+S through to the app handler (see editDraftEditor).
        const saveCombo = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
        if (!saveCombo) e.stopPropagation();
        if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();
      }}
    />
  ) : (
    <div style={{ whiteSpace: 'pre-wrap', color: '#43330a', fontFamily: 'inherit' }}>
      {ann.text || <span style={{ opacity: 0.5 }}>Click to add note…</span>}
    </div>
  );
}

/**
 * OpenAcro locate mode (Task 42): one emerald dashed frame around every
 * semantic paragraph block (clause/paragraph/heading) — not one per line —
 * capped like the old per-line boxes so dense pages stay smooth.
 */
export function locateBlockBoxes(locateBlocks: TextBlock[], zoom: number): ReactNode {
  return locateBlocks.map((b, i) => (
    <div
      key={`block-${i}`}
      className="edittext-block-box"
      style={{
        left: b.rect.x * zoom,
        top: b.rect.y * zoom,
        width: b.rect.width * zoom,
        height: b.rect.height * zoom,
      }}
    />
  ));
}

/** Hover highlight over the whole paragraph block under the pointer. */
export function hoverBlockBox(hoverBlock: TextBlock | null, zoom: number): ReactNode {
  if (!hoverBlock) return null;
  return (
    <div
      className="edittext-block-hover"
      style={{
        left: hoverBlock.rect.x * zoom,
        top: hoverBlock.rect.y * zoom,
        width: hoverBlock.rect.width * zoom,
        height: hoverBlock.rect.height * zoom,
      }}
    />
  );
}

/**
 * The in-place contentEditable line editor overlaying the detected line.
 * Task 43: every keystroke mirrors the exact DOM string into currentTextRef
 * so a synchronous flush (click into the next line, tool switch, Ctrl+S)
 * commits the typed/deleted text even if this editor unmounts without blur.
 */
export function editDraftEditor(
  editDraft: { line: TextLine; color: string; background: string },
  zoom: number,
  commitTextEdit: (raw: string) => void,
  skipCommitRef: RefObject<boolean>,
  currentTextRef: RefObject<string | null>,
): ReactNode {
  return (
    <div
      className="edittext-editor"
      contentEditable
      suppressContentEditableWarning
      style={{
        left: editDraft.line.rect.x * zoom,
        top: editDraft.line.rect.y * zoom,
        minWidth: Math.max(30, editDraft.line.rect.width * zoom + 24),
        fontSize: editDraft.line.fontSize * zoom,
        lineHeight: `${editDraft.line.fontSize * zoom}px`,
        fontFamily: FONT_FAMILY_CSS[editDraft.line.fontFamily],
        fontWeight: editDraft.line.bold ? 700 : 400,
        fontStyle: editDraft.line.italic ? 'italic' : 'normal',
        color: editDraft.color,
        background: editDraft.background,
      }}
      ref={(el) => {
        if (el && !el.dataset.init) {
          el.dataset.init = '1';
          el.innerText = editDraft.line.text;
          currentTextRef.current = editDraft.line.text;
          el.focus();
          placeCaretEnd(el);
        }
      }}
      // Clicks INSIDE the editor must never reach the overlay pipeline: a
      // bubbling pointerdown would Step-0-flush (commit + close) the very
      // editor the user is clicking into to place the caret.
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => commitTextEdit((e.currentTarget as HTMLDivElement).innerText)}
      onInput={(e) => {
        currentTextRef.current = (e.currentTarget as HTMLDivElement).innerText;
        if (skipCommitRef.current) skipCommitRef.current = false;
      }}
      onKeyDown={(e) => {
        // Task 43: Ctrl/Cmd+S must reach the app's window handler (bubble
        // phase) so Save flushes this editor before the export snapshot —
        // every OTHER key stays stopped (undo/redo/delete shortcuts must
        // not fire while typing; Enter/Escape are handled right here).
        const saveCombo = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
        if (!saveCombo) e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.currentTarget as HTMLDivElement).blur();
        }
        if (e.key === 'Escape') {
          skipCommitRef.current = true;
          (e.currentTarget as HTMLDivElement).blur();
        }
      }}
    />
  );
}
