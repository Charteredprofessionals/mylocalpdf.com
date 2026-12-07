'use client';

// Advanced modals — Sejda/Acrobat-grade capabilities:
//   Split (multi-output ZIP) · Compress · Protect (AES-256) ·
//   Header & Footer · Extract images · Password gate (Unlock)

import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Baseline as BaselineIcon,
  FileOutput,
  Images,
  LayoutPanelTop,
  Lock,
  Unlock,
} from 'lucide-react';
import { store } from '@/state/store';
import { Modal } from './Modal';
import { NumberInput } from '../controls';
import { applyPageSelection, parsePageSpec } from '@/engine/pageSpec';
import { rasterizeExportedState } from '../exportActions';
import { extractPagesBytes, exportModifiedPdf } from '@/engine/exportOps';
import { rasterizeToPdfBytes } from '@/engine/rasterize';
import { encryptPdfBytes } from '@/engine/protect';
import { getLastAttachmentApply } from '@/engine/attachments';
import { extractEmbeddedImages } from '@/engine/pdfRenderer';
import { triggerAutoDownload } from '@/engine/storage';
import { logAction } from '@/engine/audit';
import type { HeaderFooterConfig } from '@/state/types';

function baseName(): string {
  return store.getSnapshot().fileName.replace(/\.pdf$/i, '') || 'document';
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** Current sequence mapped to original source indices (blanks skipped). */
function sourceIndices(pages: Array<{ isBlank: boolean; originalIndex: number }>): number[] {
  return pages.map((p) => (p.isBlank ? -1 : p.originalIndex)).filter((i) => i >= 0);
}

/* --------------------------- Split (ZIP) --------------------------- */

type SplitMode = 'ranges' | 'every' | 'each' | 'extract';

export function SplitModal() {
  const { pages } = store.getSnapshot();
  const [mode, setMode] = useState<SplitMode>('every');
  const [every, setEvery] = useState(2);
  const [ranges, setRanges] = useState('');
  const [extract, setExtract] = useState('');
  const [busy, setBusy] = useState(false);
  const extractInputRef = useRef<HTMLInputElement>(null);

  // U-08 follow-up (Bug-Hunt 2026-12-05): the removed dead 'extract' modal
  // focused its range input on open — keep that UX on the live extract mode.
  useEffect(() => {
    if (mode === 'extract') extractInputRef.current?.focus();
  }, [mode]);

  const pageCount = pages.length;
  const rangeGroups = ranges
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const extractSel = parsePageSpec(extract, pageCount);

  const outputs = ((): Array<{ label: string; idx: number[] }> => {
    const src = sourceIndices(pages);
    if (mode === 'each') {
      return src.map((i) => ({ label: `page-${i + 1}`, idx: [i] }));
    }
    if (mode === 'every') {
      const n = Math.max(1, Math.min(500, every));
      const out: Array<{ label: string; idx: number[] }> = [];
      for (let i = 0; i < src.length; i += n) {
        const g = src.slice(i, i + n);
        out.push({ label: `pages-${g[0] + 1}${g.length > 1 ? `-${g[g.length - 1] + 1}` : ''}`, idx: g });
      }
      return out;
    }
    if (mode === 'ranges') {
      const out: Array<{ label: string; idx: number[] }> = [];
      let gi = 1;
      for (const g of rangeGroups) {
        const sel = parsePageSpec(g, pageCount)
          .map((i) => (i < 0 ? -1 : pages[i].isBlank ? -1 : pages[i].originalIndex));
        if (sel.length) out.push({ label: `part-${gi++}`, idx: sel });
      }
      return out;
    }
    return [
      {
        label: 'extracted',
        // -1 markers survive the mapping → extractPagesBytes materializes
        // real blank pages for the online2pdf-style `0` token.
        idx: extractSel.map((i) => (i < 0 ? -1 : pages[i].isBlank ? -1 : pages[i].originalIndex)),
      },
    ];
  })();

  return (
    <Modal
      title="Split PDF"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!outputs.length || busy}
            onClick={async () => {
              const s = store.getSnapshot();
              if (!s.fileBytes) return;
              setBusy(true);
              try {
                const base = baseName();
                if (outputs.length === 1) {
                  const bytes = await extractPagesBytes(s.fileBytes, outputs[0].idx);
                  triggerAutoDownload(`${base}-${outputs[0].label}.pdf`, bytes as unknown as BlobPart, 'application/pdf');
                  store.toast('Split complete — downloading 1 PDF');
                } else {
                  const { default: JSZip } = await import('jszip');
                  const zip = new JSZip();
                  for (const out of outputs) {
                    const bytes = await extractPagesBytes(s.fileBytes, out.idx);
                    zip.file(`${base}-${out.label}.pdf`, bytes);
                  }
                  const blob = await zip.generateAsync({ type: 'blob' });
                  triggerAutoDownload(`${base}-split.zip`, blob, 'application/zip');
                  store.toast(`Split into ${outputs.length} PDFs — downloading zip`);
                }
                store.closeModal();
                logAction('split', s.fileName, `${outputs.length} outputs`);
              } catch (error) {
                store.toast(`Split failed: ${error instanceof Error ? error.message : 'unknown'}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <span className="pe-spinner" /> : <><FileOutput size={14} /> Split &amp; download
              {outputs.length > 1 ? ` (${outputs.length} files)` : ''}
            </>}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label">Split mode</label>
        <select className="pe-select" value={mode} onChange={(e) => setMode(e.target.value as SplitMode)} aria-label="Split mode">
          <option value="every">Every N pages</option>
          <option value="each">Every page → separate PDF</option>
          <option value="ranges">Custom ranges → separate PDFs</option>
          <option value="extract">Extract selection → single PDF</option>
        </select>
      </div>
      {mode === 'every' && (
        <div className="field">
          <label className="field-label">Pages per file</label>
          <NumberInput
            className="pe-input"
            min={1}
            max={500}
            value={every}
            onChange={setEvery}
            ariaLabel="Pages per file"
          />
        </div>
      )}
      {mode === 'ranges' && (
        <div className="field">
          <label className="field-label">Ranges (comma-separated, each becomes a file)</label>
          <input
            className="pe-input"
            value={ranges}
            onChange={(e) => setRanges(e.target.value)}
            placeholder="1-3, 4-6, 7"
            aria-label="Split ranges"
          />
          <span className="hint">{rangeGroups.length || 0} group(s) defined — each accepts 1-4 · 3- (open) · 5-1 (reverse) · # · 1,3... · 0 = blank</span>
        </div>
      )}
      {mode === 'extract' && (
        <>
          <div className="field">
            <label className="field-label">Pages to extract (e.g. 1-3, 5, #)</label>
            <input
              ref={extractInputRef}
              className="pe-input"
              value={extract}
              onChange={(e) => setExtract(e.target.value)}
              placeholder={`1-${pageCount}`}
              aria-label="Pages to extract"
            />
            <span className="hint">
              {extractSel.length
                ? `${extractSel.length} page(s) selected${extractSel.some((i) => i < 0) ? ' (incl. blank)' : ''} — order kept exactly as typed`
                : `Document has ${pageCount} pages`}
            </span>
          </div>
          <p className="hint">
            Syntax: 1-4 · 3- (to the end) · 5-1 (reverse) · # (last page) · #-1 (all reversed) ·
            1,3... (odd) · 2,4... (even) · 0 = insert a blank page.
          </p>
        </>
      )}
      <p className="hint">
        {outputs.length > 1
          ? `Produces ${outputs.length} PDF files bundled in a zip — lossless page copies.`
          : 'Produces 1 PDF with the selected pages.'}
      </p>
    </Modal>
  );
}

/* --------------------------- Compress --------------------------- */

const PRESETS = [
  { id: 'extreme', label: 'Extreme (smallest)', dpi: 72, quality: 0.4 },
  { id: 'balanced', label: 'Balanced (recommended)', dpi: 110, quality: 0.62 },
  { id: 'quality', label: 'High quality', dpi: 150, quality: 0.8 },
] as const;

// Online2PDF parity (its Compression tab, v11.6): beyond the fixed presets a
// CUSTOM level exposes the same two controls that site offers — a resolution
// ladder and a 1–10 image-quality scale (8 = "Standard, optimal quality").
const DPI_LADDER = [
  { dpi: 72, label: '72 dpi — lowest resolution' },
  { dpi: 96, label: '96 dpi — low resolution' },
  { dpi: 120, label: '120 dpi' },
  { dpi: 150, label: '150 dpi — medium resolution' },
  { dpi: 200, label: '200 dpi' },
  { dpi: 250, label: '250 dpi' },
  { dpi: 300, label: '300 dpi — standard, optimal' },
  { dpi: 600, label: '600 dpi — high resolution' },
];

function qualityLabel(q: number): string {
  if (q === 1) return ' — low quality';
  if (q === 5) return ' — medium quality';
  if (q === 8) return ' — standard, optimal';
  if (q === 10) return ' — high quality';
  return '';
}

export function CompressModal() {
  const { fileBytes, pdfDoc, pages, annotations, bates, watermark, headerFooter, flattenForms, prefs, attachments, attachmentsOpenOnLaunch } = store.getSnapshot();
  const [preset, setPreset] = useState<(typeof PRESETS)[number]['id'] | 'custom' | 'lossless'>('balanced');
  const [colorMode, setColorMode] = useState<'color' | 'gray' | 'bw'>('color');
  const [customDpi, setCustomDpi] = useState(150);
  const [customQuality, setCustomQuality] = useState(8);
  const [pageSpec, setPageSpec] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ after: number; before: number; pageCount?: number } | null>(null);

  const run = async () => {
    if (!fileBytes) return;
    setBusy(true);
    setResult(null);
    try {
      const before = fileBytes.length;
      // Online2PDF parity — page scope: an optional page-spec limits the
      // compression to the typed selection (order preserved, `0` inserts a
      // blank page). Lossless mode always processes the whole file.
      const specText = pageSpec.trim();
      const selection = preset === 'lossless' || !specText ? null : parsePageSpec(pageSpec, pages.length);
      if (selection && selection.length === 0) {
        store.toast(`Compress failed: "${specText}" matches no page`);
        return;
      }
      let bytes: Uint8Array;
      if (preset === 'lossless') {
        bytes = await exportModifiedPdf({
          fileName: store.getSnapshot().fileName,
          sourceBytes: fileBytes,
          pages,
          annotations,
          bates: bates ?? undefined,
          watermark: watermark ?? undefined,
          headerFooter: headerFooter ?? undefined,
          flattenForms,
          // G1 (Unified Workflow close-out): the lossless path rebuilds the
          // document like every other export — carry the session's
          // document-level attachments through instead of silently dropping them.
          attachments,
          attachmentsOpenOnLaunch,
          burnDpi: prefs.burnDpi,
          burnJpegQuality: prefs.burnJpegQuality,
        });
      } else {
        if (!pdfDoc) return;
        const effParams = preset === 'custom'
          ? { dpi: customDpi, quality: customQuality / 10 }
          : PRESETS.find((x) => x.id === preset)!;
        // X-01 family (Bug-Hunt 2026-12-05): unencrypted sources rasterize the
        // EXPORTED state so redaction covers and markups are baked in — live
        // pages carry no annotation covers, so live rasters would ship
        // unredacted pixels. Encrypted sources keep the historical live-doc
        // rasterize: pdf.js already decrypts for rendering and the exporter
        // refuses encrypted input (assertNotEncrypted), so export-first would
        // turn the only working compress path for those docs into a loud
        // failure. Attachment re-embedding happens inside the helper.
        let encrypted = false;
        try {
          const { isPdfEncrypted } = await import('@/engine/protect');
          encrypted = await isPdfEncrypted(fileBytes);
        } catch {
          encrypted = false;
        }
        if (encrypted) {
          bytes = await rasterizeToPdfBytes(
            pdfDoc,
            selection ? applyPageSelection(pages, selection) : pages,
            { dpi: effParams.dpi, jpegQuality: effParams.quality, mode: colorMode },
          );
        } else {
          bytes = await rasterizeExportedState(
            pages,
            { dpi: effParams.dpi, jpegQuality: effParams.quality, mode: colorMode },
            attachments,
            attachmentsOpenOnLaunch,
            selection ?? undefined,
          );
        }
      }
      setResult({ before, after: bytes.length, pageCount: selection?.length });
      const tag = preset === 'lossless' ? 'optimized' : colorMode === 'color' ? 'compressed' : `compressed-${colorMode}`;
      triggerAutoDownload(`${baseName()}-${tag}.pdf`, bytes as unknown as BlobPart, 'application/pdf');
      const attStats = attachments.length > 0 ? getLastAttachmentApply() : null;
      const droppedNote = attStats && attStats.dropped > 0 ? ` — ${attStats.dropped} attachment(s) could not be embedded` : '';
      const scopeNote = selection ? ` (${selection.length} of ${pages.length} pages)` : '';
      store.toast(`Compressed: ${fmtSize(before)} → ${fmtSize(bytes.length)}${scopeNote}${droppedNote}`);
      logAction('compress', preset === 'lossless' ? 'lossless' : `${preset}:${colorMode}`, `${fmtSize(before)} → ${fmtSize(bytes.length)}${scopeNote}`);
    } catch (error) {
      store.toast(`Compress failed: ${error instanceof Error ? error.message : 'unknown'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Compress PDF"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? <span className="pe-spinner" /> : <><Archive size={14} /> Compress &amp; download</>}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label">Compression level</label>
        <select className="pe-select" value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)} aria-label="Compression level">
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label} — {p.dpi} DPI</option>
          ))}
          <option value="custom">Custom — pick resolution &amp; quality</option>
          <option value="lossless">Lossless optimize (keep text & vectors)</option>
        </select>
      </div>
      {preset !== 'lossless' && (
        <>
          <div className="field">
            <label className="field-label">Image PDF color mode</label>
            <select
              className="pe-select"
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as typeof colorMode)}
              aria-label="Image PDF color mode"
            >
              <option value="color">Full color — photos, diagrams (JPEG)</option>
              <option value="gray">Grayscale — text &amp; photos, smaller</option>
              <option value="bw">Black &amp; white (1-bit) — scanned text, smallest</option>
            </select>
          </div>
          {preset === 'custom' && (
            <>
              <div className="field">
                <label className="field-label">Resolution of images</label>
                <select
                  className="pe-select"
                  value={customDpi}
                  onChange={(e) => setCustomDpi(parseInt(e.target.value, 10))}
                  aria-label="Image resolution in DPI"
                >
                  {DPI_LADDER.map((d) => (
                    <option key={d.dpi} value={d.dpi}>{d.label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Quality of images</label>
                <select
                  className="pe-select"
                  value={customQuality}
                  onChange={(e) => setCustomQuality(parseInt(e.target.value, 10))}
                  aria-label="Image quality 1 to 10"
                >
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((q) => (
                    <option key={q} value={q}>{q}{qualityLabel(q)}</option>
                  ))}
                </select>
                <span className="hint">The lower the quality or resolution, the smaller the file.</span>
              </div>
            </>
          )}
          <div className="field">
            <label className="field-label">Pages — leave empty for all {pages.length}</label>
            <input
              className="pe-input"
              value={pageSpec}
              onChange={(e) => setPageSpec(e.target.value)}
              placeholder={`1-${pages.length}`}
              aria-label="Pages to compress"
            />
            <span className="hint">
              {pageSpec.trim()
                ? `${parsePageSpec(pageSpec, pages.length).length} page(s) selected — order kept exactly as typed`
                : 'All pages'}
            </span>
          </div>
          <p className="hint">
            Page syntax: 1-4 · 3- (to the end) · 5-1 (reverse) · # (last page) · #-1 (all reversed) ·
            1,3... (odd) · 2,4... (even) · 0 = insert a blank page. Image-PDF mode re-renders every
            selected page as a picture at the chosen resolution — pick full color, grayscale, or
            1-bit black &amp; white (best for scanned text). Text becomes non-selectable.
          </p>
        </>
      )}
      {preset === 'lossless' && (
        <p className="hint">
          Lossless mode re-saves with compressed object streams and keeps all text, vectors and your
          annotations. Savings are usually small.
        </p>
      )}
      {result && (
        <div className="hint">
          <b>{fmtSize(result.before)} → {fmtSize(result.after)}</b>{' '}
          ({result.after < result.before
            ? `-${Math.max(0, Math.round((1 - result.after / result.before) * 100))}%`
            : 'no reduction'}{result.after >= result.before ? ' — source was already efficient' : ''})
          {result.pageCount ? ` · ${result.pageCount} page(s)` : ''}
        </div>
      )}
    </Modal>
  );
}

