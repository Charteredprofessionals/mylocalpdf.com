'use client';

// SettingsModal — 6 tabs. Spec: docs/ARCHITECTURE.md §6 + Unified Workflow G2
// 1 Themes & Display  2 Mouse & Keyboard  3 Save & Export  4 Bug & Crash Capture  5 Recent Operations  6 Shortcuts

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
import {
  triggerAutoDownload,
  BURN_DPI_PRESETS,
  DEFAULT_FILENAME_PATTERN,
  formatExportFileName,
  isValidFilenamePattern,
} from '@/engine/storage';
import type { ThemeName } from '@/state/types';

type Tab = 'themes' | 'mouse' | 'save' | 'diagnostics' | 'operations' | 'shortcuts';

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

/** Actions that only read/export/crash-report and never mutate the document —
 *  hidden by the "Only document changes" filter on the Recent Operations tab. */
const OPERATIONS_OUTPUT_ONLY: ReadonlySet<string> = new Set([
  'crash',
  'export-images',
  'extract-text',
  'export-markdown',
  'export-rtf',
  'convert-docx',
  'convert-epub',
  'convert-autocr',
  'preflight-pdfa',
  'attachment-extract',
  'unlock-rebuild',
  'attachments-hydrate',
  'ocr-prefetch',
]);

export function SettingsModal({ initialTab = 'themes' }: { initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [logsTick, setLogsTick] = useState(0);
  const [opsOnlyDocChanges, setOpsOnlyDocChanges] = useState(true);
  const { theme, prefs } = useAppStore();
  void logsTick;

  useEffect(() => subscribeAudit(() => setLogsTick((t) => t + 1)), []);
  const logs = getLogs();
  const visibleOps = (opsOnlyDocChanges ? logs.filter((e) => !OPERATIONS_OUTPUT_ONLY.has(e.action)) : logs)
    .slice(-100)
    .reverse();

  return (
    <Modal title="Settings" onClose={() => store.closeModal()} wide>
      <div className="modal-tabs" style={{ margin: '-4px 0 0' }}>
        {(
          [
            ['themes', 'Themes & Display'],
            ['mouse', 'Mouse & Keyboard'],
            ['save', 'Save & Export'],
            ['diagnostics', 'Bug & Crash Capture'],
            ['operations', 'Recent Operations'],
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

      {tab === 'save' && (
        <>
          <div className="field">
            <label className="field-label">Text-edit burn resolution — {prefs.burnDpi} DPI</label>
            <select
              className="pe-select"
              value={prefs.burnDpi}
              onChange={(e) => store.setPrefs({ burnDpi: Number(e.target.value) })}
              aria-label="Text-edit burn resolution"
            >
              {!(BURN_DPI_PRESETS as readonly number[]).includes(prefs.burnDpi) && (
                <option value={prefs.burnDpi}>{prefs.burnDpi} DPI — custom</option>
              )}
              <option value={150}>150 DPI — compact files, screen-quality text</option>
              <option value={200}>200 DPI — standard (recommended)</option>
              <option value={300}>300 DPI — print quality</option>
              <option value={400}>400 DPI — maximum fidelity</option>
            </select>
            <span className="hint">
              Applies to pages edited with <b>Edit Text</b>: on save they are rasterized into images so
              your edits are WYSIWYG in every viewer and the old text is unrecoverable. Untouched pages
              keep their selectable text. Higher DPI = crisper text, larger file.
            </span>
          </div>
          <div className="field">
            <label className="field-label">Burned-page JPEG quality — {(prefs.burnJpegQuality * 100).toFixed(0)}%</label>
            <input
              type="range"
              min={0.5}
              max={1}
              step={0.02}
              value={prefs.burnJpegQuality}
              onChange={(e) => store.setPrefs({ burnJpegQuality: Number(e.target.value) })}
              aria-label="Burned-page JPEG quality"
            />
            <span className="hint">
              Compression of the burned pages&apos; image. 92% is the sweet spot; dense text starts
              showing JPEG ringing below ~75%. 100% ≈ visually lossless, biggest files.
            </span>
          </div>
          <div className="field">
            <label className="field-label">Saved PDF name</label>
            <input
              className="pe-input"
              type="text"
              value={prefs.filenamePattern}
              onChange={(e) => store.setPrefs({ filenamePattern: e.target.value })}
              aria-label="Saved PDF filename pattern"
            />
            <span className="hint">
              Preview: {formatExportFileName(prefs.filenamePattern, 'my-file')}.pdf
            </span>
            <span className="hint">
              Tokens: <code>{'{name}'}</code> = original file name, <code>{'{date}'}</code> = today,{' '}
              <code>{'{time}'}</code> = HHmm. Sanitized automatically.
            </span>
            {!isValidFilenamePattern(prefs.filenamePattern) && (
              <span className="hint" style={{ color: 'var(--warning)' }}>
                Pattern falls back to the default (invalid characters or unknown token).
              </span>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button
                className="btn small"
                onClick={() => store.setPrefs({ filenamePattern: DEFAULT_FILENAME_PATTERN })}
              >
                Reset to default
              </button>
            </div>
          </div>
          <p className="hint">
            Persists to localStorage and applies to the next central Save (Ctrl + S). Protect,
            Compress and Unlock outputs keep their fixed <code>-protected / -optimized / …</code>{" "}
            suffixes.
          </p>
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

      {tab === 'operations' && (
        <>
          <label className="check-row">
            <input
              type="checkbox"
              checked={opsOnlyDocChanges}
              onChange={(e) => setOpsOnlyDocChanges(e.target.checked)}
            />
            <span>Only document changes — hide export/extract/convert outputs and crash events</span>
          </label>
          <div className="log-list pe-scroll" aria-label="Recent operations">
            {visibleOps.length === 0 && (
              <div className="log-row">No operations yet — actions you take on the document will appear here.</div>
            )}
            {visibleOps.map((e, i) => (
              <div key={`${e.ts}-${i}`} className="log-row">
                <span style={{ opacity: 0.6 }}>{new Date(e.ts).toLocaleTimeString()}</span>{' '}
                <code>{e.action}</code> <span style={{ opacity: 0.75 }}>{e.target}</span>
                {e.detail ? <span style={{ opacity: 0.6 }}> — {e.detail}</span> : null}
              </div>
            ))}
          </div>
          <p className="hint">
            Entries come from the in-memory audit ring (last 250) and stay on this machine — they are
            cleared with Bug &amp; Crash Capture&apos;s Clear button.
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
