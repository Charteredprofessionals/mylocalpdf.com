'use client';

// AttachmentsPanel — Document-Level Embedded Files (worklog Task 58 / v3.9.0).
// Adobe Acrobat's Attachments panel semantics in a browser: the panel manages
// CATALOG-level attachments (/Root /Names /EmbeddedFiles — real embedded
// streams, never page annotations). Browser-adapted actions: Preview (blob:
// URL tab) and Save As replace the desktop "open with OS app"; every mutation
// flows through the store plan and is applied to the catalog at export time
// (engine/attachments.ts). The edit canvas stays ad-free and untouched.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  File as FileIcon,
  FileDown,
  FolderOpen,
  Paperclip,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { logAction } from '@/engine/audit';
import { triggerAutoDownload } from '@/engine/storage';
import type { AttachmentDraft } from '@/engine/attachmentsCore';

/** Engine access is dynamic — the panel must not pull pdf-lib into the
 * editor chunk eagerly (pdf-lib stays lazy, first-load invariant). */
async function engine() {
  return import('@/engine/attachments');
}

function humanSize(n: number): string {
  if (!n) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtDate(d: Date | null): string {
  if (!d) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function iconFor(mime: string, name: string) {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return FileImage;
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) return FileAudio;
  if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext) || mime.includes('zip')) return FileArchive;
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext) || mime.includes('spreadsheet') || mime.includes('excel')) return FileSpreadsheet;
  if (['js', 'ts', 'json', 'html', 'css', 'py', 'sh', 'xml', 'md', 'txt'].includes(ext) || mime.startsWith('text/')) return FileCode;
  if (ext === 'pdf' || mime.includes('pdf')) return FileText;
  return FileIcon;
}

/** Files the browser can show inline in a tab; anything else falls to Save As. */
function previewable(mime: string, name: string): boolean {
  if (mime.startsWith('image/') || mime.startsWith('text/') || mime === 'application/pdf') return true;
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'txt', 'md', 'csv', 'json', 'log'].includes(ext);
}

async function draftBytes(d: AttachmentDraft): Promise<Uint8Array> {
  if (d.origin === 'new' && d.bytes) return d.bytes;
  const { extractAttachmentBytes, getAttachmentsSourceDoc } = await engine();
  const doc = await getAttachmentsSourceDoc(store.getSnapshot().fileBytes!);
  return extractAttachmentBytes(doc, d.catalogKey ?? d.name);
}

