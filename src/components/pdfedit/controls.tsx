'use client';

// Shared form controls (Task 40).

import { useState } from 'react';

/**
 * A number input that does not fight the user while typing.
 *
 * The old pattern `value={n} onChange={e => set(Number(e.target.value) || k)}`
 * had two failure modes: clearing the field snapped it back to the fallback
 * mid-edit, and any clamp/fallback in the onChange path rewrote the value the
 * user was still typing. NumberInput keeps the RAW text in local state while
 * the field is focused (so the display always mirrors exactly what was
 * typed), forwards only finite numbers to the parent (empty/invalid partial
 * input is never committed), and drops the raw buffer on blur so the stored
 * value shows again. Parents keep any clamping they had — it now only shapes
 * the stored value, never the keystrokes.
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  className = 'pe-input pe-number',
  ariaLabel,
  id,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  ariaLabel?: string;
  id?: string;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  return (
    <input
      type="number"
      id={id}
      className={className}
      min={min}
      max={max}
      step={step}
      value={raw ?? String(value)}
      aria-label={ariaLabel}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setRaw(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => setRaw(null)}
    />
  );
}
