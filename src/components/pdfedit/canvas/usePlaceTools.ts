'use client';

// usePlaceTools — click-to-place objects: dynamic stamp, link, form field and
// sticky note. One pointer-down places the annotation and returns to Select.
// Extracted verbatim from PageCanvas.tsx (behavior-identical move).

import { store } from '@/state/store';
import { logAction } from '@/engine/audit';
import type { ToolDefaults } from '@/state/store';
import { STAMP_PRESET_MAP, type ToolType } from '@/state/types';
import type { DragState, Pt } from './shared';

interface PlaceToolsDeps {
  activeTool: ToolType;
  defaults: ToolDefaults;
  sequenceIndex: number;
  dragRef: { current: DragState | null };
  setEditingId: (id: string | null) => void;
}

export function usePlaceTools(deps: PlaceToolsDeps) {
  const { activeTool, defaults, sequenceIndex, dragRef, setEditingId } = deps;

  /** Down-branch: place on click. Returns true when the event was handled. */
  const onPointerDown = (pt: Pt): boolean => {
    if (activeTool === 'stamp') {
      // Drawboard dynamic stamp — one click places the badge; the date is
      // frozen at insert so exports are deterministic
      const preset = STAMP_PRESET_MAP[defaults.stampPreset];
      const ann = store.addAnnotation({
        type: 'stamp',
        pageIndex: sequenceIndex,
        x: pt.x, y: pt.y,
        width: 150, height: defaults.stampIncludeDate ? 46 : 30,
        preset: defaults.stampPreset,
        color: preset.color,
        bg: '#ffffff',
        fontSize: 14,
        includeDate: defaults.stampIncludeDate,
        dateText: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      });
      store.selectSilent(ann.id);
      logAction('add', `stamp:${defaults.stampPreset}`);
      dragRef.current = null;
      return true;
    }

    if (activeTool === 'link') {
      const ann = store.addAnnotation({
        type: 'link',
        pageIndex: sequenceIndex,
        x: pt.x,
        y: pt.y,
        width: 140,
        height: 24,
        url: 'https://',
      });
      store.setTool('select');
      store.openModal('link', ann.id);
      dragRef.current = null;
      return true;
    }
    if (activeTool === 'formfield') {
      const n = store.getSnapshot().annotations.filter((a) => a.type === 'formfield').length + 1;
      const isCheck = defaults.formFieldType === 'checkbox';
      store.addAnnotation({
        type: 'formfield',
        pageIndex: sequenceIndex,
        x: pt.x,
        y: pt.y,
        width: isCheck ? 18 : 150,
        height: isCheck ? 18 : 24,
        fieldType: defaults.formFieldType,
        name: `field_${n}`,
        value: defaults.formFieldType === 'checkbox' ? false : '',
        options: defaults.formFieldType === 'dropdown' ? ['Option 1', 'Option 2'] : undefined,
        fontSize: 12,
        color: '#111111',
      });
      store.setTool('select');
      dragRef.current = null;
      return true;
    }
    if (activeTool === 'sticky') {
      const ann = store.addAnnotation({
        type: 'sticky',
        pageIndex: sequenceIndex,
        x: pt.x,
        y: pt.y,
        width: 150,
        height: 100,
        text: '',
        color: '#fde68a',
      });
      setEditingId(ann.id);
      store.setTool('select', { selectedAnnotationId: ann.id });
      dragRef.current = null;
      return true;
    }
    return false;
  };

  return { onPointerDown };
}
