'use client';

// shared — tiny building blocks for the per-annotation-type property sections
// under properties/. Extracted verbatim from PropertiesPanel.tsx (Task 31-B).

import type { AnyAnnotation } from '@/state/types';

/** Label + control line used by every properties section. */
export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="prop-row">
      <label>{label}</label>
      {children}
    </div>
  );
}

/**
 * Update callback threaded from the panel into each section — patches the
 * selected annotation through store.updateAnnotation. Deliberately kept as
 * the same `Partial<AnyAnnotation>` signature the panel used so every
 * handler (including the `as never` casts) is unchanged from the pre-split
 * code.
 */
export type SetAnnotation = (patch: Partial<AnyAnnotation>) => void;
