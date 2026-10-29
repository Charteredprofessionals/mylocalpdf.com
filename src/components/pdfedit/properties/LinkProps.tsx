'use client';

// LinkProps — properties for 'link' annotations: the target URL field.
// Extracted verbatim from PropertiesPanel.tsx (Task 31-B); all store writes
// arrive via threaded callbacks so this component holds no subscriptions.

import type { AnyAnnotation, LinkAnnotation } from '@/state/types';
import type { SetAnnotation } from './shared';

interface LinkPropsProps {
  ann: LinkAnnotation;
  set: SetAnnotation;
}

export function LinkProps({ ann, set }: LinkPropsProps) {
  return (
    <div className="field">
      <label className="field-label">Target URL</label>
      <input
        className="pe-input"
        value={ann.url}
        onChange={(e) => set({ url: e.target.value })}
        placeholder="https://…"
      />
    </div>
  );
}
