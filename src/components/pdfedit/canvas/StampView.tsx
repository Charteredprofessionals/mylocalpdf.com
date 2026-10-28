'use client';

// StampView — renderer for Drawboard-style dynamic 'stamp' badges.
// Extracted verbatim from PageCanvas.tsx.

import type { ReactNode } from 'react';
import { STAMP_PRESET_MAP, type StampAnnotation } from '@/state/types';

export function stampView(ann: StampAnnotation, zoom: number): ReactNode {
  const preset = STAMP_PRESET_MAP[ann.preset];
  return (
    <div
      className="ann-stamp"
      style={{ borderColor: ann.color, color: ann.color, background: ann.bg }}
      title={`${preset?.label ?? ann.preset} — ${ann.dateText}`}
    >
      <span className="ann-stamp-label" style={{ fontSize: ann.fontSize * zoom }}>
        {preset?.label ?? ann.preset.toUpperCase()}
      </span>
      {ann.includeDate && (
        <span className="ann-stamp-date" style={{ fontSize: Math.max(6, ann.fontSize * 0.55 * zoom) }}>
          {ann.dateText}
        </span>
      )}
    </div>
  );
}
