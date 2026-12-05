// Annotation schema normalizer — session-restore trust boundary.
// Extracted from store.ts (Task 30 store split, tech-debt #4). Pure function:
// list in, migrated list out; defined values are never touched.
//
// Bug-Hunt M-10: the schema fills defaults but a NaN/±Infinity value passes
// every `??` check (IDB's structured clone round-trips non-finite numerics
// verbatim, unlike JSON) and negative/garbage page indices flowed through to
// renderers and exporter math. The boundary now sanitizes numerics: clearly
// invalid values (non-finite) fall back to the field default, and — where the
// caller has page context — annotation pageIndex is clamped into the restored
// page range. Negative positions are deliberately NOT rewritten: several
// coordinate spaces here can be negative legitimately (CropBox-style view
// origins, absolute callout tips), so only non-finite junk is repaired.

import { isSafeLinkUrl } from '@/engine/sanitize';
import type { AnyAnnotation } from './types';
import { STAMP_PRESETS } from './types';

/** Valid text font ids (FontFamilyKey) — restored sessions are coerced to these (SEC-A5). */
const FONT_KEYS: readonly string[] = [
  'calibri', 'arial', 'helvetica', 'verdana', 'times', 'georgia',
  'inter', 'serif', 'mono', 'cursive',
];

/** Non-finite (and non-number) numerics → fallback; defined finite values are
 * untouched. This is the numeric counterpart of the `??` defaults below. */
function num(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** pageIndex: non-finite/garbage → 0; with page context, clamped into
 * [0, pageCount-1] (a restored page index outside the restored page list
 * would orphan the annotation and poison per-page grouping and export math). */
function clampPageIndex(pageIndex: number | undefined, pageCount?: number): number {
  const idx = typeof pageIndex === 'number' && Number.isFinite(pageIndex)
    ? Math.trunc(pageIndex)
    : 0;
  if (pageCount === undefined || pageCount <= 0) return idx;
  return Math.max(0, Math.min(pageCount - 1, idx));
}

type Point = { x: number; y: number };

/** Repair a point only when needed — stable reference otherwise. */
function sanePoint(p: Point | undefined): Point {
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return p;
  return { x: num(p?.x, 0), y: num(p?.y, 0) };
}

/** Repair a point list only when needed — stable reference otherwise (freehand
 * strokes can carry tens of thousands of points; copying all of them on every
 * restore would be wasteful when none are corrupt). */
function sanePoints(points: Point[] | undefined): Point[] {
  if (!Array.isArray(points)) return [];
  let fixed: Point[] | null = null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) continue;
    fixed ??= points.slice();
    fixed[i] = sanePoint(p);
  }
  return fixed ?? points;
}

type Rect = { x: number; y: number; width: number; height: number };

/** Repair a rect (markup text-snap bars) only when needed. */
function saneRect(r: Rect | undefined): Rect {
  if (r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.width) && Number.isFinite(r.height)) {
    return r;
  }
  return { x: num(r?.x, 0), y: num(r?.y, 0), width: num(r?.width, 0), height: num(r?.height, 0) };
}

/**
 * Schema migration for restored annotations (additive-field safety net).
 * Older builds persisted annotations before newer fields existed (e.g. callout
 * fillColor/borderWidth). Zustand's migrate is pass-through, so restored
 * objects can carry `undefined` for fields that are typed as required — which
 * made color inputs flip uncontrolled→controlled (React warning) and fed
 * `undefined` into exporter drawing calls. Fill every known-per-type field
 * with the same defaults the creation code uses; defined values are untouched.
 *
 * `pageCount` (Bug-Hunt M-10): when the caller knows the restored page count,
 * annotation pageIndex values are clamped into it; call it without the
 * argument only where no page list exists yet.
 */
