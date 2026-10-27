'use client';

// SignatureModal — 3 modes: Draw / Type / Upload. Spec: docs/PRD.md §6.

import { useRef, useState } from 'react';
import { Eraser, Upload } from 'lucide-react';
import { store } from '@/state/store';
import { Modal } from './Modal';
import { logAction } from '@/engine/audit';
import { validateImageFile } from '@/engine/sanitize';

type Mode = 'draw' | 'type' | 'upload';

export function SignatureModal() {
  const [mode, setMode] = useState<Mode>('draw');
  const [typed, setTyped] = useState('');
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [inkColor, setInkColor] = useState('#0f172a');
  const [penWidth, setPenWidth] = useState(2.5);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  const ctxOf = () => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (!canvas.dataset.init) {
      canvas.width = 640;
      canvas.height = 240;
      canvas.dataset.init = '1';
    }
    return ctx;
  };

  const pos = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const start = (e: React.PointerEvent) => {
    const ctx = ctxOf();
    if (!ctx) return;
    drawing.current = true;
    const p = pos(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = penWidth * 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 0.1, p.y + 0.1);
    ctx.stroke();
    setHasInk(true);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ctxOf();
    if (!ctx) return;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const end = () => {
    drawing.current = false;
  };
  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const buildDataUrl = (): string | null => {
    if (mode === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas || !hasInk) return null;
      return canvas.toDataURL('image/png');
    }
    if (mode === 'type') {
      if (!typed.trim()) return null;
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = inkColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '110px "Segoe Script", "Brush Script MT", "LXGW WenKai", cursive';
      ctx.fillText(typed.trim(), canvas.width / 2, canvas.height / 2);
      return canvas.toDataURL('image/png');
    }
    return uploaded;
  };

  const apply = () => {
    const dataUrl = buildDataUrl();
    if (!dataUrl) {
      store.toast('Nothing to insert — draw, type or upload a signature first');
      return;
    }
    const s = store.getSnapshot();
    const page = s.pages[s.currentPageIndex];
    if (!page) return;
    const effW = page.rotation === 90 || page.rotation === 270 ? page.height : page.width;
    const effH = page.rotation === 90 || page.rotation === 270 ? page.width : page.height;
    const w = Math.min(180, effW * 0.4);
    const h = w * 0.4;
    store.addAnnotation({
      type: 'signature',
      pageIndex: s.currentPageIndex,
      x: (effW - w) / 2,
      y: (effH - h) / 2,
      width: w,
      height: h,
      dataUrl,
      mimeType: 'image/png',
    });
    store.setTool('select');
    store.closeModal();
    logAction('insert-signature', `page ${s.currentPageIndex + 1}`);
    store.toast('Signature inserted — drag to position');
  };

  return (
    <Modal
      title="Insert signature"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button className="btn primary" onClick={apply}>Insert signature</button>
        </>
      }
    >
      <div className="modal-tabs" style={{ margin: '-2px 0 2px' }}>
        {(['draw', 'type', 'upload'] as const).map((m) => (
          <button key={m} className={`modal-tab ${mode === m ? 'active' : ''}`} onClick={() => setMode(m)}>
            {m === 'draw' ? 'Draw' : m === 'type' ? 'Type' : 'Upload'}
          </button>
        ))}
      </div>

      {mode === 'draw' && (
        <>
          <canvas
            ref={canvasRef}
            className="signature-pad"
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerLeave={end}
            aria-label="Signature drawing pad"
          />
          <div className="prop-row">
            <label className="field-label" style={{ marginBottom: 0 }}>Ink</label>
            <input type="color" value={inkColor} onChange={(e) => setInkColor(e.target.value)} aria-label="Ink color" />
            <label className="field-label" style={{ marginBottom: 0 }}>Pen width</label>
            <input
              type="range"
              min={1}
              max={6}
              step={0.5}
              value={penWidth}
              onChange={(e) => setPenWidth(Number(e.target.value))}
              aria-label="Pen width"
            />
            <button className="btn small" onClick={clear}>
              <Eraser size={13} /> Clear
            </button>
          </div>
        </>
      )}

      {mode === 'type' && (
        <>
          <input
            className="sig-type-input"
            placeholder="Type your name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label="Type signature text"
          />
          <div className="prop-row">
            <label className="field-label" style={{ marginBottom: 0 }}>Ink</label>
            <input type="color" value={inkColor} onChange={(e) => setInkColor(e.target.value)} aria-label="Ink color" />
          </div>
        </>
      )}

      {mode === 'upload' && (
        <>
          <input
            type="file"
            accept="image/png,image/jpeg"
            hidden
            id="sig-upload-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              // R4: shared MIME + size gate (mirrors the toolbar image path).
              const problem = validateImageFile(file);
              if (problem) {
                store.toast(problem);
                e.target.value = '';
                return;
              }
              const reader = new FileReader();
              reader.onload = () => setUploaded(String(reader.result));
              reader.readAsDataURL(file);
              e.target.value = '';
            }}
          />
          <button
            className="btn"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => document.getElementById('sig-upload-input')?.click()}
          >
            <Upload size={14} /> Choose PNG / JPG
          </button>
          {uploaded && (
            <div className="sig-preview">
              <img src={uploaded} alt="Signature preview" />
            </div>
          )}
        </>
      )}

      <p className="hint">
        The signature is inserted as a transparent PNG stamp at the center of the current page.
        Drag to reposition, resize with the corner handles.
      </p>
    </Modal>
  );
}
