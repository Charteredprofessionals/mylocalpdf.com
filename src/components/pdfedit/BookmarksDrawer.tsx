'use client';

// BookmarksDrawer — slide-in outline editor (Task 91). Clones the
// AttachmentsDrawer shell geometry (fixed right overlay, ESC/overlay close,
// focus-trapped key handling) but edits the document's bookmark list: jump,
// add, rename, indent/outdent (max 4 levels), move, delete. The list is
// written into the PDF as an ISO 32000-1 §12.3.3 /Outlines tree by the export
// core on Save PDF.

import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  ChevronRight,
  Indent,
  Outdent,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import type { BookmarkItem } from '@/engine/bookmarks';

const LEVEL_INDENT_PX = 16;

function BookmarkRow({
  item,
  index,
  total,
  onRename,
}: {
  item: BookmarkItem;
  index: number;
  total: number;
  onRename: (id: string, title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.title);

  const commit = () => {
    setEditing(false);
    const title = draft.trim();
    if (title && title !== item.title) onRename(item.id, title);
    else setDraft(item.title);
  };

  return (
    <li
      className="bm-row"
      data-testid="bm-row"
      style={{ marginLeft: item.level * LEVEL_INDENT_PX }}
    >
      {item.level > 0 && <ChevronRight size={12} className="bm-fork" aria-hidden="true" />}
      {editing ? (
        <input
          className="bm-rename-input"
          value={draft}
          autoFocus
          maxLength={200}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setDraft(item.title);
              setEditing(false);
            }
          }}
          onBlur={commit}
          aria-label="Bookmark title"
        />
      ) : (
        <button
          className="bm-title"
          title={`Jump to page ${item.pageIndex + 1}`}
          onClick={() => {
            store.setCurrentPage(item.pageIndex);
            store.toggleBookmarksDrawer();
          }}
        >
          <span className="bm-name">{item.title || '(untitled)'}</span>
          <span className="bm-page">p. {item.pageIndex + 1}</span>
        </button>
      )}
      <span className="bm-actions">
        <button
          className="mini-btn"
          title="Edit title"
          aria-label={`Rename bookmark ${item.title}`}
          onClick={() => {
            setDraft(item.title);
            setEditing(true);
          }}
        >
          <Pencil size={12} />
        </button>
        <button
          className="mini-btn"
          title="Indent (nest under the bookmark above)"
          aria-label={`Indent bookmark ${item.title}`}
          onClick={() => store.indentBookmark(item.id)}
        >
          <Indent size={12} />
        </button>
        <button
          className="mini-btn"
          title="Outdent"
          aria-label={`Outdent bookmark ${item.title}`}
          onClick={() => store.outdentBookmark(item.id)}
        >
          <Outdent size={12} />
        </button>
        <button
          className="mini-btn"
          title="Move up"
          aria-label={`Move bookmark ${item.title} up`}
          disabled={index === 0}
          onClick={() => store.moveBookmark(item.id, -1)}
        >
          <ArrowUp size={12} />
        </button>
        <button
          className="mini-btn"
          title="Move down"
          aria-label={`Move bookmark ${item.title} down`}
          disabled={index === total - 1}
          onClick={() => store.moveBookmark(item.id, 1)}
        >
          <ArrowDown size={12} />
        </button>
        <button
          className="mini-btn"
          title="Delete bookmark"
          aria-label={`Delete bookmark ${item.title}`}
          onClick={() => store.deleteBookmark(item.id)}
        >
          <Trash2 size={12} />
        </button>
      </span>
    </li>
  );
}

export function BookmarksDrawer() {
  const { bookmarksOpen, bookmarks, docLoaded } = useAppStore();
  const drawerRef = useRef<HTMLDivElement>(null);
  const close = () => store.toggleBookmarksDrawer();

  // ESC closes; Tab stays inside the drawer (same discipline as the
  // attachments drawer shell)
  useEffect(() => {
    if (!bookmarksOpen) return;
    const drawer = drawerRef.current;
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const focusables = Array.from(
          drawer.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (!focusables.length) return;
        const ae = document.activeElement;
        if (!(ae instanceof HTMLElement) || !drawer.contains(ae)) {
          e.preventDefault();
          focusables[0].focus();
          return;
        }
        const firstEl = focusables[0];
        const lastEl = focusables[focusables.length - 1];
        if (e.shiftKey && ae === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && ae === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onDocKey);
    drawer.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onDocKey);
      drawer.removeEventListener('keydown', onKey);
    };
  }, [bookmarksOpen]);

  if (!bookmarksOpen || !docLoaded) return null;

  const rename = (id: string, title: string) => store.updateBookmark(id, { title });

  return (
    <div
      className="bm-drawer att-drawer"
      ref={drawerRef}
      role="dialog"
      aria-label="Bookmarks"
      data-testid="bookmarks-drawer"
    >
      <div className="att-head">
        <h3>
          <BookMarked size={14} /> Bookmarks
          <span className="att-count" data-testid="bm-count">
            {bookmarks.length} item{bookmarks.length === 1 ? '' : 's'}
          </span>
        </h3>
        <button className="mini-btn att-close" onClick={close} aria-label="Close bookmarks drawer">
          <X size={15} />
        </button>
      </div>

      <div className="bm-toolbar">
        <button className="btn small" onClick={() => store.addBookmark()} data-testid="bm-add">
          <Plus size={13} /> Add current page
        </button>
        <button className="btn small" onClick={close}>
          <Save size={13} /> Save PDF writes them
        </button>
      </div>

      <ul className="att-list bm-list pe-scroll">
        {bookmarks.length === 0 && (
          <li className="att-empty" data-testid="bm-empty">
            <BookMarked size={22} />
            <span>No bookmarks in this document.</span>
            <span className="att-empty-hint">
              Existing PDF outlines load automatically; Add creates one for the current page. Save
              PDF writes the whole list into the file.
            </span>
          </li>
        )}
        {bookmarks.map((item, i) => (
          <BookmarkRow key={item.id} item={item} index={i} total={bookmarks.length} onRename={rename} />
        ))}
      </ul>

      <p className="bm-hint">
        Indent / outdent builds the outline tree (up to 4 levels). Saving replaces the document's
        outline with this list — jump targets point at the pages shown.
      </p>
    </div>
  );
}
