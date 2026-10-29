'use client';

// PropertiesPanel — context-sensitive properties for the selected annotation.
// Spec: docs/WORKFLOW.md (right sidebar)
//
// Task 31-B: the per-annotation-type property blocks now live in
// ./properties/*Props.tsx as plain section components. This file stays the
// single store subscriber: it keeps the propertiesOpen gate, the embedded
// image-meta lookup, the shared header + Position/Size rows and the z-order
// action buttons, and threads the selected annotation plus update callbacks
// into the sections (props only — no store reads moved, so re-render
// behavior is identical to the pre-split panel).

import { ArrowUpToLine, Copy, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { store, useAppStore } from '@/state/store';
import { analyzePageImages, compositeImageReplacement, type ImagePlacement } from '@/engine/imageReplace';
import type { AnyAnnotation } from '@/state/types';
import { CalloutProps } from './properties/CalloutProps';
import { DrawProps } from './properties/DrawProps';
import { EraserProps } from './properties/EraserProps';
import { FormFieldProps } from './properties/FormFieldProps';
import { ImageProps } from './properties/ImageProps';
import { LinkProps } from './properties/LinkProps';
import { MarkupProps } from './properties/MarkupProps';
import { Row } from './properties/shared';
import { ShapeProps } from './properties/ShapeProps';
import { StampProps } from './properties/StampProps';
import { StickyProps } from './properties/StickyProps';
import { TextProps } from './properties/TextProps';
import { WhiteoutProps } from './properties/WhiteoutProps';

export function PropertiesPanel() {
  const { selectedAnnotationId, annotations, propertiesOpen, selectedImage, imageReplacements, fileBytes } = useAppStore();
  const ann = annotations.find((a) => a.id === selectedAnnotationId);

  // Task 26: metadata for the selected embedded image (lightbox-free lookup
  // through the shared cached analysis). Meta is keyed by selection so a stale
  // async result never renders for the wrong image — no synchronous reset needed.
  const [imgMetaState, setImgMetaState] = useState<{ key: string; meta: ImagePlacement | null }>({
    key: '',
    meta: null,
  });
  const selKey = selectedImage ? `${selectedImage.pageIndex}/${selectedImage.imageName}` : '';
  useEffect(() => {
    let dead = false;
    if (!selectedImage || !fileBytes) return;
    const key = selKey;
    void analyzePageImages(fileBytes, selectedImage.pageIndex).then((imgs) => {
      if (!dead) setImgMetaState({ key, meta: imgs.find((i) => i.name === selectedImage.imageName) ?? null });
    });
    return () => {
      dead = true;
    };
  }, [selKey, fileBytes]);
  const imgMeta = imgMetaState.key === selKey ? imgMetaState.meta : null;

  if (!propertiesOpen) return null;

  // ---- embedded-image card (Select tool over an image region) ----
  if (selectedImage) {
    const replacement = imageReplacements.find(
      (r) => r.pageIndex === selectedImage.pageIndex && r.imageName === selectedImage.imageName,
    );
    // Composite the picked file onto the original placement's aspect, then
    // install it as the replacement (body moved verbatim from the pre-split
    // file input's onChange, including the failure toast).
    const handleReplaceFile = async (file: File) => {
      try {
        const box = imgMeta?.displayRect;
        const aspect = box && box.height > 0 ? box.width / box.height : 0;
        const dataUrl = await compositeImageReplacement(file, aspect);
        store.addImageReplacement({
          pageIndex: selectedImage.pageIndex,
          imageName: selectedImage.imageName,
          bbox: box ?? { x: 0, y: 0, width: 0, height: 0 },
          dataUrl,
          fileName: file.name,
        });
        store.toast('Image replaced — the saved copy gets the new pixels in place');
      } catch (err) {
        store.toast(`Replace failed: ${err instanceof Error ? err.message : 'unknown'}`);
      }
    };
    return (
      <aside className="properties-panel pe-scroll" aria-label="Properties panel">
        <h3>
          Properties — image {selectedImage.imageName}
          <button className="mini-btn" onClick={() => store.selectImage(null)} aria-label="Close properties">
            <X size={13} />
          </button>
        </h3>
        <ImageProps
          selectedImage={selectedImage}
          imgMeta={imgMeta}
          replacement={replacement}
          onReplaceFile={handleReplaceFile}
          onReset={(id) => {
            store.removeImageReplacement(id);
            store.toast('Replacement removed — original image restored');
          }}
        />
      </aside>
    );
  }

  if (!ann) return null;

  const set = (patch: Partial<AnyAnnotation>) => store.updateAnnotation(ann.id, patch);
  const updateLive = (patch: Partial<AnyAnnotation>) => store.updateAnnotationLive(ann.id, patch);
  const commitHistory = () => store.commitAnnotationHistory();

  return (
    <aside className="properties-panel pe-scroll" aria-label="Properties panel">
      <h3>
        Properties — {ann.type}
        <button className="mini-btn" onClick={() => store.select(null)} aria-label="Close properties">
          <X size={13} />
        </button>
      </h3>

      <Row label="Position">
        <span className="hint">
          {Math.round(ann.x)}, {Math.round(ann.y)}
        </span>
      </Row>
      <Row label="Size">
        <span className="hint">
          {Math.round(Math.abs(ann.width))} × {Math.round(Math.abs(ann.height))} pt
        </span>
      </Row>

      {ann.type === 'text' && <TextProps ann={ann} set={set} updateLive={updateLive} commitHistory={commitHistory} />}

      {ann.type === 'shape' && <ShapeProps ann={ann} set={set} />}

      {ann.type === 'draw' && <DrawProps ann={ann} set={set} />}

      {ann.type === 'eraser' && <EraserProps ann={ann} set={set} />}

      {ann.type === 'markup' && <MarkupProps ann={ann} set={set} />}

      {ann.type === 'whiteout' && <WhiteoutProps ann={ann} set={set} />}

      {ann.type === 'link' && <LinkProps ann={ann} set={set} />}

      {ann.type === 'formfield' && <FormFieldProps ann={ann} set={set} />}

      {ann.type === 'sticky' && <StickyProps ann={ann} set={set} updateLive={updateLive} commitHistory={commitHistory} />}

      {ann.type === 'stamp' && <StampProps ann={ann} set={set} />}

      {ann.type === 'callout' && <CalloutProps ann={ann} set={set} updateLive={updateLive} commitHistory={commitHistory} />}

      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <button className="btn small" onClick={() => store.bringToFront(ann.id)}>
          <ArrowUpToLine size={12} /> To front
        </button>
        <button className="btn small" onClick={() => store.duplicateAnnotation(ann.id)}>
          <Copy size={12} /> Duplicate
        </button>
        <button className="btn small danger" onClick={() => store.deleteAnnotation(ann.id)}>
          <Trash2 size={12} /> Delete
        </button>
      </div>
    </aside>
  );
}
