'use client';

// DrawProps — properties for 'draw' (ink) annotations: color, the pen-only
// stroke style picker and stroke width. Extracted verbatim from
// PropertiesPanel.tsx (Task 31-B); all store writes arrive via threaded
// callbacks so this component holds no subscriptions.

import type { AnyAnnotation, DrawAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface DrawPropsProps {
  ann: DrawAnnotation;
  set: SetAnnotation;
}

export function DrawProps({ ann, set }: DrawPropsProps) {
  return (
    <>
      <Row label="Color">
        <input
          type="color"
          value={ann.color}
          onChange={(e) => set({ color: e.target.value } as never)}
          aria-label="Draw color"
        />
      </Row>
      {ann.tool === 'pen' && (
        <Row label="Stroke style">
          <select
            className="pe-input"
            value={ann.style ?? 'solid'}
            onChange={(e) => set({ style: e.target.value } as never)}
            aria-label="Stroke style"
          >
            <option value="solid">Solid</option>
            <option value="dashed">Dashed</option>
            <option value="wavy">Wavy</option>
          </select>
        </Row>
      )}
      <Row label="Stroke width">
        <input
          type="number"
          className="pe-input pe-number"
          min={1}
          max={24}
          step={0.5}
          value={ann.strokeWidth}
          onChange={(e) => set({ strokeWidth: Math.max(1, Math.min(24, Number(e.target.value) || 2.5)) } as never)}
          aria-label="Stroke width"
        />
      </Row>
    </>
  );
}
