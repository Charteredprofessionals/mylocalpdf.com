'use client';

// WhiteoutProps — properties for 'whiteout' cover boxes: cover color with
// White/Black quick buttons and the true-redaction toggle. Extracted
// verbatim from PropertiesPanel.tsx (Task 31-B); all store writes arrive via
// threaded callbacks so this component holds no subscriptions.

import type { AnyAnnotation, WhiteoutAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface WhiteoutPropsProps {
  ann: WhiteoutAnnotation;
  set: SetAnnotation;
}

export function WhiteoutProps({ ann, set }: WhiteoutPropsProps) {
  return (
    <>
      <Row label="Cover color">
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <input
            type="color"
            value={ann.fill || '#ffffff'}
            onChange={(e) => set({ fill: e.target.value })}
            aria-label="Cover color"
          />
          <button
            className={`btn small ${!ann.fill || ann.fill.toLowerCase() === '#ffffff' ? 'primary' : ''}`}
            onClick={() => set({ fill: '#ffffff' })}
            title="Whiteout (white cover)"
          >
            White
          </button>
          <button
            className={`btn small ${ann.fill?.toLowerCase() === '#000000' ? 'primary' : ''}`}
            onClick={() => set({ fill: '#000000' })}
            title="Redact (black cover)"
          >
            Black
          </button>
        </div>
      </Row>
      <div className="field">
        <label className="field-label" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={!!ann.redact}
            onChange={(e) => set({ redact: e.target.checked })}
            aria-label="True redaction"
          />
          True redaction (remove content on export)
        </label>
        <div className="field-hint">
          {ann.redact
            ? 'Text and form fields under this box are permanently deleted from the exported file — not just covered.'
            : 'Cover only: content stays in the file (still extractable). Enable true redaction to delete it on export.'}
        </div>
      </div>
    </>
  );
}
