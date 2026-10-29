'use client';

// MarkupProps — properties for 'markup' bars: color, thickness (hidden for
// highlight bars) and the snapped-line count. Extracted verbatim from
// PropertiesPanel.tsx (Task 31-B); all store writes arrive via threaded
// callbacks so this component holds no subscriptions.

import type { AnyAnnotation, MarkupAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface MarkupPropsProps {
  ann: MarkupAnnotation;
  set: SetAnnotation;
}

export function MarkupProps({ ann, set }: MarkupPropsProps) {
  return (
    <>
      <Row label="Color">
        <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Markup color" />
      </Row>
      {ann.style !== 'highlight' && (
        <Row label="Thickness">
          <input
            type="number"
            className="pe-input pe-number"
            min={1}
            max={8}
            step={0.5}
            value={ann.thickness}
            onChange={(e) => set({ thickness: Math.max(1, Math.min(8, Number(e.target.value) || 2)) })}
            aria-label="Markup thickness"
          />
        </Row>
      )}
      <Row label="Snapped lines">
        <span className="hint">{ann.lines?.length ?? 'freehand drag'}</span>
      </Row>
    </>
  );
}
