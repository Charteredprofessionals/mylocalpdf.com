'use client';

// AttachmentsDrawer — Task 56 slide-in panel for document-level attachments
// (ISO 32000-1 §7.11). Non-destructive session edits (add / rename / describe
// / delete / extract / open-on-launch) accumulate in the store and are
// re-embedded into the exported PDF by Save (applyAttachmentsToDoc).
//
// A11y: role="dialog" + aria-label, Esc closes, Tab is trapped inside while
// open, focus moves to the close button on open and back to the opener on
// close. Fixed overlay — zero layout shift, the AdsRail/Welcome surface and
// the workspace column are never displaced.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Pencil,
  Paperclip,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import type { AttachmentRecord } from '@/engine/attachments';

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function shortDate(ms: number): string {
  const d = new Date(ms);
  return Number.isFinite(ms)
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    : '';
}

/** One attachment row: name (inline rename), description (inline edit),
 * metadata, extract / delete actions. */
function AttachmentRow({ rec }: { rec: AttachmentRecord }) {
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(rec.name);
  const [editingDesc, setEditingDesc] = useState(false);
  const [draftDesc, setDraftDesc] = useState(rec.description);
  const [confirming, setConfirming] = useState(false);

  const commitRename = () => {
    setRenaming(false);
    if (draftName.trim() && draftName.trim() !== rec.name) {
      store.renameAttachment(rec.id, draftName.trim());
    } else {
      setDraftName(rec.name);
    }
  };

  const commitDesc = () => {
    setEditingDesc(false);
    if (draftDesc !== rec.description) store.updateAttachmentDescription(rec.id, draftDesc);
  };

  return (
    <li className="att-row" data-att-name={rec.name}>
      <div className="att-row-main">
        {renaming ? (
          <input
            className="att-rename-input"
            value={draftName}
            autoFocus
            aria-label="Attachment name"
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') {
                setDraftName(rec.name);
                setRenaming(false);
              }
              e.stopPropagation();
            }}
          />
        ) : (
          <span className="att-name" title={rec.name} onDoubleClick={() => setRenaming(true)}>
            {rec.name}
          </span>
        )}
        <button
          className="mini-btn"
          title="Rename attachment"
          aria-label={`Rename ${rec.name}`}
          onClick={() => {
            setDraftName(rec.name);
            setRenaming(true);
          }}
        >
          <Pencil size={12} />
        </button>
      </div>
      <div className="att-meta">
        <span>{humanSize(rec.size)}</span>
        {rec.subtype && rec.subtype !== 'application/octet-stream' && (
          <span className="att-subtype" title={rec.subtype}>
            {rec.subtype}
          </span>
        )}
        <span>{shortDate(rec.modified)}</span>
        {rec.origin === 'source' && <span className="att-origin">embedded</span>}
      </div>
      {editingDesc ? (
        <input
          className="att-desc-input"
          value={draftDesc}
          placeholder="Description"
          autoFocus
          aria-label={`Description for ${rec.name}`}
          onChange={(e) => setDraftDesc(e.target.value)}
          onBlur={commitDesc}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDesc();
            if (e.key === 'Escape') {
              setDraftDesc(rec.description);
              setEditingDesc(false);
            }
            e.stopPropagation();
          }}
        />
      ) : (
        <button
          className="att-desc"
          title="Edit description"
          onClick={() => {
            setDraftDesc(rec.description);
            setEditingDesc(true);
          }}
        >
          {rec.description || <em className="att-desc-placeholder">Add description…</em>}
        </button>
      )}
      <div className="att-actions">
        <button
          className="btn small ghost"
          title="Save a copy to your device"
          aria-label={`Extract ${rec.name}`}
          onClick={() => store.extractAttachment(rec.id)}
        >
          <Download size={13} /> Extract
        </button>
        {confirming ? (
          <span className="att-confirm">
            Delete?
            <button
              className="btn small danger"
              onClick={() => {
                setConfirming(false);
                store.deleteAttachment(rec.id);
              }}
            >
              Yes
            </button>
            <button className="btn small ghost" onClick={() => setConfirming(false)}>
              No
            </button>
          </span>
        ) : (
          <button
            className="btn small ghost att-delete"
            title="Remove attachment"
            aria-label={`Delete ${rec.name}`}
            onClick={() => setConfirming(true)}
          >
            <Trash2 size={13} /> Delete
          </button>
        )}
      </div>
    </li>
  );
}

