'use client';

// cropOverlays — crop-tool visuals that float above the page: the dimming
// shade around the active rect and the pending-crop confirmation bar.
// Extracted verbatim from PageCanvas.tsx (behavior-identical move).

import type { ReactNode } from 'react';
import { store } from '@/state/store';
import { logAction } from '@/engine/audit';
import type { CropRect } from '@/state/types';

/** Dim everything outside the crop rect + dashed outline (visual only). */
export function cropShadeOverlay(
  cropShown: CropRect,
  zoom: number,
  cssW: number,
  cssH: number,
): ReactNode {
  const rx = Math.max(0, cropShown.x) * zoom;
  const ry = Math.max(0, cropShown.y) * zoom;
  const rw = Math.min(cssW - rx, cropShown.width * zoom);
  const rh = Math.min(cssH - ry, cropShown.height * zoom);
  const dim = { position: 'absolute' as const, background: 'rgba(15,18,25,0.45)', pointerEvents: 'none' as const };
  return (
    <>
      <div style={{ ...dim, left: 0, top: 0, width: '100%', height: Math.max(0, ry) }} />
      <div style={{ ...dim, left: 0, top: ry + rh, width: '100%', height: Math.max(0, cssH - ry - rh) }} />
      <div style={{ ...dim, left: 0, top: ry, width: Math.max(0, rx), height: rh }} />
      <div style={{ ...dim, left: rx + rw, top: ry, width: Math.max(0, cssW - rx - rw), height: rh }} />
      <div
        style={{
          position: 'absolute', left: rx, top: ry, width: rw, height: rh,
          border: '1.5px dashed var(--accent, #4c8dff)', pointerEvents: 'none', zIndex: 60,
        }}
      />
    </>
  );
}

/** Pending-crop confirm bar (This page / All pages / Cancel). */
export function cropConfirmBar(
  cropConfirm: CropRect,
  sequenceIndex: number,
  onClose: () => void,
): ReactNode {
  return (
    <div className="crop-confirm" data-no-drag>
      <span className="crop-confirm-label">
        Crop {Math.round(cropConfirm.width)} × {Math.round(cropConfirm.height)} pt
      </span>
      <button
        className="btn small primary"
        onClick={() => {
          store.setPageCrop(sequenceIndex, cropConfirm);
          onClose();
          store.setTool('select');
          logAction('crop', `page ${sequenceIndex + 1}`);
        }}
      >
        This page
      </button>
      <button
        className="btn small"
        onClick={() => {
          store.setAllPagesCrop(cropConfirm);
          onClose();
          store.setTool('select');
          logAction('crop-all', `${store.getSnapshot().pages.length} pages`);
        }}
      >
        All pages
      </button>
      <button className="btn small ghost" onClick={onClose}>Cancel</button>
    </div>
  );
}
