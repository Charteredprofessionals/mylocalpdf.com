'use client';

// TextProps — properties for 'text' annotations: font family, size, color,
// B/I/align style buttons and the live-edited content textarea. Extracted
// verbatim from PropertiesPanel.tsx (Task 31-B); all store writes arrive via
// threaded callbacks so this component holds no subscriptions.

import {
  FONT_FAMILY_CSS,
  FONT_FAMILY_LABELS,
  FONT_GROUPS,
  type AnyAnnotation,
  type TextAnnotation,
} from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface TextPropsProps {
  ann: TextAnnotation;
  set: SetAnnotation;
  updateLive: SetAnnotation;
  commitHistory: () => void;
}

export function TextProps({ ann, set, updateLive, commitHistory }: TextPropsProps) {
  return (
    <>
      <Row label="Font">
        <select
          className="pe-select"
          value={ann.fontFamily}
          onChange={(e) => set({ fontFamily: e.target.value as never })}
          style={{ width: 152 }}
        >
          {FONT_GROUPS.map(({ group, families }) => (
            <optgroup key={group} label={group}>
              {families.map((f) => (
                <option key={f} value={f}>{FONT_FAMILY_LABELS[f]}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </Row>
      <Row label="Size">
        <input
          type="number"
          className="pe-input pe-number"
          min={6}
          max={96}
          value={ann.fontSize}
          onChange={(e) => set({ fontSize: Number(e.target.value) || 12 })}
        />
      </Row>
      <Row label="Color">
        <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Text color" />
      </Row>
      <Row label="Style">
        <div style={{ display: 'flex', gap: 4 }}>
          <button className={`btn small ${ann.bold ? 'primary' : ''}`} onClick={() => set({ bold: !ann.bold })}>B</button>
          <button className={`btn small ${ann.italic ? 'primary' : ''}`} onClick={() => set({ italic: !ann.italic })}><i>I</i></button>
          {(['left', 'center', 'right'] as const).map((a) => (
            <button key={a} className={`btn small ${ann.align === a ? 'primary' : ''}`} onClick={() => set({ align: a })}>
              {a[0].toUpperCase()}
            </button>
          ))}
        </div>
      </Row>
      <div className="field">
        <label className="field-label">Content</label>
        <textarea
          className="pe-input pe-scroll"
          rows={3}
          value={ann.text}
          onChange={(e) => updateLive({ text: e.target.value } as never)}
          onBlur={commitHistory}
        />
      </div>
      <div className="hint" style={{ fontFamily: FONT_FAMILY_CSS[ann.fontFamily] }}>
        {ann.text ? `“${ann.text.slice(0, 40)}”` : 'Empty text box'}
      </div>
    </>
  );
}
