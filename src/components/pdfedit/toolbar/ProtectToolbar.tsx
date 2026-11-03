'use client';

// Protect tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import { Droplets, Hash, LayoutPanelTop, Lock, ScanSearch, Signature, Stamp, Unlock } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
// Task 51: lazy — see ExportToolbar (exportActions links pdf-lib).
const ex = (pick: (m: typeof import('../exportActions')) => unknown) =>
  void import('../exportActions').then((m) => void pick(m));
import { ColorPicker } from './shared';

export function ProtectToolbar() {
  const { watermark, bates, headerFooter, activeTool, defaults } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="Protect tools">
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('signature')}>
          <Signature size={15} /> Sign
        </button>
        <button
          className={`tool-btn ${activeTool === 'redact' ? 'active' : ''}`}
          onClick={() => store.setTool('redact')}
          title="Redact — covers content with an opaque BLACK box. Drag a box to place it, drag the box to move it, drag the handles to resize."
        >
          <Stamp size={15} /> Redact
        </button>
        {activeTool === 'redact' && (
          <ColorPicker
            value={defaults.redactColor}
            onChange={(v) => store.setDefaults({ redactColor: v })}
            title="Redaction color"
          />
        )}
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('protect')} title="AES-256 password encryption">
          <Lock size={15} /> Protect
        </button>
        <button className="tool-btn" onClick={() => store.openModal('advancedocr')} title="Recognize scanned pages — burn an invisible, searchable text layer">
          <ScanSearch size={15} /> Advanced OCR
        </button>
        <button className="tool-btn" onClick={() => ex((m) => m.rebuildDecryptedCopy())} title="Download a copy without a password (pages re-rendered as images)">
          <Unlock size={15} /> Rebuild decrypted
        </button>
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('watermark')}>
          <Droplets size={15} /> Watermark{watermark ? ' ✓' : ''}
        </button>
        <button className="tool-btn" onClick={() => store.openModal('bates')}>
          <Hash size={15} /> Bates{bates ? ' ✓' : ''}
        </button>
        <button className="tool-btn" onClick={() => store.openModal('headerfooter')}>
          <LayoutPanelTop size={15} /> Header/footer{headerFooter ? ' ✓' : ''}
        </button>
      </div>
      <span className="hint" style={{ marginLeft: 6 }}>
        Watermark, Bates &amp; header/footer apply losslessly on export; Protect creates an AES-256 encrypted copy.
      </span>
    </div>
  );
}
