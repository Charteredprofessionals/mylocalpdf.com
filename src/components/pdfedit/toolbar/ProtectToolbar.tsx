'use client';

// Protect tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import { Droplets, FileBadge, Hash, LayoutPanelTop, Lock, ScanSearch, ShieldCheck, Signature, Stamp, Unlock, Wand2 } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
// Task 51: lazy — see ExportToolbar (exportActions links pdf-lib).
const ex = (pick: (m: typeof import('../exportActions')) => unknown) =>
  void import('../exportActions').then((m) => void pick(m));
import { ColorPicker } from './shared';

export function ProtectToolbar() {
  const { watermark, bates, headerFooter, activeTool, defaults, fileBytes } = useAppStore();
  const rebuildDecrypted = () => {
    // Unlock-path guard (Bug-Hunt 2026-12-05): rebuild-decrypted exists for
    // ENCRYPTED sources (their only exportable form is a raster rebuild).
    // On an unencrypted document it would rasterize a copy with no annotation
    // covers and no markups — point those users at Save instead.
    if (!fileBytes) return;
    void import('@/engine/protect')
      .then(async (p) => {
        if (await p.isPdfEncrypted(fileBytes)) {
          ex((m) => m.rebuildDecryptedCopy());
        } else {
          store.toast('This document is not encrypted — use Save (Ctrl+S) to download your edited copy');
        }
      })
      .catch(() => store.toast('Could not check encryption — try again'));
  };
  return (
    <div className="toolbar" role="toolbar" aria-label="Protect tools">
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('signature')}>
          <Signature size={15} /> Sign
        </button>
        <button
          className="tool-btn"
          onClick={() => store.openModal('dsc')}
          title="Attach a Digital Signature Certificate (.p12/.pfx) — cryptographic signature for MCA/ROC forms"
        >
          <FileBadge size={15} /> DSC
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
        <button
          className="tool-btn"
          onClick={() => store.openModal('scanclean')}
          title="Clean scan — straighten tilted pages (±12°), whiten dingy backgrounds, optional crisp black-and-white at 150/200/300 DPI"
        >
          <Wand2 size={15} /> Clean scan
        </button>
        <button className="tool-btn" onClick={rebuildDecrypted} title="Download a copy without a password (pages re-rendered as images)">
          <Unlock size={15} /> Rebuild decrypted
        </button>
      </div>
      <div className="toolbar-group">
        <button
          className="tool-btn"
          onClick={() => store.openModal('verifysig')}
          title="Verify signatures — signer, issuer, validity, digest integrity and ByteRange coverage of every /Sig field"
        >
          <ShieldCheck size={15} /> Verify DSC
        </button>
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
