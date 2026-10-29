'use client';

// StickyProps — properties for 'sticky' annotations: live-edited note text
// and color. Extracted verbatim from PropertiesPanel.tsx (Task 31-B); all
// store writes arrive via threaded callbacks so this component holds no
// subscriptions.

import type { AnyAnnotation, StickyAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface StickyPropsProps {
  ann: StickyAnnotation;
  set: SetAnnotation;
  updateLive: SetAnnotation;
  commitHistory: () => void;
}

export function StickyProps({ ann, set, updateLive, commitHistory }: StickyPropsProps) {
  return (
    <>
      <div className="field">
        <label className="field-label">Note text</label>
        <textarea
          className="pe-input pe-scroll"
          rows={3}
          value={ann.text}
          onChange={(e) => updateLive({ text: e.target.value } as never)}
          onBlur={commitHistory}
        />
      </div>
      <Row label="Color">
        <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Sticky color" />
      </Row>
    </>
  );
}
