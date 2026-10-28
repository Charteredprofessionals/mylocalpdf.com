'use client';

// PropertiesPanel — context-sensitive properties for the selected annotation.
// Spec: docs/WORKFLOW.md (right sidebar)

import { ArrowUpToLine, Copy, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { store, useAppStore } from '@/state/store';
import { analyzePageImages, compositeImageReplacement, type ImagePlacement } from '@/engine/imageReplace';
import {
  FONT_FAMILY_CSS,
  FONT_FAMILY_LABELS,
  FONT_GROUPS,
  STAMP_PRESETS,
  type AnyAnnotation,
} from '@/state/types';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="prop-row">
      <label>{label}</label>
      {children}
    </div>
  );
}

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
    const box = imgMeta?.displayRect;
    return (
      <aside className="properties-panel pe-scroll" aria-label="Properties panel">
        <h3>
          Properties — image {selectedImage.imageName}
          <button className="mini-btn" onClick={() => store.selectImage(null)} aria-label="Close properties">
            <X size={13} />
          </button>
        </h3>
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
              try {
                const aspect = box && box.height > 0 ? box.width / box.height : 0;
                const dataUrl = await compositeImageReplacement(f, aspect);
                store.addImageReplacement({
                  pageIndex: selectedImage.pageIndex,
                  imageName: selectedImage.imageName,
                  bbox: box ?? { x: 0, y: 0, width: 0, height: 0 },
                  dataUrl,
                  fileName: f.name,
                });
                store.toast('Image replaced — the saved copy gets the new pixels in place');
              } catch (err) {
                store.toast(`Replace failed: ${err instanceof Error ? err.message : 'unknown'}`);
              }
            }}
          />
        </Row>
        {replacement && (
          <Row label="Reset">
            <button
              className="btn small"
              data-testid="image-replace-reset"
              onClick={() => {
                store.removeImageReplacement(replacement.id);
                store.toast('Replacement removed — original image restored');
              }}
            >
              Restore original
            </button>
          </Row>
        )}
        <p className="hint" style={{ marginTop: 8 }}>
          The saved PDF re-points this image's XObject in place: position and size are kept exactly,
          and the new picture is letterboxed to the original aspect so nothing stretches.
        </p>
      </aside>
    );
  }

  if (!ann) return null;

  const set = (patch: Partial<AnyAnnotation>) => store.updateAnnotation(ann.id, patch);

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

      {ann.type === 'text' && (
        <>
          <Row label="Font">
            <select
              className="pe-select"
              value={ann.fontFamily}
              onChange={(e) => set({ fontFamily: e.target.value as never })}
              style={{ width: 152 }}
            >
              {FONT_GROUPS.map(({ group, families }) => (
                <optgroup key={group} label={group}>
                  {families.map((f) => (
                    <option key={f} value={f}>{FONT_FAMILY_LABELS[f]}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Row>
          <Row label="Size">
            <input
              type="number"
              className="pe-input pe-number"
              min={6}
              max={96}
              value={ann.fontSize}
              onChange={(e) => set({ fontSize: Number(e.target.value) || 12 })}
            />
          </Row>
          <Row label="Color">
            <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Text color" />
          </Row>
          <Row label="Style">
            <div style={{ display: 'flex', gap: 4 }}>
              <button className={`btn small ${ann.bold ? 'primary' : ''}`} onClick={() => set({ bold: !ann.bold })}>B</button>
              <button className={`btn small ${ann.italic ? 'primary' : ''}`} onClick={() => set({ italic: !ann.italic })}><i>I</i></button>
              {(['left', 'center', 'right'] as const).map((a) => (
                <button key={a} className={`btn small ${ann.align === a ? 'primary' : ''}`} onClick={() => set({ align: a })}>
                  {a[0].toUpperCase()}
                </button>
              ))}
            </div>
          </Row>
          <div className="field">
            <label className="field-label">Content</label>
            <textarea
              className="pe-input pe-scroll"
              rows={3}
              value={ann.text}
              onChange={(e) => store.updateAnnotationLive(ann.id, { text: e.target.value } as never)}
              onBlur={() => store.commitAnnotationHistory()}
            />
          </div>
          <div className="hint" style={{ fontFamily: FONT_FAMILY_CSS[ann.fontFamily] }}>
            {ann.text ? `“${ann.text.slice(0, 40)}”` : 'Empty text box'}
          </div>
        </>
      )}

      {ann.type === 'shape' && (
        <>
          <Row label="Stroke">
            <input type="color" value={ann.strokeColor} onChange={(e) => set({ strokeColor: e.target.value })} aria-label="Stroke color" />
          </Row>
          <Row label="Stroke width">
            <input
              type="number"
              className="pe-input pe-number"
              min={0}
              max={24}
              value={ann.strokeWidth}
              onChange={(e) => set({ strokeWidth: Number(e.target.value) || 1 })}
            />
          </Row>
          <Row label="Fill">
            <select
              className="pe-select"
              value={ann.fillColor}
              onChange={(e) => set({ fillColor: e.target.value })}
              style={{ width: 118 }}
            >
              <option value="transparent">None</option>
              {['#fef08a', '#bbf7d0', '#fecaca', '#bfdbfe', '#e9d5ff', '#111111'].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </Row>
          <Row label="Opacity">
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={ann.opacity}
              onChange={(e) => set({ opacity: Number(e.target.value) })}
              aria-label="Opacity"
            />
          </Row>
          <Row label="Dashed border">
            <input
              type="checkbox"
              checked={!!ann.dashed}
              onChange={(e) => set({ dashed: e.target.checked })}
              aria-label="Dashed border"
            />
          </Row>
          {ann.shape === 'cloud' && (
            <Row label="Bump density">
              <input
                type="range"
                min={0.5}
                max={2.5}
                step={0.1}
                value={ann.bumpDensity ?? 1}
                onChange={(e) =>
                  set({ bumpDensity: Math.max(0.5, Math.min(2.5, Number(e.target.value) || 1)) })
                }
                aria-label="Bump density"
              />
              <span className="hint">
                {(ann.bumpDensity ?? 1) === 1
                  ? '1.0× auto'
                  : `${(ann.bumpDensity ?? 1).toFixed(1)}× ${(ann.bumpDensity ?? 1) > 1 ? 'denser' : 'looser'}`}
              </span>
            </Row>
          )}
          {(ann.shape === 'polyline' || ann.shape === 'polygon' || ann.shape === 'cloud') && (
            <Row label="Vertices">
              <span className="hint">{ann.points?.length ?? 0}</span>
            </Row>
          )}
        </>
      )}

      {ann.type === 'draw' && (
        <>
          <Row label="Color">
            <input
              type="color"
              value={ann.color}
              onChange={(e) => set({ color: e.target.value } as never)}
              aria-label="Draw color"
            />
          </Row>
          {ann.tool === 'pen' && (
            <Row label="Stroke style">
              <select
                className="pe-input"
                value={ann.style ?? 'solid'}
                onChange={(e) => set({ style: e.target.value } as never)}
                aria-label="Stroke style"
              >
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="wavy">Wavy</option>
              </select>
            </Row>
          )}
          <Row label="Stroke width">
            <input
              type="number"
              className="pe-input pe-number"
              min={1}
              max={24}
              step={0.5}
              value={ann.strokeWidth}
              onChange={(e) => set({ strokeWidth: Math.max(1, Math.min(24, Number(e.target.value) || 2.5)) } as never)}
              aria-label="Stroke width"
            />
          </Row>
        </>
      )}

      {ann.type === 'eraser' && (
        <>
          <Row label="Brush size">
            <input
              type="number"
              className="pe-input pe-number"
              min={2}
              max={128}
              value={ann.strokeWidth}
              onChange={(e) => set({ strokeWidth: Math.max(2, Math.min(128, Number(e.target.value) || 24)) } as never)}
              aria-label="Content eraser brush size"
            />
          </Row>
          <div className="field-hint">
            Content eraser stroke — opaque white paint that hides page content.
            Annotations stacked above it are not erased; it only covers what is
            painted below it.
          </div>
        </>
      )}

      {ann.type === 'markup' && (
        <>
          <Row label="Color">
            <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Markup color" />
          </Row>
          {ann.style !== 'highlight' && (
            <Row label="Thickness">
              <input
                type="number"
                className="pe-input pe-number"
                min={1}
                max={8}
                step={0.5}
                value={ann.thickness}
                onChange={(e) => set({ thickness: Math.max(1, Math.min(8, Number(e.target.value) || 2)) })}
                aria-label="Markup thickness"
              />
            </Row>
          )}
          <Row label="Snapped lines">
            <span className="hint">{ann.lines?.length ?? 'freehand drag'}</span>
          </Row>
        </>
      )}

      {ann.type === 'whiteout' && (
        <>
          <Row label="Cover color">
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input
                type="color"
                value={ann.fill || '#ffffff'}
                onChange={(e) => set({ fill: e.target.value })}
                aria-label="Cover color"
              />
              <button
                className={`btn small ${!ann.fill || ann.fill.toLowerCase() === '#ffffff' ? 'primary' : ''}`}
                onClick={() => set({ fill: '#ffffff' })}
                title="Whiteout (white cover)"
              >
                White
              </button>
              <button
                className={`btn small ${ann.fill?.toLowerCase() === '#000000' ? 'primary' : ''}`}
                onClick={() => set({ fill: '#000000' })}
                title="Redact (black cover)"
              >
                Black
              </button>
            </div>
          </Row>
          <div className="field">
            <label className="field-label" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={!!ann.redact}
                onChange={(e) => set({ redact: e.target.checked })}
                aria-label="True redaction"
              />
              True redaction (remove content on export)
            </label>
            <div className="field-hint">
              {ann.redact
                ? 'Text and form fields under this box are permanently deleted from the exported file — not just covered.'
                : 'Cover only: content stays in the file (still extractable). Enable true redaction to delete it on export.'}
            </div>
          </div>
        </>
      )}

      {ann.type === 'link' && (
        <div className="field">
          <label className="field-label">Target URL</label>
          <input
            className="pe-input"
            value={ann.url}
            onChange={(e) => set({ url: e.target.value })}
            placeholder="https://…"
          />
        </div>
      )}

      {ann.type === 'formfield' && (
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
      )}

      {ann.type === 'sticky' && (
        <>
          <div className="field">
            <label className="field-label">Note text</label>
            <textarea
              className="pe-input pe-scroll"
              rows={3}
              value={ann.text}
              onChange={(e) => store.updateAnnotationLive(ann.id, { text: e.target.value } as never)}
              onBlur={() => store.commitAnnotationHistory()}
            />
          </div>
          <Row label="Color">
            <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Sticky color" />
          </Row>
        </>
      )}

      {ann.type === 'stamp' && (
        <>
          <Row label="Preset">
            <select
              className="pe-select"
              value={ann.preset}
              onChange={(e) => {
                const p = STAMP_PRESETS.find((s) => s.id === e.target.value);
                set(p ? { preset: p.id, color: p.color } : {});
              }}
              aria-label="Stamp preset"
            >
              {STAMP_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </Row>
          <Row label="Color">
            <input type="color" value={ann.color} onChange={(e) => set({ color: e.target.value })} aria-label="Stamp color" />
          </Row>
          <Row label="Background">
            <input type="color" value={ann.bg} onChange={(e) => set({ bg: e.target.value })} aria-label="Stamp background" />
          </Row>
          <Row label="Font size">
            <input
              type="number"
              className="pe-input pe-number"
              min={8}
              max={36}
              value={ann.fontSize}
              onChange={(e) => set({ fontSize: Math.max(8, Math.min(36, Number(e.target.value) || 14)) })}
              aria-label="Stamp font size"
            />
          </Row>
          <Row label="Date line">
            <input
              type="checkbox"
              checked={ann.includeDate}
              onChange={(e) => set({ includeDate: e.target.checked })}
              aria-label="Include date"
            />
          </Row>
          {ann.includeDate && (
            <Row label="Date text">
              <input
                type="text"
                className="pe-input"
                value={ann.dateText ?? ''}
                onChange={(e) => set({ dateText: e.target.value })}
                aria-label="Stamp date text"
              />
            </Row>
          )}
        </>
      )}

      {ann.type === 'callout' && (
        <>
          <div className="field">
            <label className="field-label">Callout text</label>
            <textarea
              className="pe-input pe-scroll"
              rows={3}
              value={ann.text}
              onChange={(e) => store.updateAnnotationLive(ann.id, { text: e.target.value } as never)}
              onBlur={() => store.commitAnnotationHistory()}
            />
          </div>
          <Row label="Text color">
            <input type="color" value={ann.textColor ?? '#111111'} onChange={(e) => set({ textColor: e.target.value })} aria-label="Callout text color" />
          </Row>
          <Row label="Box fill">
            <input type="color" value={ann.fillColor ?? '#fef9c3'} onChange={(e) => set({ fillColor: e.target.value })} aria-label="Callout fill" />
          </Row>
          <Row label="Border & leader">
            <input type="color" value={ann.strokeColor ?? '#ca8a04'} onChange={(e) => set({ strokeColor: e.target.value })} aria-label="Callout border color" />
          </Row>
          <Row label="Border width">
            <input
              type="number"
              className="pe-input pe-number"
              min={0.5}
              max={6}
              step={0.5}
              value={ann.borderWidth ?? 1.5}
              onChange={(e) => set({ borderWidth: Math.max(0.5, Math.min(6, Number(e.target.value) || 1.5)) })}
              aria-label="Callout border width"
            />
          </Row>
          <Row label="Font size">
            <input
              type="number"
              className="pe-input pe-number"
              min={8}
              max={36}
              value={ann.fontSize}
              onChange={(e) => set({ fontSize: Math.max(8, Math.min(36, Number(e.target.value) || 12)) })}
              aria-label="Callout font size"
            />
          </Row>
          <div className="field-hint">
            Drag the round tip handle to point at content; the elbow handle bends the leader.
          </div>
        </>
      )}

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
