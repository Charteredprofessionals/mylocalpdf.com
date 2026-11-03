'use client';

// WelcomeScreen — Stage 1 of the workflow. Spec: docs/WORKFLOW.md
// Open PDF (picker + drag-drop), Create Blank, Image→PDF, Recent files (LRU 10).

import { useRef, useState } from 'react';
import Link from 'next/link';
import { FilePlus2, FileText, FolderOpen, Image as ImageIcon, X } from 'lucide-react';
import { useAppStore, store } from '@/state/store';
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

  return (
    <div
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
        <p>PDF — or drop an image / document and it converts to PDF locally</p>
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

      {recentFiles.length > 0 && (
        <div className="recent-files">
          <h4>
            Recent files
            <button className="btn small ghost" onClick={() => store.clearRecent()}>
              <X size={13} /> Clear
            </button>
          </h4>
          {recentFiles.map((f) => (
            <div
              key={f.name + f.lastOpened}
              className="recent-row"
              role="button"
              tabIndex={0}
              onClick={onPickFile}
              onKeyDown={(e) => e.key === 'Enter' && onPickFile()}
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
  );
}
