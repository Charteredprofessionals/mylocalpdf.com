'use client';

// Document-level modals: PageReorganizer, Merge, Extract/Split, Image→PDF.

import { useEffect, useRef, useState } from 'react';
import { FileText, Images, Scissors } from 'lucide-react';
import { store } from '@/state/store';
import { Modal } from './Modal';
import { renderPageToDataUrl } from '@/engine/pdfRenderer';
import { extractPagesBytes, imagesToPdfBytes, mergePdfBytes } from '@/engine/pdfExporter';
import { logAction } from '@/engine/audit';
import { validateImageFile } from '@/engine/sanitize';
import type { PageInfo } from '@/state/types';

/* --------------------- Page Reorganizer --------------------- */

export function PageReorganizerModal() {
  const { pages, pdfDoc } = store.getSnapshot();
  const [order, setOrder] = useState<PageInfo[]>(pages);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  // R3 fix (audit bug B10): thumbnails are cached across drag reorders and
  // rendered through a small sequential window. Previously a Promise.all
  // fired one render per page simultaneously on EVERY reorder (the effect
  // re-ran because `order` changed), so a 60-page document spawned 60
  // concurrent pdf.js renders per drag — main-thread lockup and pdf.js
  // "Cannot use the same canvas during multiple render() operations" races.
  const thumbsCache = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (!pdfDoc) return;
    let alive = true;
    const thumbKey = (p: PageInfo) =>
      p.isBlank
        ? ''
        : `${p.originalIndex}:${p.width}x${p.height}:r${p.rotation}`;
    const queue: Array<{ key: string; p: PageInfo }> = [];
    for (const p of order) {
      const key = thumbKey(p);
      if (key && !thumbsCache.current.has(key)) queue.push({ key, p });
    }
    const CONCURRENCY = 2;
    let inFlight = 0;
    const pump = () => {
      while (alive && inFlight < CONCURRENCY && queue.length) {
        const job = queue.shift()!;
        inFlight++;
        renderPageToDataUrl(pdfDoc, job.p.originalIndex, job.p.rotation, 140)
          .then((url) => {
            if (!alive) return;
            thumbsCache.current.set(job.key, url);
            setThumbs((t) => ({ ...t, [job.key]: url }));
          })
          .catch(() => {
            // cache the failure as an empty thumb so we don't retry in a loop
            thumbsCache.current.set(job.key, '');
          })
          .finally(() => {
            inFlight--;
            pump();
          });
      }
    };
    pump();
    return () => {
      alive = false;
    };
  }, [pdfDoc, order]);

  const changed = order.some((p, i) => p !== pages[i]);

  return (
    <Modal
      title="Organize pages"
      onClose={() => store.closeModal()}
      wide
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!changed}
            onClick={() => {
              store.applyPages(order);
              store.closeModal();
              store.toast('Page order applied');
            }}
          >
            Apply new order
          </button>
        </>
      }
    >
      <p className="hint">
        Drag cards to reorder. <b>Orig #N</b> = immutable source position · <b>Page N</b> = current
        sequence (docs/ARCHITECTURE.md §8).
      </p>
      <div className="reorg-grid pe-scroll">
        {order.map((p, i) => {
          const key = p.isBlank ? `b${i}` : `${p.originalIndex}:${p.width}x${p.height}:r${p.rotation}`;
          return (
            <div
              key={`${key}-${i}`}
              className={`reorg-card ${dragFrom === i ? 'dragging' : ''} ${dragOver === i ? 'drop-target' : ''}`}
              draggable
              onDragStart={() => setDragFrom(i)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(i);
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null && dragFrom !== i) {
                  const next = [...order];
                  const [moved] = next.splice(dragFrom, 1);
                  next.splice(i, 0, moved);
                  setOrder(next);
                }
                setDragFrom(null);
                setDragOver(null);
              }}
              onDragEnd={() => {
                setDragFrom(null);
                setDragOver(null);
              }}
            >
              <span className="reorg-badge">{p.isBlank ? 'Blank' : `Orig #${p.originalIndex + 1}`}</span>
              <span className="reorg-label">Page {i + 1}</span>
              <div style={{ background: '#fff' }}>
                {p.isBlank || !thumbs[key] ? (
                  <div style={{ width: '100%', aspectRatio: '0.77', minHeight: 120 }} aria-label="Blank page thumbnail" />
                ) : (
                  <img src={thumbs[key]} alt="" style={{ width: '100%', display: 'block' }} draggable={false} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/* ------------------ Signature mutation warning (Task 56) ------------------ */

export function SigWarningModal() {
  return (
    <Modal
      title="Digital signatures detected"
      onClose={() => store.cancelSignatureGate()}
      footer={
        <>
          <button className="btn ghost" onClick={() => store.cancelSignatureGate()}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => store.confirmSignatureGate()}>
            Continue — allow attachment changes
          </button>
        </>
      }
    >
      <p>
        This document contains one or more <b>digital signatures</b> (a /ByteRange signature
        covers the file bytes). Changing attachments and saving alters those bytes, so the
        signatures will no longer validate in Acrobat or other strict viewers.
      </p>
      <p>
        Continue only if that is acceptable — the signature detection is informational and the
        document itself stays fully editable.
      </p>
    </Modal>
  );
}

/* --------------------------- Merge --------------------------- */

export function MergeModal() {
  const [pick, setPick] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Modal
      title="Merge PDF"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!pick || busy}
            onClick={async () => {
              const s = store.getSnapshot();
              if (!s.fileBytes || !pick) return;
              setBusy(true);
              try {
                const appendBytes = new Uint8Array(await pick.arrayBuffer());
                const { bytes } = await mergePdfBytes(s.fileBytes, appendBytes, pick.name);
                const { loadDocument } = await import('@/engine/pdfRenderer');
                const { pdfDoc, pages } = await loadDocument(bytes);
                // preserve user rotations for the original sequence
                const fixed = pages.map((p, i) =>
                  i < s.pages.length ? { ...p, rotation: s.pages[i].rotation } : p,
                );
                store.replaceDocument(bytes, pdfDoc, fixed, s.fileName);
                store.closeModal();
                store.toast(`Merged ${pick.name} — ${pages.length} pages total`);
              } catch (error) {
                store.toast(`Merge failed: ${error instanceof Error ? error.message : 'unknown'}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <span className="pe-spinner" /> : <><Images size={14} /> Merge & open</>}
          </button>
        </>
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          setPick(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => inputRef.current?.click()}>
        <FileText size={14} /> Choose PDF to append…
      </button>
      {pick && (
        <div className="hint">
          Will append <b>{pick.name}</b> after the current last page. All existing annotations and
          page edits are preserved.
        </div>
      )}
      <p className="hint">
        Merge is lossless — pages are copied byte-level via pdf-lib <code>copyPages</code>, no
        re-rendering, no quality loss.
      </p>
    </Modal>
  );
}

/* ----------------------- Extract / Split ----------------------- */

export function parseRanges(input: string, max: number): number[] {
  const out = new Set<number>();
  for (const part of input.split(',')) {
    const seg = part.trim();
    if (!seg) continue;
    const m = seg.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = Math.max(1, parseInt(m[1], 10));
      const b = Math.min(max, parseInt(m[2], 10));
      for (let i = a; i <= b; i++) out.add(i - 1);
    } else {
      const n = parseInt(seg, 10);
      if (!Number.isNaN(n) && n >= 1 && n <= max) out.add(n - 1);
    }
  }
  return [...out].sort((a, b) => a - b);
}

export function ExtractPagesModal() {
  const { pages, fileName } = store.getSnapshot();
  const [range, setRange] = useState('');
  const [busy, setBusy] = useState(false);
  const parsed = parseRanges(range, pages.length);

  return (
    <Modal
      title="Split / extract pages"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!parsed.length || busy}
            onClick={async () => {
              const s = store.getSnapshot();
              if (!s.fileBytes) return;
              setBusy(true);
              try {
                const sourceIdx = parsed
                  .map((i) => (s.pages[i].isBlank ? -1 : s.pages[i].originalIndex))
                  .filter((i) => i >= 0);
                const bytes = await extractPagesBytes(s.fileBytes, sourceIdx);
                const base = fileName.replace(/\.pdf$/i, '') || 'document';
                const { triggerAutoDownload } = await import('@/engine/storage');
                triggerAutoDownload(`${base}-pages.pdf`, bytes as unknown as BlobPart, 'application/pdf');
                store.closeModal();
                store.toast(`Extracted ${parsed.length} page(s) — downloading`);
                logAction('split', fileName, `${parsed.length} pages`);
              } catch (error) {
                store.toast(`Extract failed: ${error instanceof Error ? error.message : 'unknown'}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <span className="pe-spinner" /> : <><Scissors size={14} /> Extract & download</>}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label">Pages to extract (e.g. 1-3, 5, 8)</label>
        <input
          className="pe-input"
          value={range}
          onChange={(e) => setRange(e.target.value)}
          placeholder={`1-${pages.length}`}
          aria-label="Page range"
        />
        <span className="hint">
          {parsed.length ? `${parsed.length} page(s) selected` : `Document has ${pages.length} pages`}
        </span>
      </div>
      <p className="hint">The result is a brand-new PDF containing only the selected pages, in the order listed.</p>
    </Modal>
  );
}

/* ------------------------- Image → PDF ------------------------- */

export function ImageToPdfModal() {
  const [images, setImages] = useState<Array<{ dataUrl: string; name: string; mimeType: string }>>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Modal
      title="Images → PDF"
      onClose={() => store.closeModal()}
      wide
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!images.length || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const bytes = await imagesToPdfBytes(images.map((i) => ({ dataUrl: i.dataUrl, mimeType: i.mimeType })));
                const { loadDocument } = await import('@/engine/pdfRenderer');
                const { pdfDoc, pages } = await loadDocument(bytes);
                store.replaceDocument(bytes, pdfDoc, pages, 'Images.pdf');
                store.closeModal();
                store.toast(`PDF created from ${images.length} image(s)`);
              } catch (error) {
                store.toast(`Conversion failed: ${error instanceof Error ? error.message : 'unknown'}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <span className="pe-spinner" /> : `Convert ${images.length || ''} image${images.length === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          files.forEach((file) => {
            // R4: enforce MIME + size on the Image→PDF path (accept="…" is
            // only a dialog hint; drag-drop and "all files" bypass it).
            const problem = validateImageFile(file);
            if (problem) {
              store.toast(problem);
              return;
            }
            const reader = new FileReader();
            reader.onload = () =>
              setImages((prev) => [
                ...prev,
                {
                  dataUrl: String(reader.result),
                  name: file.name,
                  mimeType: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
                },
              ]);
            reader.readAsDataURL(file);
          });
          e.target.value = '';
        }}
      />
      <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => inputRef.current?.click()}>
        <Images size={14} /> Add images (PNG / JPG)
      </button>
      <div className="reorg-grid">
        {images.map((img, i) => (
          <div key={i} className="reorg-card" style={{ cursor: 'pointer' }} onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))} title="Click to remove">
            <img src={img.dataUrl} alt={img.name} style={{ width: '100%', display: 'block', maxHeight: 140, objectFit: 'cover' }} />
          </div>
        ))}
      </div>
      <p className="hint">Each image becomes one page sized to the image. Click an image to remove it.</p>
    </Modal>
  );
}
