'use client';

// EraserProps — properties for raster 'eraser' annotations: brush size and
// the content-eraser hint. Extracted verbatim from PropertiesPanel.tsx
// (Task 31-B); all store writes arrive via threaded callbacks so this
// component holds no subscriptions.

import type { AnyAnnotation, EraserAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface EraserPropsProps {
  ann: EraserAnnotation;
  set: SetAnnotation;
}

export function EraserProps({ ann, set }: EraserPropsProps) {
  return (
    <>
      <Row label="Brush size">
        <input
          type="number"
          className="pe-input pe-number"
          min={2}
          max={128}
          value={ann.strokeWidth}
          onChange={(e) => set({ strokeWidth: Math.max(2, Math.min(128, Number(e.target.value) || 24)) } as never)}
          aria-label="Content eraser brush size"
        />
      </Row>
      <div className="field-hint">
        Content eraser stroke — opaque white paint that hides page content.
        Annotations stacked above it are not erased; it only covers what is
        painted below it.
      </div>
    </>
  );
}
