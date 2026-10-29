'use client';

// ShapeProps — properties for 'shape' annotations: stroke color/width, fill,
// opacity, dashed border, the revision-cloud "Bump density" slider (E2E:
// scripts/e2e_cloud_bump.sh — default 1.0, live denser/looser hint, two-way
// store binding) and the vertex count for polyline/polygon/cloud. Extracted
// verbatim from PropertiesPanel.tsx (Task 31-B); all store writes arrive via
// threaded callbacks so this component holds no subscriptions.

import type { AnyAnnotation, ShapeAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface ShapePropsProps {
  ann: ShapeAnnotation;
  set: SetAnnotation;
}

export function ShapeProps({ ann, set }: ShapePropsProps) {
  return (
    <>
      <Row label="Stroke">
        <input type="color" value={ann.strokeColor} onChange={(e) => set({ strokeColor: e.target.value })} aria-label="Stroke color" />
      </Row>
      <Row label="Stroke width">
        <input
          type="number"
          className="pe-input pe-number"
          min={0}
          max={24}
          value={ann.strokeWidth}
          onChange={(e) => set({ strokeWidth: Number(e.target.value) || 1 })}
        />
      </Row>
      <Row label="Fill">
        <select
          className="pe-select"
          value={ann.fillColor}
          onChange={(e) => set({ fillColor: e.target.value })}
          style={{ width: 118 }}
        >
          <option value="transparent">None</option>
          {['#fef08a', '#bbf7d0', '#fecaca', '#bfdbfe', '#e9d5ff', '#111111'].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </Row>
      <Row label="Opacity">
        <input
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={ann.opacity}
          onChange={(e) => set({ opacity: Number(e.target.value) })}
          aria-label="Opacity"
        />
      </Row>
      <Row label="Dashed border">
        <input
          type="checkbox"
          checked={!!ann.dashed}
          onChange={(e) => set({ dashed: e.target.checked })}
          aria-label="Dashed border"
        />
      </Row>
      {ann.shape === 'cloud' && (
        <Row label="Bump density">
          <input
            type="range"
            min={0.5}
            max={2.5}
            step={0.1}
            value={ann.bumpDensity ?? 1}
            onChange={(e) =>
              set({ bumpDensity: Math.max(0.5, Math.min(2.5, Number(e.target.value) || 1)) })
            }
            aria-label="Bump density"
          />
          <span className="hint">
            {(ann.bumpDensity ?? 1) === 1
              ? '1.0× auto'
              : `${(ann.bumpDensity ?? 1).toFixed(1)}× ${(ann.bumpDensity ?? 1) > 1 ? 'denser' : 'looser'}`}
          </span>
        </Row>
      )}
      {(ann.shape === 'polyline' || ann.shape === 'polygon' || ann.shape === 'cloud') && (
        <Row label="Vertices">
          <span className="hint">{ann.points?.length ?? 0}</span>
        </Row>
      )}
    </>
  );
}
