// Annotation schema normalizer — session-restore trust boundary.
// Extracted from store.ts (Task 30 store split, tech-debt #4). Pure function:
// list in, migrated list out; defined values are never touched.

/**
 * Schema migration for restored annotations (additive-field safety net).
 * Older builds persisted annotations before newer fields existed (e.g. callout
 * fillColor/borderWidth). Zustand's migrate is pass-through, so restored
 * objects can carry `undefined` for fields that are typed as required — which
 * made color inputs flip uncontrolled→controlled (React warning) and fed
 * `undefined` into exporter drawing calls. Fill every known-per-type field
 * with the same defaults the creation code uses; defined values are untouched.
 */
import { isSafeLinkUrl } from '@/engine/sanitize';
import type { AnyAnnotation } from './types';
import { STAMP_PRESETS } from './types';

/** Valid text font ids (FontFamilyKey) — restored sessions are coerced to these (SEC-A5). */
const FONT_KEYS: readonly string[] = [
  'calibri', 'arial', 'helvetica', 'verdana', 'times', 'georgia',
  'inter', 'serif', 'mono', 'cursive',
];

export function normalizeAnnotations(list: AnyAnnotation[]): AnyAnnotation[] {
  return list.map((a): AnyAnnotation => {
    switch (a.type) {
      case 'callout':
        return {
          ...a,
          text: a.text ?? '',
          fontSize: a.fontSize ?? 14,
          textColor: a.textColor ?? '#111111',
          fillColor: a.fillColor ?? '#fef9c3',
          strokeColor: a.strokeColor ?? '#ca8a04',
          borderWidth: a.borderWidth ?? 1.5,
        };
      case 'stamp': {
        const preset = STAMP_PRESETS.find((p) => p.id === (a.preset ?? 'approved')) ?? STAMP_PRESETS[0];
        return {
          ...a,
          preset: a.preset ?? 'approved',
          color: a.color ?? preset.color,
          bg: a.bg ?? '#ffffff',
          fontSize: a.fontSize ?? 14,
          includeDate: a.includeDate ?? false,
          dateText: a.dateText ?? '',
        };
      }
      case 'markup':
        return { ...a, color: a.color ?? '#ef4444', thickness: a.thickness ?? 2, lines: a.lines ?? [] };
      case 'draw':
        // style is enum-validated: junk from a tampered session must not reach
        // the ink exporter's style switch (SEC-A5)
        return { ...a, color: a.color ?? '#facc15', strokeWidth: a.strokeWidth ?? 2.5, style: a.style === 'dashed' || a.style === 'wavy' ? a.style : 'solid', points: a.points ?? [] };
      case 'eraser':
        // raster/pixel eraser stroke — restored old-schema sessions must not
        // feed undefined into the renderer/exporter
        return {
          ...a,
          points: a.points ?? [],
          strokeWidth: a.strokeWidth ?? 24,
          created: a.created ?? 0,
          _v: a._v ?? 1,
        };
      case 'text':
        return {
          ...a,
          text: a.text ?? '',
          // Legacy migration: 'garamond' was removed from the font set — coerce
          // restored out-of-union values to 'times' (closest shipped serif).
          // Any other value outside the font registry coerces to 'inter'
          // (SEC-A5: an unknown family would throw at export font lookup).
          fontFamily: (a.fontFamily as string) === 'garamond'
            ? 'times'
            : FONT_KEYS.includes(a.fontFamily as string) ? a.fontFamily : 'inter',
          fontSize: a.fontSize ?? 14,
          color: a.color ?? '#111111',
          bold: a.bold ?? false,
          italic: a.italic ?? false,
          align: a.align ?? 'left',
        };
      case 'shape': {
        const restored = {
          ...a,
          strokeColor: a.strokeColor ?? '#2563eb',
          strokeWidth: a.strokeWidth ?? 2,
          fillColor: a.fillColor ?? 'transparent',
          opacity: a.opacity ?? 1,
          dashed: a.dashed ?? false,
          points: a.points ?? [],
        };
        // revision clouds: bump-density knob (legacy sessions restore as 1 = auto)
        if (a.shape === 'cloud') restored.bumpDensity = a.bumpDensity ?? 1;
        return restored;
      }
      case 'whiteout':
        return { ...a, fill: a.fill ?? '#ffffff', redact: a.redact ?? false };
      case 'link':
        // SEC-B5: re-validate at the trust boundary — a tampered IndexedDB
        // session must not hold a javascript:/data: URL even though every
        // sink re-checks before use.
        return { ...a, url: isSafeLinkUrl(a.url ?? '') ? a.url : '' };
      case 'formfield':
        return { ...a, name: a.name ?? '', fieldType: a.fieldType ?? 'text', value: a.value ?? '' };
      case 'sticky':
        return { ...a, text: a.text ?? '', color: a.color ?? '#fde68a' };
      default:
        return a;
    }
  });
}
