'use client';

// StampProps — properties for 'stamp' annotations: preset picker (also sets
// the preset color), border/label + background colors, font size and the
// optional date line. Extracted verbatim from PropertiesPanel.tsx (Task
// 31-B); all store writes arrive via threaded callbacks so this component
// holds no subscriptions.

import { STAMP_PRESETS, type AnyAnnotation, type StampAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface StampPropsProps {
  ann: StampAnnotation;
  set: SetAnnotation;
}

export function StampProps({ ann, set }: StampPropsProps) {
  return (
    <>
      <Row label="Preset">
        <select
          className="pe-select"
          value={ann.preset}
          onChange={(e) => {
            const p = STAMP_PRESETS.find((s) => s.id === e.target.value);
            set(p ? { preset: p.id, color: p.color } : {});
          }}
          aria-label="Stamp preset"
        >
          {STAMP_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </Row>
      <Row label="Color">
        <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Stamp color" />
      </Row>
      <Row label="Background">
        <input type="color" value={ann.bg} onChange={(e) => set({ bg: e.target.value })} aria-label="Stamp background" />
      </Row>
      <Row label="Font size">
        <input
          type="number"
          className="pe-input pe-number"
          min={8}
          max={36}
          value={ann.fontSize}
          onChange={(e) => set({ fontSize: Math.max(8, Math.min(36, Number(e.target.value) || 14)) })}
          aria-label="Stamp font size"
        />
      </Row>
      <Row label="Date line">
        <input
          type="checkbox"
          checked={ann.includeDate}
          onChange={(e) => set({ includeDate: e.target.checked })}
          aria-label="Include date"
        />
      </Row>
      {ann.includeDate && (
        <Row label="Date text">
          <input
            type="text"
            className="pe-input"
            value={ann.dateText ?? ''}
            onChange={(e) => set({ dateText: e.target.value })}
            aria-label="Stamp date text"
          />
        </Row>
      )}
    </>
  );
}
