'use client';

// CalloutProps — properties for 'callout' annotations: live-edited callout
// text, text/box/border colors, border (leader) width, font size and the
// handle hint. Extracted verbatim from PropertiesPanel.tsx (Task 31-B); all
// store writes arrive via threaded callbacks so this component holds no
// subscriptions.

import type { AnyAnnotation, CalloutAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface CalloutPropsProps {
  ann: CalloutAnnotation;
  set: SetAnnotation;
  updateLive: SetAnnotation;
  commitHistory: () => void;
}

export function CalloutProps({ ann, set, updateLive, commitHistory }: CalloutPropsProps) {
  return (
    <>
      <div className="field">
        <label className="field-label">Callout text</label>
        <textarea
          className="pe-input pe-scroll"
          rows={3}
          value={ann.text}
          onChange={(e) => updateLive({ text: e.target.value } as never)}
          onBlur={commitHistory}
        />
      </div>
      <Row label="Text color">
        <input type="color" value={ann.textColor ?? '#111111'} onChange={(e) => set({ textColor: e.target.value })} aria-label="Callout text color" />
      </Row>
      <Row label="Box fill">
        <input type="color" value={ann.fillColor ?? '#fef9c3'} onChange={(e) => set({ fillColor: e.target.value })} aria-label="Callout fill" />
      </Row>
      <Row label="Border & leader">
        <input type="color" value={ann.strokeColor ?? '#ca8a04'} onChange={(e) => set({ strokeColor: e.target.value })} aria-label="Callout border color" />
      </Row>
      <Row label="Border width">
        <input
          type="number"
          className="pe-input pe-number"
          min={0.5}
          max={6}
          step={0.5}
          value={ann.borderWidth ?? 1.5}
          onChange={(e) => set({ borderWidth: Math.max(0.5, Math.min(6, Number(e.target.value) || 1.5)) })}
          aria-label="Callout border width"
        />
      </Row>
      <Row label="Font size">
        <input
          type="number"
          className="pe-input pe-number"
          min={8}
          max={36}
          value={ann.fontSize}
          onChange={(e) => set({ fontSize: Math.max(8, Math.min(36, Number(e.target.value) || 12)) })}
          aria-label="Callout font size"
        />
      </Row>
      <div className="field-hint">
        Drag the round tip handle to point at content; the elbow handle bends the leader.
      </div>
    </>
  );
}