export function AttachmentsPanel() {
  const { attachments, fileName, attachmentsPanelOpen, fileBytes } = useAppStore();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [descDraft, setDescDraft] = useState<{ id: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (attachments ?? []).filter(
      (a) => !q || a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q),
    );
  }, [attachments, search]);

  // click-away closes the context menu
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuFor]);

  if (!attachmentsPanelOpen) return null;

  const doPreview = async (d: AttachmentDraft) => {
    try {
      const bytes = await draftBytes(d);
      const mime = d.mime || 'application/octet-stream';
      const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
      const win = window.open(url, '_blank');
      if (!win) store.toast('Popup blocked — allow popups to preview, or use Save As');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      logAction('attachments-preview', fileName, d.name);
    } catch (e) {
      store.toast(`Preview failed — ${e instanceof Error ? e.message : 'unknown error'}`);
    }
  };

  const doSaveAs = async (d: AttachmentDraft) => {
    try {
      const bytes = await draftBytes(d);
      const mime = d.mime || 'application/octet-stream';
      type Picker = { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable: () => Promise<{ write: (b: BlobPart) => Promise<void>; close: () => Promise<void> }> }> };
      const picker = (window as unknown as Picker).showSaveFilePicker;
      if (picker) {
        const handle = await picker({ suggestedName: d.name });
        const w = await handle.createWritable();
        await w.write(new Blob([bytes as unknown as BlobPart], { type: mime }));
        await w.close();
        store.toast(`Saved ${d.name}`);
      } else {
        triggerAutoDownload(d.name, bytes as unknown as BlobPart, mime);
        store.toast(`Downloaded ${d.name}`);
      }
      logAction('attachments-save', fileName, d.name);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return; // user cancelled the picker
      store.toast(`Save failed — ${e instanceof Error ? e.message : 'unknown error'}`);
    }
  };

  const doAdd = async (list: FileList | File[]) => {
    const files = [...list];
    if (!files.length) return;
    setBusy(true);
    try {
      const payloads = await Promise.all(files.map(async (f) => ({
        name: f.name, type: f.type, size: f.size, lastModified: f.lastModified,
        bytes: new Uint8Array(await f.arrayBuffer()),
      })));
      const first = await store.addAttachmentFiles(payloads);
      if (first) store.toast(`Embedded ${files.length === 1 ? first : `${files.length} files`}`);
    } finally {
      setBusy(false);
    }
  };

  const panelTitle = (
    <div className="att-head">
      <Paperclip size={14} />
      <b>Attachments</b>
      <span className="att-count">{(attachments ?? []).length}</span>
      <span style={{ flex: 1 }} />
      <button className="att-x" aria-label="Close attachments panel" onClick={() => store.toggleAttachmentsPanel()}>
        <X size={13} />
      </button>
    </div>
  );

  return (
    <div className="attachments-panel" data-testid="attachments-panel" ref={panelRef}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        // Task 58 — the app root's drop handler OPENS files as documents;
        // a drop onto the attachments panel must EMBED them instead, so the
        // event never bubbles out of the panel.
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.files.length) void doAdd(e.dataTransfer.files);
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && document.activeElement?.getAttribute('data-att-row') === selectedId) {
          e.preventDefault();
          setConfirmingId(selectedId);
        }
      }}
    >
      {panelTitle}
      <div className="att-actions">
        <button className="btn small" data-testid="att-add" onClick={() => addInputRef.current?.click()} disabled={busy} title="Embed files into this PDF's catalog">
          <Paperclip size={12} /> Add
        </button>
        <input ref={addInputRef} type="file" multiple hidden data-testid="att-file-input"
          onChange={(e) => { if (e.target.files) void doAdd(e.target.files); e.target.value = ''; }} />
        {selectedId && (() => {
          const d = (attachments ?? []).find((a) => a.id === selectedId);
          if (!d) return null;
          return (
            <>
              <button className="btn small" data-testid="att-preview" onClick={() => void doPreview(d)} title="Open a preview in a new tab">
                <FolderOpen size={12} /> Preview
              </button>
              <button className="btn small" data-testid="att-save" onClick={() => void doSaveAs(d)} title="Save the embedded file to your device">
                <FileDown size={12} /> Save As
              </button>
              <button className="btn small" data-testid="att-delete" onClick={() => setConfirmingId(d.id)} title="Remove this attachment from the document">
                <Trash2 size={12} /> Delete
              </button>
            </>
          );
        })()}
      </div>
      <div className="att-search">
        <Search size={12} style={{ opacity: 0.6 }} />
        <input data-testid="att-search" placeholder="Search attachments…" value={search} aria-label="Search attachments"
          onChange={(e) => setSearch(e.target.value)} />
      </div>

      {confirmingId && (
        <div className="att-confirm" data-testid="att-confirm" role="alertdialog" aria-label="Confirm attachment deletion">
          <span>Delete this attachment from the document?</span>
          <span style={{ flex: 1 }} />
          <button className="btn small" onClick={() => setConfirmingId(null)}>Cancel</button>
          <button className="btn small primary" data-testid="att-confirm-yes"
            onClick={() => { void store.removeAttachment(confirmingId); setConfirmingId(null); setSelectedId(null); }}>
            Delete
          </button>
        </div>
      )}

      <div className="att-list" role="listbox" aria-label="Document attachments">
        {items.length === 0 && (
          <p className="att-empty" data-testid="att-empty">
            {(attachments ?? []).length === 0
              ? 'No attachments in this document — Add embeds files into the PDF itself (they travel with it, Acrobat-compatible).'
              : 'No attachment matches your search.'}
          </p>
        )}
        {items.map((d) => {
          const Icon = iconFor(d.mime, d.name);
          const selected = d.id === selectedId;
          return (
            <div key={d.id} role="option" aria-selected={selected} tabIndex={0} data-att-row={d.id}
              data-testid="att-row"
              className={`att-row ${selected ? 'selected' : ''}`}
              onClick={() => { setSelectedId(d.id); setConfirmingId(null); }}
              onDoubleClick={() => void doPreview(d)}
              onKeyDown={(e) => { if (e.key === 'Enter') void doPreview(d); }}
              onContextMenu={(e) => { e.preventDefault(); setSelectedId(d.id); setMenuFor(d.id); }}
            >
              <Icon size={14} style={{ flexShrink: 0, opacity: 0.75 }} />
              <div className="att-main">
                {renamingId === d.id ? (
                  <form className="att-rename" onSubmit={(e) => {
                    e.preventDefault();
                    if (renameDraft.trim()) void store.renameAttachment(d.id, renameDraft);
                    setRenamingId(null);
                  }}>
                    <input autoFocus value={renameDraft} aria-label="Attachment name" data-testid="att-rename-input"
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => setRenamingId(null)} />
                    <button type="submit" className="btn small primary">OK</button>
                  </form>
                ) : (
                  <span className="att-name" title={d.name}>{d.name}</span>
                )}
                <span className="att-meta">
                  {humanSize(d.size)} · {fmtDate(d.modified)}{d.mime ? ` · ${d.mime}` : ''}
                </span>
                {descDraft?.id === d.id ? (
                  <form className="att-desc-edit" onSubmit={(e) => {
                    e.preventDefault();
                    void store.setAttachmentDescription(d.id, descDraft.value);
                    setDescDraft(null);
                  }}>
                    <input autoFocus value={descDraft.value} aria-label="Attachment description" placeholder="Description…"
                      onChange={(e) => setDescDraft({ id: d.id, value: e.target.value })}
                      onBlur={() => { void store.setAttachmentDescription(d.id, descDraft.value); setDescDraft(null); }} />
                  </form>
                ) : (
                  <button className="att-desc" title="Click to edit the description"
                    onClick={(e) => { e.stopPropagation(); setDescDraft({ id: d.id, value: d.description }); }}>
                    {d.description || <i>Add description…</i>}
                  </button>
                )}
              </div>
              <button className="att-iconbtn" aria-label={`Rename ${d.name}`} title="Rename"
                onClick={(e) => { e.stopPropagation(); setRenamingId(d.id); setRenameDraft(d.name); }}>
                <Pencil size={12} />
              </button>
              {menuFor === d.id && (
                <div className="att-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                  <button role="menuitem" onClick={() => { setMenuFor(null); void doPreview(d); }}>Preview</button>
                  <button role="menuitem" onClick={() => { setMenuFor(null); void doSaveAs(d); }}>Save As…</button>
                  <button role="menuitem" onClick={() => { setMenuFor(null); setRenamingId(d.id); setRenameDraft(d.name); }}>Rename…</button>
                  <button role="menuitem" onClick={() => { setMenuFor(null); setConfirmingId(d.id); }}>Delete</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="att-foot">
        <label className="check-row" title="Compliant viewers open the attachments panel on launch">
          <input type="checkbox" data-testid="att-openonlaunch" checked={store.getSnapshot().attachmentsOpenOnLaunch}
            onChange={(e) => store.setAttachmentsOpenOnLaunch(e.target.checked)} />
          <span>Open panel on launch in external viewers</span>
        </label>
        <p className="att-hint">Embedded into the PDF catalog — travels with the file, readable in Acrobat &amp; browsers. Nothing uploads.</p>
      </div>

      {fileBytes === null && <p className="att-hint">Open a document first.</p>}
    </div>
  );
}
