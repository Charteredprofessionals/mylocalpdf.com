'use client';

// SettingsModal — 4 tabs. Spec: docs/ARCHITECTURE.md §6
// 1 Themes & Display  2 Mouse & Keyboard  3 Bug & Crash Capture  4 Shortcuts

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { Modal } from './Modal';
import {
  clearLogs,
  exportLogsJson,
  getLogs,
  subscribeAudit,
} from '@/engine/audit';
import { triggerAutoDownload } from '@/engine/storage';
import type { ThemeName } from '@/state/types';

type Tab = 'themes' | 'mouse' | 'diagnostics' | 'shortcuts';

const THEME_META: Array<{ id: ThemeName; label: string; desc: string; swatches: string[] }> = [
  { id: 'light', label: 'Light', desc: 'Bright, high contrast', swatches: ['#eef2f7', '#ffffff', '#0284c7'] },
  { id: 'sepia', label: 'Sepia', desc: 'Warm, paper-like', swatches: ['#f1e7d0', '#faf3e3', '#b45309'] },
  { id: 'nordic', label: 'Nordic', desc: 'Cool Nord palette', swatches: ['#242933', '#3b4252', '#88c0d0'] },
  { id: 'dark', label: 'Dark', desc: 'Balanced slate dark', swatches: ['#0f172a', '#1e293b', '#38bdf8'] },
  { id: 'oled', label: 'OLED', desc: 'True black power-save', swatches: ['#000000', '#141414', '#22d3ee'] },
];

export const SHORTCUTS: Array<[string, string]> = [
  ['Open PDF', 'Ctrl + O'],
  ['Save / export PDF', 'Ctrl + S'],
  ['Undo', 'Ctrl + Z'],
  ['Redo', 'Ctrl + Y'],
  ['Delete selection', 'Del'],
  ['Deselect / cancel', 'Esc'],
  ['Zoom in / out', 'Ctrl + = / Ctrl + -'],
  ['Actual size', 'Ctrl + 0'],
  ['Nudge selection', 'Arrow keys (Shift = ×10)'],
  ['Duplicate selection', 'Ctrl + D'],
];

export function SettingsModal({ initialTab = 'themes' }: { initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [logsTick, setLogsTick] = useState(0);
  const { theme, prefs } = useAppStore();
  void logsTick;

  useEffect(() => subscribeAudit(() => setLogsTick((t) => t + 1)), []);
  const logs = getLogs();

  return (
    <Modal title="Settings" onClose={() => store.closeModal()} wide>
      <div className="modal-tabs" style={{ margin: '-4px 0 0' }}>
        {(
          [
            ['themes', 'Themes & Display'],
            ['mouse', 'Mouse & Keyboard'],
            ['diagnostics', 'Bug & Crash Capture'],
            ['shortcuts', 'Keyboard Shortcuts'],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button key={id} className={`modal-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'themes' && (
        <>
          <div className="theme-grid">
            {THEME_META.map((t) => (
              <button
                key={t.id}
                className={`theme-card ${theme === t.id ? 'active' : ''}`}
                onClick={() => store.setTheme(t.id)}
                aria-pressed={theme === t.id}
              >
                <span className="swatch-row">
                  {t.swatches.map((c) => (
                    <span key={c} className="swatch" style={{ background: c }} />
                  ))}
                </span>
                <b>{t.label}</b>
                <span>{t.desc}</span>
              </button>
            ))}
          </div>
          <p className="hint">
            Themes apply instantly via a <code>theme-&lt;name&gt;</code> body class and persist to
            localStorage (<code>pdfedito_theme</code>).
          </p>
        </>
      )}

      {tab === 'mouse' && (
        <>
          <label className="check-row">
            <input
              type="checkbox"
              checked={prefs.wheelZoomInverted}
              onChange={(e) => store.setPrefs({ wheelZoomInverted: e.target.checked })}
            />
            <span>Invert wheel-zoom direction (Ctrl + wheel zooms)</span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={prefs.sidebarFlex}
              onChange={(e) => store.setPrefs({ sidebarFlex: e.target.checked })}
            />
            <span>Flex page sidecar — stays hidden until the pointer nears the left edge</span>
          </label>
          <div className="field">
            <label className="field-label">Scroll sensitivity — {prefs.scrollSensitivity.toFixed(1)}×</label>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.1}
              value={prefs.scrollSensitivity}
              onChange={(e) => store.setPrefs({ scrollSensitivity: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label className="field-label">Shortcut profile</label>
            <select
              className="pe-select"
              value={prefs.shortcutProfile}
              onChange={(e) => store.setPrefs({ shortcutProfile: e.target.value as never })}
            >
              <option value="default">Default (PdfEditor)</option>
              <option value="acrobat">Acrobat-like</option>
            </select>
            <span className="hint">Profiles change nudge/delete behaviour; core undo/redo stay identical.</span>
          </div>
        </>
      )}

      {tab === 'diagnostics' && (
        <>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn small"
              onClick={() => triggerAutoDownload('pdfeditor-diagnostics.json', exportLogsJson(), 'application/json')}
            >
              <Download size={13} /> Export JSON
            </button>
            <button className="btn small danger" onClick={() => { clearLogs(); setLogsTick((t) => t + 1); }}>
              <Trash2 size={13} /> Clear
            </button>
            <span className="hint" style={{ alignSelf: 'center' }}>{logs.length} entries (ring buffer, last 250)</span>
          </div>
          <div className="log-list pe-scroll" aria-label="Diagnostic log">
            {logs.length === 0 && <div className="log-row">No events recorded yet.</div>}
            {logs
              .slice()
              .reverse()
              .map((e, i) => (
                <div key={`${e.ts}-${i}`} className="log-row">
                  <span className="act">{e.action}</span> {e.target}
                  {e.detail ? ` — ${e.detail}` : ''} <span style={{ opacity: 0.6 }}>{e.ts}</span>
                </div>
              ))}
          </div>
          <p className="hint">
            The log is process-local (src/engine/audit.ts) and never leaves your machine — Export JSON
            is the only way it moves, and only when you choose.
          </p>
        </>
      )}

      {tab === 'shortcuts' && (
        <table className="shortcut-table">
          <tbody>
            {SHORTCUTS.map(([label, keys]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{keys.split(' + ').map((k, i) => <span key={i}><kbd>{k}</kbd>{' '}</span>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
