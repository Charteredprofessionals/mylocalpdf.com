'use client';

// Tiny singleton store for viewport cursor coordinates — kept separate from
// the main app store so pointer-move updates never re-render the app tree.

export interface CursorInfo {
  x: number;
  y: number;
  active: boolean;
}

let cursor: CursorInfo = { x: 0, y: 0, active: false };
const listeners = new Set<() => void>();

export function setCursor(info: CursorInfo) {
  if (
    cursor.active === info.active &&
    Math.abs(cursor.x - info.x) < 0.5 &&
    Math.abs(cursor.y - info.y) < 0.5
  )
    return;
  cursor = info;
  listeners.forEach((l) => l());
}

export function subscribeCursor(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCursor(): CursorInfo {
  return cursor;
}