export function normalizeAnnotations(list: AnyAnnotation[], pageCount?: number): AnyAnnotation[] {
  if (!Array.isArray(list)) return []; // tampered payload — nothing sane to migrate
  return list
    .filter((a): a is AnyAnnotation => !!a && typeof a === 'object')
    .map((a): AnyAnnotation => {
      // shared base: geometry + page index (numeric trust boundary for every type)
      const base = {
        ...a,
        pageIndex: clampPageIndex(a.pageIndex, pageCount),
        x: num(a.x, 0),
        y: num(a.y, 0),
        width: num(a.width, 0),
        height: num(a.height, 0),
      };
      switch (base.type) {
        case 'callout':
          return {
            ...base,
            text: base.text ?? '',
            fontSize: num(base.fontSize, 14),
            textColor: base.textColor ?? '#111111',
            fillColor: base.fillColor ?? '#fef9c3',
            strokeColor: base.strokeColor ?? '#ca8a04',
            borderWidth: num(base.borderWidth, 1.5),
            // absolute display-space leader points (M-10: non-finite junk → 0)
            tipX: num(base.tipX, 0),
            tipY: num(base.tipY, 0),
            kneeX: num(base.kneeX, 0),
            kneeY: num(base.kneeY, 0),
          };
        case 'stamp': {
          const preset = STAMP_PRESETS.find((p) => p.id === (base.preset ?? 'approved')) ?? STAMP_PRESETS[0];
          return {
            ...base,
            preset: base.preset ?? 'approved',
            color: base.color ?? preset.color,
            bg: base.bg ?? '#ffffff',
            fontSize: num(base.fontSize, 14),
            includeDate: base.includeDate ?? false,
            dateText: base.dateText ?? '',
          };
        }
        case 'markup':
          return {
            ...base,
            color: base.color ?? '#ef4444',
            thickness: num(base.thickness, 2),
            lines: Array.isArray(base.lines) ? base.lines.map(saneRect) : [],
          };
        case 'draw':
          // style is enum-validated: junk from a tampered session must not reach
          // the ink exporter's style switch (SEC-A5)
          return {
            ...base,
            color: base.color ?? '#facc15',
            strokeWidth: num(base.strokeWidth, 2.5),
            style: base.style === 'dashed' || base.style === 'wavy' ? base.style : 'solid',
            points: sanePoints(base.points),
          };
        case 'eraser':
          // raster/pixel eraser stroke — restored old-schema sessions must not
          // feed undefined into the renderer/exporter
          return {
            ...base,
            points: sanePoints(base.points),
            strokeWidth: num(base.strokeWidth, 24),
            created: num(base.created, 0),
            _v: base._v ?? 1,
          };
        case 'text':
          return {
            ...base,
            text: base.text ?? '',
            // Legacy migration: 'garamond' was removed from the font set — coerce
            // restored out-of-union values to 'times' (closest shipped serif).
            // Any other value outside the font registry coerces to 'inter'
            // (SEC-A5: an unknown family would throw at export font lookup).
            fontFamily: (base.fontFamily as string) === 'garamond'
              ? 'times'
              : FONT_KEYS.includes(base.fontFamily as string) ? base.fontFamily : 'inter',
            fontSize: num(base.fontSize, 14),
            color: base.color ?? '#111111',
            bold: base.bold ?? false,
            italic: base.italic ?? false,
            align: base.align ?? 'left',
          };
        case 'shape': {
          const restored = {
            ...base,
            strokeColor: base.strokeColor ?? '#2563eb',
            strokeWidth: num(base.strokeWidth, 2),
            fillColor: base.fillColor ?? 'transparent',
            opacity: num(base.opacity, 1),
            dashed: base.dashed ?? false,
            points: sanePoints(base.points),
          };
          // revision clouds: bump-density knob (legacy sessions restore as 1 = auto)
          if (base.shape === 'cloud') restored.bumpDensity = num(base.bumpDensity, 1);
          return restored;
        }
        case 'whiteout':
          return { ...base, fill: base.fill ?? '#ffffff', redact: base.redact ?? false };
        case 'link':
          // SEC-B5: re-validate at the trust boundary — a tampered IndexedDB
          // session must not hold a javascript:/data: URL even though every
          // sink re-checks before use.
          return { ...base, url: isSafeLinkUrl(base.url ?? '') ? base.url : '' };
        case 'formfield':
          return {
            ...base,
            name: base.name ?? '',
            fieldType: base.fieldType ?? 'text',
            value: base.value ?? '',
            // creation default lives in usePlaceTools (fontSize 12)
            fontSize: num(base.fontSize, 12),
          };
        case 'sticky':
          return { ...base, text: base.text ?? '', color: base.color ?? '#fde68a' };
        default:
          return base;
      }
    });
}
