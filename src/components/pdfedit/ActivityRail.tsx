'use client';

// Activity Rail — left vertical icon navigation. Spec: docs/WORKFLOW.md
// 7 workflow sections + settings entry (opens SettingsModal).

import { Eye, FileText, Highlighter, Home, LayoutGrid, PenLine, Settings, Share2, Shield } from 'lucide-react';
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
  const { activeSection, docLoaded } = useAppStore();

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
