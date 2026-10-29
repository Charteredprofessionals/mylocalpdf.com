'use client';

// ImageProps — inner rows of the embedded-image card (Select tool over an
// image region): pixel metadata, placement, encoding, replacement status,
// the replacement file picker and the reset button. The surrounding
// <aside>/<h3> chrome stays in PropertiesPanel.tsx (Task 31-B). Store writes
// arrive via threaded callbacks so this component holds no subscriptions;
// the composite/store logic lives in the panel's handleReplaceFile.

import type { ImagePlacement, ImageReplacement } from '@/engine/imageReplace';
import { Row } from './shared';

interface ImagePropsProps {
  selectedImage: { pageIndex: number; imageName: string };
  imgMeta: ImagePlacement | null;
  replacement: ImageReplacement | undefined;
  /** Composite the picked file to the original aspect + install it (toasts on failure). */
  onReplaceFile: (file: File) => Promise<void>;
  /** Remove the replacement and restore the original image. */
  onReset: (id: string) => void;
}

export function ImageProps({ selectedImage, imgMeta, replacement, onReplaceFile, onReset }: ImagePropsProps) {
  const box = imgMeta?.displayRect;
  return (
    <>
      {imgMeta && (
        <>
          <Row label="Pixels">
            <span className="hint">{imgMeta.width} × {imgMeta.height}</span>
          </Row>
          <Row label="Placement">
            <span className="hint">
              {Math.round(box?.x ?? 0)}, {Math.round(box?.y ?? 0)} · {Math.round(box?.width ?? 0)} ×{' '}
              {Math.round(box?.height ?? 0)} pt
            </span>
          </Row>
          <Row label="Encoding">
            <span className="hint">
              {imgMeta.filter || 'raw'} · {imgMeta.colorSpace} · {imgMeta.bitsPerComponent} bpc
            </span>
          </Row>
        </>
      )}
      <Row label="Status">
        <span className="hint" data-testid="image-replace-status">
          {replacement ? `Replaced with ${replacement.fileName}` : 'Original'}
        </span>
      </Row>
      <Row label="Replace">
        <input
          type="file"
          accept="image/png,image/jpeg"
          aria-label="Replacement image file"
          style={{ maxWidth: 172, fontSize: 12 }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f || !selectedImage) return;
            await onReplaceFile(f);
          }}
        />
      </Row>
      {replacement && (
        <Row label="Reset">
          <button
            className="btn small"
            data-testid="image-replace-reset"
            onClick={() => onReset(replacement.id)}
          >
            Restore original
          </button>
        </Row>
      )}
      <p className="hint" style={{ marginTop: 8 }}>
        The saved PDF re-points this image's XObject in place: position and size are kept exactly,
        and the new picture is letterboxed to the original aspect so nothing stretches.
      </p>
    </>
  );
}
