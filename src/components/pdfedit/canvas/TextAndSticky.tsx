'use client';

// TextAndSticky — renderers for 'text' and 'sticky' annotations, the Sejda
// locate-mode dashed line overlays, the hover highlight and the in-place
// line editor used by the edit-existing-text tool (B4). Extracted verbatim
// from PageCanvas.tsx.

import type { ReactNode, RefObject } from 'react';
import { store } from '@/state/store';
import { FONT_FAMILY_CSS, type AnyAnnotation, type StickyAnnotation, type TextAnnotation } from '@/state/types';
import type { TextLine } from '@/engine/textEdit';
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
        if (e.key === 'Escape') (e.currentTarget as HTMLDivElement).blur();
        e.stopPropagation();
      }}
    >
      {ann.text}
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
        if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();
        e.stopPropagation();
      }}
    />
  ) : (
    <div style={{ whiteSpace: 'pre-wrap', color: '#43330a', fontFamily: 'inherit' }}>
      {ann.text || <span style={{ opacity: 0.5 }}>Click to add note…</span>}
    </div>
  );
}

/** Dashed locate-mode outlines for every detected text line (capped). */
export function locateLineBoxes(locateLines: TextLine[], zoom: number): ReactNode {
  return locateLines.map((ln, i) => (
    <div
      key={`locate-${i}`}
      className="edittext-locate"
      style={{
        left: ln.rect.x * zoom,
        top: ln.rect.y * zoom,
        width: ln.rect.width * zoom,
        height: ln.rect.height * zoom,
      }}
    />
  ));
}

/** Hover highlight over the text line under the pointer. */
export function hoverLineBox(hoverLine: TextLine | null, zoom: number): ReactNode {
  if (!hoverLine) return null;
  return (
    <div
      className="edittext-hover"
      style={{
        left: hoverLine.rect.x * zoom,
        top: hoverLine.rect.y * zoom,
        width: hoverLine.rect.width * zoom,
        height: hoverLine.rect.height * zoom,
      }}
    />
  );
}

/** The in-place contentEditable line editor overlaying the detected line. */
export function editDraftEditor(
  editDraft: { line: TextLine; color: string; background: string },
  zoom: number,
  commitTextEdit: (raw: string) => void,
  skipCommitRef: RefObject<boolean>,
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
          el.focus();
          placeCaretEnd(el);
        }
      }}
      onBlur={(e) => commitTextEdit((e.currentTarget as HTMLDivElement).innerText)}
      onInput={() => {
        if (skipCommitRef.current) skipCommitRef.current = false;
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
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