export function AttachmentsDrawer() {
  const { attachmentsDrawerOpen, attachments, attachmentsOpenOnLaunch, hasDigitalSignatures } =
    useAppStore();
  const [query, setQuery] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    store.toggleAttachmentsDrawer(false);
    openerRef.current?.focus();
  }, []);

  // Focus trap + Esc (same contract as modals/Modal.tsx) + opener restore.
  useEffect(() => {
    if (!attachmentsDrawerOpen) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    const drawer = drawerRef.current;
    if (!drawer) return;
    const focusables = () =>
      Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
    const closeBtn = drawer.querySelector<HTMLElement>('.att-close');
    closeBtn?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    drawer.addEventListener('keydown', onKey);
    // U-10 — Esc was bound on the drawer element only, so once focus fell to
    // <body> the key stopped closing it. Document-level listener closes the
    // gap; gated on NO store modal being open so Escaping a dialog stacked
    // above the drawer never also tears the drawer down.
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !store.getSnapshot().modal) {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onDocKey);
    return () => {
      drawer.removeEventListener('keydown', onKey);
      document.removeEventListener('keydown', onDocKey);
    };
  }, [attachmentsDrawerOpen, close]);

  if (!attachmentsDrawerOpen) return null;

  const q = query.trim().toLowerCase();
  const visible = q
    ? attachments.filter(
        (a) => a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q),
      )
    : attachments;
  const totalBytes = attachments.reduce((sum, a) => sum + a.size, 0);

  const pickFiles = () => fileInputRef.current?.click();

  const addFiles = (files: FileList | File[]) => {
    for (const f of Array.from(files)) void store.addAttachment(f);
  };

  return (
    <div
      className="att-drawer"
      ref={drawerRef}
      role="dialog"
      aria-label="Attachments"
      data-testid="attachments-drawer"
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
      }}
    >
      <div className="att-head">
        <h3>
          <Paperclip size={14} /> Attachments
          <span className="att-count">
            {attachments.length} file{attachments.length === 1 ? '' : 's'}
            {totalBytes > 0 ? ` · ${humanSize(totalBytes)}` : ''}
          </span>
        </h3>
        <button className="mini-btn att-close" onClick={close} aria-label="Close attachments drawer">
          <X size={15} />
        </button>
      </div>

      <div className="att-search-row">
        <input
          type="search"
          className="att-search"
          placeholder="Search attachments…"
          aria-label="Search attachments"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <button className="btn small" onClick={pickFiles} aria-label="Add attachment files">
          <Plus size={13} /> Add
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {hasDigitalSignatures && (
        <p className="att-sig-note" role="note">
          This document carries digital signatures — the first attachment change asks for
          confirmation (signatures may be invalidated).
        </p>
      )}

      <ul className="att-list pe-scroll">
        {attachments.length === 0 && (
          <li className="att-empty" data-testid="att-empty">
            <FileText size={22} />
            <span>No attachments in this document.</span>
            <span className="att-empty-hint">Drop files here, or use Add — they ride along on Save.</span>
          </li>
        )}
        {attachments.length > 0 && visible.length === 0 && (
          <li className="att-empty">
            <span>No attachment matches “{query}”.</span>
          </li>
        )}
        {visible.map((rec) => (
          <AttachmentRow key={rec.id} rec={rec} />
        ))}
      </ul>

      <label className="att-openonlaunch" title="Sets /PageMode /UseAttachments in the exported PDF">
        <input
          type="checkbox"
          checked={attachmentsOpenOnLaunch}
          disabled={attachments.length === 0}
          onChange={(e) => store.setAttachmentsOpenOnLaunch(e.target.checked)}
        />
        Open attachments pane when the saved PDF launches
      </label>

      {dragOver && <div className="att-drop-hint">Drop to attach</div>}
      <span className="sr-only" aria-live="polite">
        {attachments.length} attachments
      </span>
    </div>
  );
}
