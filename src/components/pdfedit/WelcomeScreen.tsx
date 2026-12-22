'use client';

// WelcomeScreen — Stage 1 of the workflow. Spec: docs/WORKFLOW.md. Rendered as <main> — the page landmark on the welcome/home stage (the document previously had NO main until a file loaded — a11y defect); PdfEditorApp shows either this or the editor, never both, so exactly one <main> exists per stage (Viewport owns the editor-stage one).
// Open PDF (picker + drag-drop), Create Blank, Image→PDF, Recent files (LRU 10).
// Task 66: Quick Tools expanded to 12 cards with a strict NO-REPEATS policy —
// the hero owns Open / Create Blank / Image → PDF, so the grid never repeats
// them; within the grid each card is one distinct capability (Split's modal
// carries its own extract mode — there is no separate 'extract' modal).

import { useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownUp,
  ClipboardCheck,
  Combine,
  FileBadge,
  FileDown,
  FileOutput,
  FilePlus2,
  FileText,
  FolderOpen,
  Hash,
  Image as ImageIcon,
  ListOrdered,
  Lock,
  PenTool,
  Scissors,
  Stamp,
  Type,
  X,
} from 'lucide-react';
import { useAppStore, store } from '@/state/store';
import type { ModalId } from '@/state/store';
import { OPEN_ACCEPT } from '@/engine/fileAccept';
import { logAction } from '@/engine/audit';
import { AdsBanner } from './AdsBanner';

function fmtTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function WelcomeScreen({ onPickFile }: { onPickFile: () => void }) {
  const { recentFiles } = useAppStore();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Quick tools: document-bound cards (Compress/Split/Protect/…) share one
  // hidden PDF picker; the card remembers WHICH tool modal to auto-open once
  // the picked file loads (store.openFileThen → pendingModal).
  const [quickTool, setQuickTool] = useState<ModalId | null>(null);
  const quickRef = useRef<HTMLInputElement>(null);
  const pickFor = (modal: ModalId) => {
    setQuickTool(modal);
    quickRef.current?.click();
  };

  return (
    <main
      className="welcome-screen"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) {
          logAction('drop-open', file.name);
          void store.openFile(file);
        }
      }}
    >
      <div className="welcome-inner">
        <h1 className="welcome-title">PdfEditor</h1>
      <p className="welcome-sub">Professional PDF editing — fast, private, entirely in your browser</p>

      <input
        ref={fileRef}
        type="file"
        accept={OPEN_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void store.openFile(file);
          e.target.value = '';
        }}
      />

      <div className={`welcome-dropzone ${dragOver ? 'drag-over' : ''}`}>
        <FolderOpen size={40} strokeWidth={1.4} style={{ color: 'var(--accent)' }} />
        <h2>Open a file</h2>
        <p>PDF or EPUB — or drop an image / document and it converts to PDF locally</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="btn primary" onClick={() => onPickFile()}>
            <FolderOpen size={15} /> Open
          </button>
          <button
            className="btn"
            onClick={() => {
              logAction('create-blank');
              void store.createBlank();
            }}
          >
            <FilePlus2 size={15} /> Create Blank
          </button>
          <button className="btn" onClick={() => store.openModal('imagetopdf')}>
            <ImageIcon size={15} /> Image → PDF
          </button>
          <button className="btn ghost" onClick={() => store.openModal('formats')}>
            Supported formats
          </button>
        </div>
      </div>

      {/* Quick tools — one-click jumps into the editor's tool set (Task 66:
          12 cards, each a distinct capability). NO-REPEATS policy: actions the
          hero buttons already own (Open, Create Blank, Image → PDF) never get
          a card, and no two cards share a modal (Split's modal has a built-in
          extract mode — there is no separate 'extract' modal; U-08 removed the
          dead id).
          Headless tools (Merge) open their modal directly; document tools pick
          a PDF and land in the editor with the tool modal already open.
          Everything stays local — no uploads, per ADR-0001. */}
      <div className="quick-tools-section">
        <h3>Quick tools</h3>
        <div className="welcome-cards quick-tools">
          <button className="welcome-card" onClick={() => store.openModal('quickmerge')}>
            <span className="icon"><Combine size={20} /></span>
            <b>Merge PDFs</b>
            <span>2+ files → one</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('split')}>
            <span className="icon"><Scissors size={20} /></span>
            <b>Split PDF</b>
            <span>Extract page ranges</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('reorganizer')}>
            <span className="icon"><ArrowDownUp size={20} /></span>
            <b>Organize Pages</b>
            <span>Drag to reorder</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('compress')}>
            <span className="icon"><FileDown size={20} /></span>
            <b>Compress</b>
            <span>Shrink file size</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('textextract')}>
            <span className="icon"><Type size={20} /></span>
            <b>Extract Text</b>
            <span>Copy text from pages</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('extractimages')}>
            <span className="icon"><FileOutput size={20} /></span>
            <b>PDF → Images</b>
            <span>Export embedded images</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('headerfooter')}>
            <span className="icon"><Hash size={20} /></span>
            <b>Header &amp; Footer</b>
            <span>Page numbers &amp; text</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('bates')}>
            <span className="icon"><ListOrdered size={20} /></span>
            <b>Bates Numbers</b>
            <span>Sequential legal stamps</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('watermark')}>
            <span className="icon"><Stamp size={20} /></span>
            <b>Watermark</b>
            <span>Stamp every page</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('signature')}>
            <span className="icon"><PenTool size={20} /></span>
            <b>Signature</b>
            <span>Draw, type or upload</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('dsc')}>
            <span className="icon"><FileBadge size={20} /></span>
            <b>Digital Signature</b>
            <span>Attach DSC (.p12) to forms</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('protect')}>
            <span className="icon"><Lock size={20} /></span>
            <b>Protect PDF</b>
            <span>Password + encrypt</span>
          </button>
          <button className="welcome-card" onClick={() => pickFor('preflight')}>
            <span className="icon"><ClipboardCheck size={20} /></span>
            <b>Check PDF/A</b>
            <span>Archival preflight</span>
          </button>
        </div>
      </div>

      {/* Shared picker for document-bound quick tools — the card sets
          quickTool, this input hands the file to openFileThen. */}
      <input
        ref={quickRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          const modal = quickTool;
          setQuickTool(null);
          if (file && modal) {
            logAction('quick-tool-open', file.name, modal);
            void store.openFileThen(file, modal);
          }
          e.target.value = '';
        }}
      />

      {recentFiles.length > 0 && (
        <div className="recent-files">
          <h3>
            Recent files
            <button className="btn small ghost" onClick={() => store.clearRecent()}>
              <X size={13} /> Clear
            </button>
          </h3>
          {recentFiles.map((f) => (
            <div
              key={f.name + f.lastOpened}
              className="recent-row"
              role="button"
              tabIndex={0}
              onClick={onPickFile}
              onKeyDown={(e) => {
                // button pattern: Enter AND Space both activate (WCAG 2.1.1)
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPickFile();
                }
              }}
              title="Browsers cannot reopen files by path — click to locate it again"
            >
              <FileText size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              <span className="name">{f.name}</span>
              <span className="meta">
                {f.sizeBytes ? `${Math.round(f.sizeBytes / 1024)} KB · ` : ''}
                {fmtTime(f.lastOpened)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Single ad surface of the app (env-gated, renders null when ads are
          not configured) — Welcome stage only, never over the editor. */}
      <AdsBanner />

      {/* Content routes — indexable pages (SEO/AdSense readiness) + quick
          access to the privacy policy from the entry screen. */}
      <nav className="welcome-footlinks" aria-label="Site links">
        <Link href="/help">Help &amp; guide</Link>
        <span aria-hidden="true">·</span>
        <Link href="/about">About</Link>
        <span aria-hidden="true">·</span>
        <Link href="/privacy">Privacy</Link>
      </nav>
      </div>
    </main>
  );
}
