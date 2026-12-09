'use client';

// FormAndLink — renderers for 'link' chips and 'formfield' widgets (text
// input / checkbox / dropdown). Extracted verbatim from PageCanvas.tsx.

import type { ReactNode } from 'react';
import { Link2 } from 'lucide-react';
import { store } from '@/state/store';
import { sanitizeLinkUrl } from '@/engine/sanitize';
import type { AnyAnnotation, FormFieldAnnotation, LinkAnnotation } from '@/state/types';

export function linkView(ann: LinkAnnotation): ReactNode {
  return (
    <div
      className="ann-link"
      onDoubleClick={() => {
        const u = sanitizeLinkUrl(ann.url);
        if (u) window.open(u, '_blank', 'noopener,noreferrer'); // noreferrer added (task 82 HIGH)
      }}
      title={`${ann.url} — double-click to open`}
    >
      <Link2 size={13} />
    </div>
  );
}

export function formFieldView(ann: FormFieldAnnotation, selected: boolean): ReactNode {
  if (ann.fieldType === 'checkbox') {
    return (
      <input
        type="checkbox"
        className="ann-formfield"
        checked={ann.value === true}
        onChange={(e) => store.updateAnnotation(ann.id, { value: e.target.checked } as Partial<AnyAnnotation>)}
        onPointerDown={(e) => e.stopPropagation()}
        aria-label={ann.name}
      />
    );
  }
  if (ann.fieldType === 'dropdown') {
    return (
      <select
        className="ann-formfield"
        value={String(ann.value ?? '')}
        onChange={(e) => store.updateAnnotation(ann.id, { value: e.target.value } as Partial<AnyAnnotation>)}
        onPointerDown={(e) => e.stopPropagation()}
        aria-label={ann.name}
      >
        {(ann.options ?? []).map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      type="text"
      className="ann-formfield"
      value={String(ann.value ?? '')}
      placeholder={selected ? 'Field value…' : ann.name}
      onChange={(e) => store.updateAnnotationLive(ann.id, { value: e.target.value } as Partial<AnyAnnotation>)}
      onBlur={() => store.commitAnnotationHistory()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      aria-label={ann.name}
    />
  );
}
