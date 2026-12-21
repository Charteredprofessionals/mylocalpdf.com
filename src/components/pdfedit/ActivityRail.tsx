'use client';

// Activity Rail — left vertical icon navigation. Spec: docs/WORKFLOW.md
// 7 workflow sections + settings entry (opens SettingsModal).

import { BookMarked, Eye, FileText, Highlighter, Home, LayoutGrid, Paperclip, PenLine, Settings, Share2, Shield } from 'lucide-react';
import { useAppStore, store } from '@/state/store';
import type { WorkflowSection } from '@/state/types';
import { logAction } from '@/engine/audit';

const SECTIONS: Array<{ id: WorkflowSection; label: string; icon: React.ReactNode }> = [
  { id: 'home', label: 'Home', icon: <Home size={20} /> },
  { id: 'view', label: 'View', icon: <Eye size={20} /> },
  { id: 'edit', label: 'Edit', icon: <PenLine size={20} /> },
  { id: 'annotate', label: 'Annotate', icon: <Highlighter size={20} /> },
  { id: 'protect', label: 'Protect', icon: <Shield size={20} /> },
  { id: 'organize', label: 'Organize', icon: <LayoutGrid size={20} /> },
  { id: 'export', label: 'Export', icon: <Share2 size={20} /> },
];

export function ActivityRail() {
  const { activeSection, docLoaded, attachments, bookmarks, bookmarksOpen } = useAppStore();

  return (
    <nav className="activity-rail" aria-label="Workflow sections">
      <div className="rail-logo" title="PdfEditor">
        <FileText size={19} />
      </div>
      {SECTIONS.map((s) => (
        <button
          key={s.id}
          className={`rail-btn ${activeSection === s.id ? 'active' : ''}`}
          title={s.label}
          aria-label={s.label}
          aria-current={activeSection === s.id ? 'page' : undefined}
          disabled={s.id !== 'home' && !docLoaded}
          onClick={() => {
            logAction('navigate', s.id);
            if (s.id === 'home') store.goHome();
            else store.setSection(s.id);
          }}
        >
          {s.icon}
        </button>
      ))}
      {/* Task 56: document-level attachments — slide-in drawer */}
      <button
        className="rail-btn att-rail-btn"
        title="Attachments"
        aria-label={`Attachments${attachments.length ? ` (${attachments.length})` : ''}`}
        aria-haspopup="dialog"
        disabled={!docLoaded}
        onClick={() => store.toggleAttachmentsDrawer()}
      >
        <Paperclip size={19} />
        {attachments.length > 0 && <span className="att-badge" aria-hidden="true">{attachments.length}</span>}
      </button>
      {/* Task 91: document outline editor — slide-in drawer */}
      <button
        className="rail-btn bm-rail-btn"
        title="Bookmarks (outline)"
        aria-label={`Bookmarks${bookmarks.length ? ` (${bookmarks.length})` : ''}`}
        aria-haspopup="dialog"
        aria-pressed={bookmarksOpen}
        disabled={!docLoaded}
        onClick={() => store.toggleBookmarksDrawer()}
      >
        <BookMarked size={19} />
        {bookmarks.length > 0 && <span className="att-badge bm-badge" aria-hidden="true">{bookmarks.length}</span>}
      </button>
      <div className="rail-spacer" />
      <button
        className="rail-btn"
        title="Settings"
        aria-label="Settings"
        onClick={() => store.openModal('settings')}
      >
        <Settings size={20} />
      </button>
    </nav>
  );
}
