'use client';

// FormFieldProps — properties for 'formfield' annotations: field name plus
// the per-fieldType editors (text default value, dropdown options textarea,
// checkbox state). Extracted verbatim from PropertiesPanel.tsx (Task 31-B);
// all store writes arrive via threaded callbacks so this component holds no
// subscriptions.

import type { AnyAnnotation, FormFieldAnnotation } from '@/state/types';
import { Row, type SetAnnotation } from './shared';

interface FormFieldPropsProps {
  ann: FormFieldAnnotation;
  set: SetAnnotation;
}

export function FormFieldProps({ ann, set }: FormFieldPropsProps) {
  return (
    <>
      <Row label="Field name">
        <input
          className="pe-input"
          value={ann.name}
          onChange={(e) => set({ name: e.target.value })}
          style={{ width: 120 }}
        />
      </Row>
      {ann.fieldType === 'text' && (
        <div className="field">
          <label className="field-label">Default value</label>
          <input
            className="pe-input"
            value={String(ann.value ?? '')}
            onChange={(e) => set({ value: e.target.value } as never)}
          />
        </div>
      )}
      {ann.fieldType === 'dropdown' && (
        <div className="field">
          <label className="field-label">Options (one per line)</label>
          <textarea
            className="pe-input pe-scroll"
            rows={3}
            defaultValue={(ann.options ?? []).join('\n')}
            onBlur={(e) =>
              set({ options: e.target.value.split('\n').filter(Boolean) } as never)
            }
          />
        </div>
      )}
      {ann.fieldType === 'checkbox' && (
        <Row label="Checked">
          <input
            type="checkbox"
            checked={ann.value === true}
            onChange={(e) => set({ value: e.target.checked } as never)}
          />
        </Row>
      )}
    </>
  );
}
