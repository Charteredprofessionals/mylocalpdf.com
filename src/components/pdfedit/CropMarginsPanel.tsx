'use client';

// CropMarginsPanel — margins-based crop (Organize → "Crop margins ▾" submenu).
// Trims fixed margins (points) off the edges of every targeted page — all,
// odd (1st/3rd/…) or even (2nd/4th/…) — replacing those pages' crop rect.
// Includes a live schematic plus an on-page preview of the current page
// (store.cropMarginsPreview) so users see the effect before applying.
// Applied crops render on-canvas and export as /CropBox (applyCropBox).

import { useEffect, useMemo, useState } from 'react';
import { Crop } from 'lucide-react';
import { logAction } from '@/engine/audit';
import { cropFromMargins, effectiveDims } from '@/engine/geometry';
import { store, useAppStore } from '@/state/store';

export type CropScope = 'all' | 'odd' | 'even';

const SCOPES: Array<{ id: CropScope; label: string }> = [
  { id: 'all', label: 'All Pages' },
  { id: 'odd', label: 'Odd Pages' },
  { id: 'even', label: 'Even Pages' },
];

type MarginKey = 'top' | 'bottom' | 'left' | 'right';

function MarginField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="cm-field">
      <span>{label}</span>
      <input
        className="pe-input"
        type="number"
        min={0}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
      />
    </label>
  );
}

export function CropMarginsPanel({
  currentPageIndex,
  onDone,
}: {
  currentPageIndex: number;
  onDone: () => void;
}) {
  const { pages } = useAppStore();
  const [margins, setMargins] = useState<Record<MarginKey, string>>({
    top: '0',
    bottom: '0',
    left: '0',
    right: '0',
  });
  const [scope, setScope] = useState<CropScope>('all');

  const num = useMemo(
    () => ({
      top: parseFloat(margins.top) || 0,
      bottom: parseFloat(margins.bottom) || 0,
      left: parseFloat(margins.left) || 0,
      right: parseFloat(margins.right) || 0,
    }),
    [margins],
  );

  const targeted = useMemo(
    () =>
      pages
        .map((p, i) => ({ p, i }))
        .filter(({ i }) => scope === 'all' || (scope === 'odd' ? i % 2 === 0 : i % 2 === 1)),
    [pages, scope],
  );

  // smallest kept area across targeted pages (validation info for mixed sizes)
  const worst = useMemo(() => {
    let w = Infinity;
    let h = Infinity;
    for (const { p } of targeted) {
      const eff = effectiveDims(p.width, p.height, p.rotation);
      const r = cropFromMargins(eff.width, eff.height, num);
      w = Math.min(w, r.width);
      h = Math.min(h, r.height);
    }
    return { w, h };
  }, [targeted, num]);

  const current = pages[currentPageIndex];
  const currentRect = useMemo(() => {
    if (!current) return null;
    const eff = effectiveDims(current.width, current.height, current.rotation);
    return cropFromMargins(eff.width, eff.height, num);
  }, [current, num]);

  // live on-page preview of the pending crop — cleared when the panel closes
  useEffect(() => {
    if (!currentRect) return;
    store.setCropMarginsPreview({ pageIndex: currentPageIndex, rect: currentRect });
    return () => store.setCropMarginsPreview(null);
  }, [currentPageIndex, currentRect]);

  const tooSmall = worst.w < 24 || worst.h < 24;

  const apply = () => {
    if (tooSmall || targeted.length === 0) return;
    store.setCropMargins(num, scope);
    logAction(
      'crop-margins',
      `${scope} · ${targeted.length} page(s) · T${num.top} B${num.bottom} L${num.left} R${num.right}`,
    );
    onDone();
  };

  const eff = current ? effectiveDims(current.width, current.height, current.rotation) : null;
  const boxH = 96;
  const boxW = eff ? Math.round(Math.min(180, (eff.width / eff.height) * boxH)) : 180;

  return (
    <div className="crop-margins" data-no-drag>
      <h3>Crop margins <span className="cm-unit">(points)</span></h3>
      <p className="cm-sub">Trims each edge inward on the targeted pages.</p>

      <div className="cm-grid">
        <MarginField label="Top margin" value={margins.top} onChange={(v) => setMargins((m) => ({ ...m, top: v }))} />
        <MarginField label="Bottom margin" value={margins.bottom} onChange={(v) => setMargins((m) => ({ ...m, bottom: v }))} />
        <MarginField label="Left margin" value={margins.left} onChange={(v) => setMargins((m) => ({ ...m, left: v }))} />
        <MarginField label="Right margin" value={margins.right} onChange={(v) => setMargins((m) => ({ ...m, right: v }))} />
      </div>

      <div className="cm-scope" role="radiogroup" aria-label="Apply crop to">
        {SCOPES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={scope === s.id}
            className={scope === s.id ? 'active' : ''}
            onClick={() => setScope(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="cm-schematic" aria-hidden="true">
        <div className="cm-page" style={{ width: boxW, height: boxH }}>
          <div className="cm-band h" style={{ top: 0, height: Math.min(boxH / 2 - 4, (num.top / (eff?.height || 1)) * boxH) }} />
          <div className="cm-band h" style={{ bottom: 0, height: Math.min(boxH / 2 - 4, (num.bottom / (eff?.height || 1)) * boxH) }} />
          <div className="cm-band v" style={{ left: 0, width: Math.min(boxW / 2 - 4, (num.left / (eff?.width || 1)) * boxW) }} />
          <div className="cm-band v" style={{ right: 0, width: Math.min(boxW / 2 - 4, (num.right / (eff?.width || 1)) * boxW) }} />
          <div className="cm-keep" style={{ inset: 0 }} />
        </div>
      </div>

      <p className="cm-meta">
        {targeted.length} page{targeted.length === 1 ? '' : 's'} targeted
        {scope !== 'all' ? ' (1-based numbering)' : ''} · result ≥{' '}
        <strong>{Math.round(worst.w)} × {Math.round(worst.h)} pt</strong>
      </p>
      {tooSmall && <p className="cm-warn">Margins nearly consume the page — increase kept area or reduce margins.</p>}

      <button className="btn small primary cm-apply" onClick={apply} disabled={tooSmall || targeted.length === 0}>
        <Crop size={14} /> Apply Crop to Document
      </button>
    </div>
  );
}