/* --------------------------- Protect (AES-256) --------------------------- */

export function ProtectModal() {
  const [userPassword, setUserPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // S-04 — the permission checkboxes are only enforceable with a DISTINCT
  // owner password: with just an open password its holder is automatically
  // the owner, so every flag is advisory. The field is optional; when left
  // empty the legacy behavior (ownerPassword = userPassword) is kept and the
  // UI says so honestly.
  const [ownerPassword, setOwnerPassword] = useState('');
  const [allowPrinting, setAllowPrinting] = useState(true);
  const [allowCopying, setAllowCopying] = useState(false);
  const [allowModifying, setAllowModifying] = useState(false);
  const [allowAnnotating, setAllowAnnotating] = useState(true);
  const [allowFillingForms, setAllowFillingForms] = useState(true);
  const [allowDocumentAssembly, setAllowDocumentAssembly] = useState(false);
  const [busy, setBusy] = useState(false);

  const ownerSet = ownerPassword.length >= 8;
  const valid = userPassword.length >= 8 && userPassword === confirm && (ownerPassword === '' || ownerSet);

  return (
    <Modal
      title="Protect with password"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!valid || busy}
            onClick={async () => {
              const s = store.getSnapshot();
              if (!s.fileBytes) return;
              setBusy(true);
              try {
                // Bake current edits in first, then encrypt the result
                const edited = await exportModifiedPdf({
                  fileName: s.fileName,
                  sourceBytes: s.fileBytes,
                  pages: s.pages,
                  annotations: s.annotations,
                  bates: s.bates ?? undefined,
                  watermark: s.watermark ?? undefined,
                  headerFooter: s.headerFooter ?? undefined,
                  flattenForms: s.flattenForms,
                  // G1 (Unified Workflow close-out): carry the session's
                  // document-level attachments into the encrypted copy — the
                  // rebuild drops source /Names, so without the re-embed step
                  // every -protected.pdf silently lost embedded files.
                  attachments: s.attachments,
                  attachmentsOpenOnLaunch: s.attachmentsOpenOnLaunch,
                  burnDpi: s.prefs.burnDpi,
                  burnJpegQuality: s.prefs.burnJpegQuality,
                });
                const bytes = await encryptPdfBytes(edited, {
                  userPassword,
                  // S-04: a distinct owner password enforces the permission
                  // flags; empty falls back to the open password (advisory).
                  ownerPassword: ownerSet ? ownerPassword : userPassword,
                  allowPrinting,
                  allowCopying,
                  allowModifying,
                  allowAnnotating,
                  allowFillingForms,
                  allowDocumentAssembly,
                });
                triggerAutoDownload(`${baseName()}-protected.pdf`, bytes as unknown as BlobPart, 'application/pdf');
                store.closeModal();
                // Honest reporting, same contract as the central Save (Task 56)
                const attStats = getLastAttachmentApply();
                const droppedNote = attStats && attStats.dropped > 0 ? ` — ${attStats.dropped} attachment(s) could not be embedded` : '';
                store.toast(droppedNote ? `Encrypted copy downloading${droppedNote}` : 'Encrypted copy downloading (AES-256)');
                logAction('protect', s.fileName, `AES-256${droppedNote}`);
              } catch (error) {
                store.toast(`Encryption failed: ${error instanceof Error ? error.message : 'unknown'}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <span className="pe-spinner" /> : <><Lock size={14} /> Encrypt &amp; download</>}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label">Password to open the document (min 8 chars)</label>
        <input
          className="pe-input"
          type="password"
          value={userPassword}
          onChange={(e) => setUserPassword(e.target.value)}
          autoComplete="new-password"
          aria-label="Document password"
        />
      </div>
      <div className="field">
        <label className="field-label">Confirm password</label>
        <input
          className="pe-input"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          aria-label="Confirm password"
        />
        {confirm && userPassword !== confirm && <span className="hint">Passwords do not match</span>}
      </div>
      <div className="field">
        <label className="field-label">Owner password (advanced) — optional, min 8 chars</label>
        <input
          className="pe-input"
          type="password"
          value={ownerPassword}
          onChange={(e) => setOwnerPassword(e.target.value)}
          autoComplete="new-password"
          aria-label="Owner password"
        />
        <span className="hint">
          Enforces the permission checkboxes below in strict viewers. Leave empty to reuse the
          open password — the permissions are then advisory only, because anyone holding the
          password is also the document owner.
        </span>
      </div>
      <div className="field">
        <span className="field-label">
          Allow readers to {ownerSet ? '(enforced by the distinct owner password)' : '(advisory unless a distinct owner password is set)'}
        </span>
        {([
          ['Printing', allowPrinting, setAllowPrinting],
          ['Copy text & images', allowCopying, setAllowCopying],
          ['Modify content', allowModifying, setAllowModifying],
          ['Annotate', allowAnnotating, setAllowAnnotating],
          ['Fill form fields', allowFillingForms, setAllowFillingForms],
          ['Assemble pages', allowDocumentAssembly, setAllowDocumentAssembly],
        ] as Array<[string, boolean, (v: boolean) => void]>).map(([label, value, setter]) => (
          <label key={label} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0' }}>
            <input type="checkbox" checked={value} onChange={(e) => setter(e.target.checked)} />
            {label}
          </label>
        ))}
      </div>
      <p className="hint">
        AES-256 encryption (ISO 32000-2 recommended cipher) applied fully in your browser. The
        result is a new <code>-protected.pdf</code> download that includes the document&apos;s
        current attachments; your editing session stays open and unencrypted.
      </p>
    </Modal>
  );
}

/* --------------------------- Header & Footer --------------------------- */

const DEFAULT_HF: HeaderFooterConfig = {
  enabled: true,
  left: '',
  center: '{{page}} / {{pages}}',
  right: '{{date}}',
  band: 'bottom',
  margin: 24,
  fontSize: 10,
  color: '#555555',
  startPage: 1,
  endPage: 0,
};

export function HeaderFooterModal() {
  const { headerFooter, pages } = store.getSnapshot();
  const [cfg, setCfg] = useState<HeaderFooterConfig>(headerFooter ?? DEFAULT_HF);
  const patch = (p: Partial<HeaderFooterConfig>) => setCfg((c) => ({ ...c, ...p }));

  return (
    <Modal
      title="Header & footer"
      onClose={() => store.closeModal()}
      footer={
        <>
          {headerFooter && (
            <button
              className="btn ghost"
              onClick={() => {
                store.setHeaderFooter(null);
                store.closeModal();
                store.toast('Header & footer removed');
              }}
            >
              Remove
            </button>
          )}
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            onClick={() => {
              store.setHeaderFooter({ ...cfg, enabled: true, endPage: cfg.endPage || pages.length });
              store.closeModal();
              store.toast('Header & footer will be applied on export');
            }}
          >
            <BaselineIcon size={14} /> Apply
          </button>
        </>
      }
    >
      <p className="hint">
        Tokens: <code>{'{{page}}'}</code> page number · <code>{'{{pages}}'}</code> total ·{' '}
        <code>{'{{date}}'}</code> today · <code>{'{{file}}'}</code> file name. Applied losslessly at
        export, rotation-aware.
      </p>
      <div className="hf-grid">
        {(['left', 'center', 'right'] as const).map((slot) => (
          <div className="field" key={slot}>
            <label className="field-label">{slot[0].toUpperCase() + slot.slice(1)}</label>
            <input
              className="pe-input"
              value={cfg[slot]}
              onChange={(e) => patch({ [slot]: e.target.value })}
              placeholder={slot === 'center' ? '{{page}} / {{pages}}' : ''}
              aria-label={`${slot} text`}
            />
          </div>
        ))}
      </div>
      <div className="hf-grid">
        <div className="field">
          <label className="field-label">Position</label>
          <select className="pe-select" value={cfg.band} onChange={(e) => patch({ band: e.target.value as HeaderFooterConfig['band'] })} aria-label="Position">
            <option value="top">Top</option>
            <option value="bottom">Bottom</option>
            <option value="both">Top and bottom</option>
          </select>
        </div>
        <div className="field">
          <label className="field-label">Font size</label>
          <NumberInput className="pe-input" min={6} max={36} value={cfg.fontSize}
            onChange={(n) => patch({ fontSize: n || 10 })} ariaLabel="Font size" />
        </div>
        <div className="field">
          <label className="field-label">Margin (pt)</label>
          <NumberInput className="pe-input" min={6} max={120} value={cfg.margin}
            onChange={(n) => patch({ margin: n || 24 })} ariaLabel="Margin" />
        </div>
        <div className="field">
          <label className="field-label">Color</label>
          <input type="color" className="pe-color" value={cfg.color}
            onChange={(e) => patch({ color: e.target.value })} aria-label="Color" />
        </div>
      </div>
      <div className="hf-grid">
        <div className="field">
          <label className="field-label">From page</label>
          <NumberInput className="pe-input" min={1} max={pages.length} value={cfg.startPage}
            onChange={(n) => patch({ startPage: n || 1 })} ariaLabel="From page" />
        </div>
        <div className="field">
          <label className="field-label">To page (0 = last)</label>
          <NumberInput className="pe-input" min={0} max={pages.length} value={cfg.endPage}
            onChange={(n) => patch({ endPage: n })} ariaLabel="To page" />
        </div>
      </div>
    </Modal>
  );
}

/* --------------------------- Extract images --------------------------- */

export function ExtractImagesModal() {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<number | null>(null);
  const inputRef = useRef<number>(0);

  const run = async () => {
    const s = store.getSnapshot();
    if (!s.pdfDoc) return;
    setBusy(true);
    setFound(null);
    const taskId = `imgs-${Date.now()}`;
    store.setBackgroundTask({ id: taskId, label: 'Extracting images', progress: 0, startedAt: Date.now() });
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      let count = 0;
      for (let i = 0; i < s.pages.length; i++) {
        const page = s.pages[i];
        if (page.isBlank) continue;
        const images = await extractEmbeddedImages(s.pdfDoc, page.originalIndex);
        images.forEach((img, j) => {
          count++;
          zip.file(`page-${String(i + 1).padStart(3, '0')}-img-${String(j + 1).padStart(2, '0')}.png`, img.dataUrl.split(',')[1], { base64: true });
        });
        store.updateBackgroundTaskProgress(taskId, (i + 1) / s.pages.length);
      }
      setFound(count);
      if (!count) {
        store.toast('No embedded raster images found');
        return;
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      triggerAutoDownload(`${baseName()}-images.zip`, blob, 'application/zip');
      store.toast(`Extracted ${count} image(s) — downloading zip`);
      logAction('extract-images', baseName(), `${count} images`);
    } catch (error) {
      store.toast(`Image extraction failed: ${error instanceof Error ? error.message : 'unknown'}`);
    } finally {
      store.setBackgroundTask(null);
      setBusy(false);
      inputRef.current++;
    }
  };

  return (
    <Modal
      title="Extract images"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Close</button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? <span className="pe-spinner" /> : <><Images size={14} /> Extract all images</>}
          </button>
        </>
      }
    >
      <p className="hint">
        Scans every page for embedded raster images (photos, logos, scanned figures) and downloads
        them as PNG files in a zip. Vector graphics are not included.
      </p>
      {found !== null && (
        <div className="hint">
          {found ? <><b>{found}</b> image(s) extracted.</> : 'No embedded raster images found in this document.'}
        </div>
      )}
    </Modal>
  );
}

/* --------------------------- Password gate --------------------------- */

export function PasswordModal() {
  const { passwordGate } = store.getSnapshot();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!passwordGate) return null;

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError('');
    const ok = await store.openWithPassword(password);
    setBusy(false);
    if (ok) {
      store.closeModal();
      store.toast('Document unlocked in editor');
    } else {
      setError('Incorrect password — try again');
    }
  };

  return (
    <Modal
      title="Password required"
      onClose={() => {
        store.cancelPasswordGate();
        store.closeModal();
      }}
      footer={
        <>
          <button
            className="btn"
            onClick={() => {
              store.cancelPasswordGate();
              store.closeModal();
            }}
          >
            Cancel
          </button>
          <button className="btn primary" disabled={!password || busy} onClick={() => void submit()}>
            {busy ? <span className="pe-spinner" /> : <><Unlock size={14} /> Unlock</>}
          </button>
        </>
      }
    >
      <p className="hint">
        <b>{passwordGate.fileName}</b> is encrypted ({fmtSize(passwordGate.size)}). Enter the
        password to open it. Nothing is uploaded — decryption happens locally.
      </p>
      <div className="field">
        <label className="field-label">Document password</label>
        <input
          className="pe-input"
          type="password"
          value={password}
          autoFocus
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
          aria-label="Document password"
        />
        {error && <span className="hint" style={{ color: 'var(--danger, #e5484d)' }}>{error}</span>}
      </div>
      <p className="hint">
        Tip: to produce a copy without a password, open the document and use{' '}
        <b>Protect → Rebuild decrypted copy</b>.
      </p>
    </Modal>
  );
}
