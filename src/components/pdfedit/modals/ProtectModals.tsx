'use client';

// Protect & output modals: Watermark, Bates numbering, Link URL, Extract text (+ opt-in OCR).

import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Sparkles } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { Modal } from './Modal';
import { NumberInput } from '../controls';
import { isSafeLinkUrl } from '@/engine/sanitize';
import { extractPageText, loadDocument, renderPageToDataUrl, type LoadedDocument } from '@/engine/pdfRenderer';
import { triggerAutoDownload } from '@/engine/storage';
import { logAction } from '@/engine/audit';
import { loadImageFromUrl, preprocessImageForOcrAsync, type OcrPreprocessStats } from '@/engine/ocrEngine';
import { digestName } from '@/engine/sign/verify';
import {
  getOcrWorker,
  markOcrWorkerBusy,
  markOcrWorkerIdle,
  terminateOcrWorker,
  type TesseractWorkerLike,
} from '@/engine/ocrRecognize';

/* --------------------------- Watermark --------------------------- */

export function WatermarkModal() {
  const { watermark } = store.getSnapshot();
  const [text, setText] = useState(watermark?.text ?? 'CONFIDENTIAL');
  const [fontSize, setFontSize] = useState(watermark?.fontSize ?? 56);
  const [color, setColor] = useState(watermark?.color ?? '#ef4444');
  const [opacity, setOpacity] = useState(watermark?.opacity ?? 0.18);
  const [rotation, setRotation] = useState(watermark?.rotation ?? -45);

  return (
    <Modal
      title="Watermark (applied on export)"
      onClose={() => store.closeModal()}
      footer={
        <>
          {watermark && (
            <button
              className="btn danger"
              onClick={() => {
                store.setWatermark(null);
                store.closeModal();
                store.toast('Watermark removed');
              }}
            >
              Remove
            </button>
          )}
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            disabled={!text.trim()}
            onClick={() => {
              store.setWatermark({ text, fontSize, color, opacity, rotation });
              store.closeModal();
              store.toast('Watermark configured — applied when you Save PDF');
            }}
          >
            Apply watermark
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label">Text</label>
        <input className="pe-input" value={text} onChange={(e) => setText(e.target.value)} aria-label="Watermark text" />
      </div>
      <div className="prop-row">
        <label>Font size</label>
        <NumberInput min={10} max={140} value={fontSize} onChange={(n) => setFontSize(n || 48)} ariaLabel="Watermark font size" />
      </div>
      <div className="prop-row">
        <label>Color</label>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Watermark color" />
      </div>
      <div className="field">
        <label className="field-label">Opacity — {Math.round(opacity * 100)}%</label>
        <input type="range" min={0.05} max={0.6} step={0.01} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
      </div>
      <div className="field">
        <label className="field-label">Rotation — {rotation}°</label>
        <input type="range" min={-90} max={90} step={5} value={rotation} onChange={(e) => setRotation(Number(e.target.value))} />
      </div>
      <p className="hint">
        The watermark is drawn as real vector text on every page during lossless export — it is not
        baked into the preview until you save.
      </p>
    </Modal>
  );
}

/* ----------------------------- Bates ----------------------------- */

export function BatesModal() {
  const { bates, pages } = store.getSnapshot();
  const [prefix, setPrefix] = useState(bates?.prefix ?? 'EX-');
  const [suffix, setSuffix] = useState(bates?.suffix ?? '');
  const [startNumber, setStartNumber] = useState(bates?.startNumber ?? 1);
  const [minDigits, setMinDigits] = useState(bates?.minDigits ?? 4);
  const [fontSize, setFontSize] = useState(bates?.fontSize ?? 10);
  const [color, setColor] = useState(bates?.color ?? '#111111');
  const [position, setPosition] = useState<NonNullable<typeof bates>['position']>(bates?.position ?? 'bottom-right');

  const preview = `${prefix}${String(startNumber).padStart(Math.max(1, minDigits), '0')}${suffix}`;

  return (
    <Modal
      title="Bates numbering (applied on export)"
      onClose={() => store.closeModal()}
      footer={
        <>
          {bates && (
            <button
              className="btn danger"
              onClick={() => {
                store.setBates(null);
                store.closeModal();
                store.toast('Bates numbering removed');
              }}
            >
              Remove
            </button>
          )}
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            onClick={() => {
              store.setBates({
                enabled: true, prefix, suffix, startNumber, minDigits, fontSize, color, position,
              });
              store.closeModal();
              store.toast('Bates configured — stamped across all pages on Save PDF');
            }}
          >
            Apply Bates
          </button>
        </>
      }
    >
      <div className="prop-row">
        <label>Prefix</label>
        <input className="pe-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} style={{ width: 90 }} aria-label="Bates prefix" />
        <label>Start</label>
        <NumberInput min={0} value={startNumber} onChange={(n) => setStartNumber(n || 1)} ariaLabel="Start number" />
      </div>
      <div className="prop-row">
        <label>Suffix</label>
        <input className="pe-input" value={suffix} onChange={(e) => setSuffix(e.target.value)} style={{ width: 90 }} aria-label="Bates suffix" />
        <label>Digits</label>
        <NumberInput min={1} max={10} value={minDigits} onChange={(n) => setMinDigits(n || 4)} ariaLabel="Minimum digits" />
      </div>
      <div className="prop-row">
        <label>Font size</label>
        <NumberInput min={6} max={28} value={fontSize} onChange={(n) => setFontSize(n || 10)} ariaLabel="Bates font size" />
        <label>Color</label>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Bates color" />
      </div>
      <div className="field">
        <label className="field-label">Position</label>
        <select className="pe-select" value={position} onChange={(e) => setPosition(e.target.value as never)} aria-label="Bates position">
          {[
            'top-left', 'top-center', 'top-right',
            'bottom-left', 'bottom-center', 'bottom-right',
          ].map((p) => (
            <option key={p} value={p}>{p.replace('-', ' ')[0].toUpperCase() + p.slice(1).replace('-', ' ')}</option>
          ))}
        </select>
      </div>
      <div className="sig-preview" style={{ minHeight: 54 }}>
        <b style={{ fontFamily: 'monospace' }}>{preview}</b>
        <span className="hint">— first of {pages.length} pages</span>
      </div>
      <p className="hint">
        Numbering uses the effective (rotated) page dimensions for placement — correct on rotated
        pages (spec B9).
      </p>
    </Modal>
  );
}

/* ------------------------------ Link ------------------------------ */

export function LinkModal() {
  const { linkTargetId, annotations } = store.getSnapshot();
  const ann = annotations.find((a) => a.id === linkTargetId);
  const [url, setUrl] = useState(ann && ann.type === 'link' ? ann.url : 'https://');

  return (
    <Modal
      title="Link target"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button
            className="btn danger"
            onClick={() => {
              if (linkTargetId) store.deleteAnnotation(linkTargetId);
              store.closeModal();
            }}
          >
            Delete link
          </button>
          <button className="btn" onClick={() => store.closeModal()}>Cancel</button>
          <button
            className="btn primary"
            onClick={() => {
              if (!isSafeLinkUrl(url)) {
                store.toast('Only http(s) and mailto links are supported');
                return;
              }
              if (linkTargetId) store.updateAnnotation(linkTargetId, { url: url.trim() } as never);
              store.closeModal();
              store.toast('Link saved');
            }}
          >
            Save link
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label">URL</label>
        <input
          className="pe-input"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com"
          aria-label="Link URL"
        />
        <span className="hint">
          Exported as a real PDF /Link annotation with a /URI action — http(s) and mailto only.
        </span>
      </div>
    </Modal>
  );
}

/* -------------------------- Extract text -------------------------- */

// X-01 follow-up: both extraction paths read the EXPORTED (redacted, edited)
// document, never the live one — redacted text still lives in the live doc.
import { exportedPageInfos, loadExportedDoc } from '../exportActions';

export function TextExtractModal() {
  const { pages, currentPageIndex, pdfDoc, fileName } = store.getSnapshot();
  const [scope, setScope] = useState<'current' | 'all'>('all');
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ocrConsent, setOcrConsent] = useState(false);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [enhance, setEnhance] = useState(true);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const extractEmbedded = async () => {
    if (!pdfDoc) return;
    setBusy(true);
    let fresh: LoadedDocument | null = null;
    try {
      // X-01 follow-up: preview the EXPORTED (redacted, edited) document.
      fresh = await loadExportedDoc('Preparing secure export…');
      const infos = exportedPageInfos(fresh, pages);
      const idx = scope === 'current'
        ? [currentPageIndex]
        : infos.map((_, i) => i);
      const parts: string[] = [];
      for (const i of idx) {
        parts.push(`----- Page ${i + 1} -----\n`);
        if (!infos[i].isBlank) parts.push(await extractPageText(fresh.pdfDoc, infos[i].originalIndex));
        parts.push('\n\n');
      }
      setText(parts.join(''));
      logAction('extract-text-preview', fileName, `${idx.length} pages`);
    } catch {
      // Fail-closed honesty: the export gate (or extraction) can genuinely
      // fail — surface it instead of the historical silent no-op.
      store.toast('Text extraction failed');
    } finally {
      setBusy(false);
      if (fresh) {
        try {
          await fresh.pdfDoc.loadingTask.destroy();
        } catch {
          // destroy best-effort
        }
      }
    }
  };

  const runOcr = async () => {
    if (!pdfDoc || !ocrConsent) return;
    setOcrRunning(true);
    let worker: TesseractWorkerLike | null = null;
    let fresh: LoadedDocument | null = null;
    try {
      // X-01 follow-up: OCR the EXPORTED (redacted, edited) document — the
      // live doc still carries redacted-but-present text. The export pass
      // shows its own "Preparing secure export…" background task first.
      fresh = await loadExportedDoc('Preparing secure export…');
      const infos = exportedPageInfos(fresh, pages);
      const taskId = `ocr-${Date.now()}`;
      store.setBackgroundTask({ id: taskId, label: 'OCR running (background)', progress: 0, startedAt: Date.now() });
      // R8 (audit §9.1): worker core + English language data are self-hosted
      // under /ocr/ — zero third-party network traffic. Bug-Hunt C1: this boot
      // used to call raw createWorker with NO errorHandler, deadline or
      // watchdog — a failed/absent asset fetch hung the modal forever with no
      // error. Route through getOcrWorker (errorHandler + per-caller deadline
      // + size-scaled watchdog) and share the per-language singleton, so the
      // Task-58 prefetch warm-up is reused at zero boot cost when it fired.
      worker = await getOcrWorker('eng', (m) => {
        if (m.status === 'recognizing text') store.updateBackgroundTaskProgress(taskId, m.progress);
      });
      const scope_ = scope === 'current' ? [currentPageIndex] : infos.map((_, i) => i);
      const parts: string[] = [];
      const preStats: OcrPreprocessStats[] = [];
      // Bug-Hunt C3 — mark the shared singleton busy across the batch so a
      // concurrent Advanced-OCR run's batch-end terminate defers instead of
      // killing this recognize (which would never settle).
      markOcrWorkerBusy('eng');
      let batchError: unknown;
      try {
        for (let n = 0; n < scope_.length; n++) {
          const i = scope_[n];
          const info = infos[i];
          parts.push(`----- Page ${i + 1} -----\n`);
          if (!info.isBlank) {
            // PNG (not JPEG) — binarization-friendly edges, no chroma artifacts.
            const dataUrl = await renderPageToDataUrl(fresh.pdfDoc, info.originalIndex, info.rotation, 1700, 'image/png');
            let ocrInput: string = dataUrl;
            if (enhance) {
              // Advanced pre-processing: contrast stretch -> deskew -> Otsu
              // binarize -> denoise (imageOpsCore, off-thread via the imageops
              // worker with a pixel-identical sync fallback — Task 58).
              const img = await loadImageFromUrl(dataUrl);
              const pre = await preprocessImageForOcrAsync(img);
              preStats.push(pre.stats);
              ocrInput = pre.canvas.toDataURL('image/png');
            }
            const { data } = (await worker.recognize(ocrInput)) as { data: { text: string } };
            parts.push(data.text);
          }
          parts.push('\n\n');
          store.updateBackgroundTaskProgress(taskId, (n + 1) / scope_.length);
        }
      } catch (error) {
        batchError = error;
      } finally {
        markOcrWorkerIdle('eng');
      }
      if (batchError) throw batchError;
      const result = parts.join('');
      setText(result);
      // store-level auto download — survives navigating away (docs/ARCHITECTURE.md §9)
      const base = fileName.replace(/\.pdf$/i, '') || 'document';
      triggerAutoDownload(`${base}-ocr.txt`, result, 'text/plain');
      store.setBackgroundTask(null);
      if (preStats.length) {
        const deskewed = preStats.filter((s) => s.deskewApplied).length;
        const maxSkew = Math.max(...preStats.map((s) => Math.abs(s.deskewAngleDeg)));
        const avgMs = Math.round(preStats.reduce((a, s) => a + s.durationMs, 0) / preStats.length);
        logAction(
          'ocr-enhance',
          fileName,
          `${preStats.length} page(s): ${deskewed} deskewed (max ${maxSkew.toFixed(1)}°), ` +
            `otsu ${preStats[0].otsuThreshold}, ~${avgMs}ms/page`,
        );
        store.toast(`OCR complete — .txt downloaded (enhanced: ${deskewed}/${preStats.length} deskewed)`);
      } else {
        store.toast('OCR complete — .txt downloaded');
      }
    } catch (error) {
      store.setBackgroundTask(null);
      logAction('ocr-error', fileName, error instanceof Error ? error.message : String(error));
      store.toast('OCR failed — see Settings → Bug & Crash Capture');
    } finally {
      if (fresh) {
        // Release the temporary pdf.js document (pdfRenderer exposes no
        // destroy helper yet — loadingTask.destroy() is the typed public
        // teardown; PDFDocumentProxy.destroy is absent from the pdfjs-dist 6
        // typings).
        try {
          await fresh.pdfDoc.loadingTask.destroy();
        } catch {
          // destroy best-effort
        }
      }
      // Always release the WASM worker thread — previously leaked on error paths.
      // (terminateOcrWorker honors the C3 busy-guard and notes prefetch state.)
      try {
        await terminateOcrWorker('eng');
      } catch {
        // terminate best-effort
      }
      setOcrRunning(false);
    }
  };

  const hasTextLayer = pages.some((p) => !p.isBlank);

  return (
    <Modal
      title="Extract text"
      onClose={() => store.closeModal()}
      wide
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Close</button>
          <button
            className="btn primary"
            disabled={!text}
            onClick={() => {
              const base = fileName.replace(/\.pdf$/i, '') || 'document';
              triggerAutoDownload(`${base}-text.txt`, text ?? '', 'text/plain');
              store.toast('Text downloaded');
            }}
          >
            <Download size={14} /> Download .txt
          </button>
        </>
      }
    >
      <div className="prop-row">
        <label className="check-row" style={{ marginRight: 12 }}>
          <input type="radio" name="extract-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
          <span>All pages ({pages.length})</span>
        </label>
        <label className="check-row">
          <input type="radio" name="extract-scope" checked={scope === 'current'} onChange={() => setScope('current')} />
          <span>Current page ({currentPageIndex + 1})</span>
        </label>
        <button className="btn small" onClick={() => void extractEmbedded()} disabled={busy || !hasTextLayer}>
          {busy ? <span className="pe-spinner" /> : <><Sparkles size={13} /> Extract embedded text</>}
        </button>
      </div>
      {!hasTextLayer && <p className="hint">No pages available.</p>}

      <p className="hint">
        Embedded extraction is instant and 100% offline. For scanned documents without a text layer,
        run OCR — the English language pack (~3 MB) is <b>bundled with the app under /ocr/</b> and
        loads entirely offline; no CDN, no third-party requests.
      </p>
      <label className="check-row">
        <input type="checkbox" checked={ocrConsent} onChange={(e) => setOcrConsent(e.target.checked)} />
        <span>
          I understand OCR loads the bundled language pack (~3 MB) into memory and runs as a
          background task that auto-downloads the .txt even if I navigate away.
        </span>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={enhance} onChange={(e) => setEnhance(e.target.checked)} />
        <span>
          Enhance scans before OCR — deskew · contrast stretch · adaptive binarization
          (recommended for skewed or faint pages; disable for clean digital pages)
        </span>
      </label>
      <button className="btn" onClick={() => void runOcr()} disabled={!ocrConsent || ocrRunning}>
        {ocrRunning ? <span className="pe-spinner" /> : 'Run OCR (background)'}
      </button>

      <textarea
        ref={areaRef}
        className="pe-input pe-scroll"
        rows={10}
        readOnly
        value={text ?? 'Extracted text will appear here…'}
        aria-label="Extracted text"
        style={{ fontFamily: 'monospace', fontSize: 11.5 }}
      />
    </Modal>
  );
}

/* ------------------------ Advanced OCR (searchable PDF) ------------------------ */

// Sejda/Acrobat "Recognize Text" parity: recognize scanned pages and burn an
// invisible, positioned text layer so the document becomes selectable,
// searchable and copyable — while still LOOKING like the original scan.
// The result can be reopened in the editor, where Edit Text then works.

import { ScanSearch, FileDown, FolderOpen } from 'lucide-react';
import { buildSearchableOcrPdf, type SearchableOcrResult } from '@/engine/ocrLayer';
import {
  getOcrLangsStatus,
  isBundledOcrLang,
  OCR_LANGS,
  type OcrLangStatus,
} from '@/engine/ocrLangs';
// X-01 (Bug-Hunt 2026-12-05): the searchable layer is built from the EXPORTED
// (redacted, edited) document, never the live/raw one — see run() below.
import { getExportedStateBytes } from '../exportActions';

export function AdvancedOcrModal() {
  const { pages, currentPageIndex, pdfDoc, fileName, fileBytes } = store.getSnapshot();
  // Task 90: the run's live progress (page N/M — recognizing text…) used to
  // render ONLY in the bottom-right status bar, behind this modal's dimmed
  // backdrop — inside the modal the Run button showed a bare spinner. The
  // modal now subscribes to the same backgroundTask and mirrors it here.
  const { backgroundTask } = useAppStore();
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SearchableOcrResult | null>(null);
  const [resultBlob, setResultBlob] = useState<File | null>(null);
  // Language model: English is bundled (offline, zero download); every other
  // language is user-opted-in and fetched once from the CDN on first use, then
  // cached in IndexedDB and available offline (src/engine/ocrLangs.ts).
  const [lang, setLang] = useState('eng');
  const [langStatuses, setLangStatuses] = useState<Record<string, OcrLangStatus>>({});
  const refreshLangStatuses = () => {
    void getOcrLangsStatus().then((rows) => {
      setLangStatuses(Object.fromEntries(rows.map((r) => [r.code, r.status])));
    });
  };
  useEffect(refreshLangStatuses, []); // statuses live outside React (IndexedDB) — mount-only read is intentional

  const langLabel = (code: string, name: string, approxMb: number) => {
    const st = langStatuses[code];
    if (st === 'bundled') return `${name} — bundled, works offline`;
    if (st === 'ready') return `${name} — downloaded, works offline`;
    if (st === 'unknown') return `${name} — ~${approxMb} MB (one-time download)`;
    return `${name} — ~${approxMb} MB (downloads once on first use)`;
  };

  const run = async () => {
    if (!pdfDoc || !fileBytes) return;
    const picked = OCR_LANGS.find((l) => l.code === lang);
    const needsDownload = !!picked && !isBundledOcrLang(lang) && langStatuses[lang] === 'not-downloaded';
    setRunning(true);
    setResult(null);
    setResultBlob(null);
    let fresh: LoadedDocument | null = null;
    try {
      // X-01 (Bug-Hunt 2026-12-05): build the searchable layer from the
      // EXPORTED (redacted, edited) document — the raw original bytes still
      // carry redacted-but-extractable text and pages deleted afterwards.
      // Fail-closed: an export failure aborts the run in the catch below and
      // NEVER falls back to the unredacted source.
      const exported = await getExportedStateBytes('Preparing secure export…');
      const taskId = `advocr-${Date.now()}`;
      store.setBackgroundTask({
        id: taskId,
        label: needsDownload
          ? `Advanced OCR — downloading ${picked?.name ?? lang} data (~${picked?.approxMb ?? '?'} MB, one-time)…`
          : 'Advanced OCR (searchable layer)',
        progress: 0,
        startedAt: Date.now(),
      });
      fresh = await loadDocument(exported);
      const targets = scope === 'current' ? [fresh.pages[currentPageIndex]] : fresh.pages;
      const out = await buildSearchableOcrPdf(
        exported,
        fresh.pdfDoc,
        targets, // full PageInfo — viewX/viewY ride through for origin-correct text placement (Bug-Hunt A3)
        {
          lang,
          onProgress: (fraction, status) => {
            store.setBackgroundTask({ id: taskId, label: `Advanced OCR — ${status}`, progress: fraction, startedAt: Date.now() });
          },
        },
      );
      setResult(out);
      const base = fileName.replace(/\.pdf$/i, '') || 'document';
      const file = new File([out.bytes as unknown as BlobPart], `${base}-searchable.pdf`, { type: 'application/pdf' });
      setResultBlob(file);
      triggerAutoDownload(`${base}-searchable.pdf`, out.bytes as unknown as BlobPart, 'application/pdf');
      const totalWords = out.perPage.reduce((a, p) => a + p.words, 0);
      const avg = out.perPage.length
        ? Math.round(out.perPage.reduce((a, p) => a + p.avgConfidence, 0) / out.perPage.length)
        : 0;
      store.toast(`OCR layer built (${picked?.name ?? lang}) — ${totalWords} words, avg confidence ${avg}%. Download started.`);
      logAction('advanced-ocr', fileName, `${out.perPage.length} page(s), ${totalWords} words, conf ${avg}%, lang ${lang}`);
      store.setOcrLanguage(lang); // remember for automatic conversion pre-passes (persisted)
      store.setBackgroundTask(null);
      refreshLangStatuses(); // a first-use download just landed in the cache
    } catch (error) {
      store.setBackgroundTask(null);
      logAction('advanced-ocr-error', fileName, error instanceof Error ? error.message : String(error));
      if (error instanceof Error && error.message.startsWith('secure export failed')) {
        // X-01: the export pass failed — say so; do NOT blame the language
        // download (fail-closed abort, nothing was leaked or downloaded).
        store.toast(`Advanced OCR failed — ${error.message}`);
      } else if (needsDownload) {
        store.toast(
          `Could not download the ${picked?.name ?? lang} OCR data (~${picked?.approxMb ?? '?'} MB). Check your connection and try again — English works offline.`,
        );
      } else {
        store.toast(`Advanced OCR failed — see Settings → Bug & Crash Capture`);
      }
    } finally {
      setRunning(false);
      if (fresh) {
        // Release the temporary pdf.js document (pdfRenderer exposes no
        // destroy helper yet — loadingTask.destroy() is the typed public
        // teardown; PDFDocumentProxy.destroy is absent from the pdfjs-dist 6
        // typings).
        try {
          await fresh.pdfDoc.loadingTask.destroy();
        } catch {
          // destroy best-effort
        }
      }
    }
  };

  const openInEditor = () => {
    if (!resultBlob) return;
    void store.openFile(resultBlob);
    store.closeModal();
  };

  return (
    <Modal
      title="Advanced OCR — make scanned pages searchable"
      onClose={() => store.closeModal()}
      wide
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()}>Close</button>
          {result && (
            <button className="btn primary" onClick={openInEditor} title="Reopen the searchable copy here — text becomes selectable and Edit Text works on it">
              <FolderOpen size={14} /> Open in editor
            </button>
          )}
        </>
      }
    >
      <p className="hint">
        Recognizes the scanned pages with the bundled offline Tesseract engine (enhance → deskew →
        recognize) and burns an <b>invisible text layer</b> at the exact word positions. The page keeps
        its original look — the text underneath becomes real: select, copy, search. Reopen the result
        here and <b>Edit Text</b> works on it too.
      </p>
      <div className="prop-row" style={{ alignItems: 'center' }}>
        <label htmlFor="advocr-lang" style={{ minWidth: 70 }}>Language</label>
        <select
          id="advocr-lang"
          data-testid="advocr-lang"
          value={lang}
          onChange={(e) => setLang(e.target.value)}
          disabled={running}
          style={{ flex: 1 }}
        >
          {OCR_LANGS.map((l) => (
            <option key={l.code} value={l.code}>{langLabel(l.code, l.name, l.approxMb)}</option>
          ))}
        </select>
      </div>
      <p className="hint" style={{ marginTop: 4 }}>
        English ships inside the app — fully offline, no download. Any other language is fetched once
        (~0.6–3.6 MB, only when you run OCR with it) and then cached in this browser, so it keeps
        working offline afterwards. Nothing is sent anywhere: recognition always runs on your device.
      </p>
      <div className="prop-row">
        <label className="check-row" style={{ marginRight: 12 }}>
          <input type="radio" name="advocr-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
          <span>All pages ({pages.length})</span>
        </label>
        <label className="check-row">
          <input type="radio" name="advocr-scope" checked={scope === 'current'} onChange={() => setScope('current')} />
          <span>Current page ({currentPageIndex + 1})</span>
        </label>
      </div>
      <button className="btn primary" onClick={() => void run()} disabled={running}>
        {running ? <span className="pe-spinner" /> : <><ScanSearch size={14} /> Run Advanced OCR</>}
      </button>

      {running && backgroundTask && (
        <div
          className="ocr-progress"
          data-testid="advocr-progress"
          role="status"
          aria-live="polite"
          style={{ marginTop: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <Loader2 size={14} className="pe-spinner" />
            <span>{backgroundTask.label}</span>
            {backgroundTask.progress >= 0 && (
              <span style={{ marginLeft: 'auto', fontWeight: 600 }}>
                {Math.round(backgroundTask.progress * 100)}%
              </span>
            )}
          </div>
          <div className="task-progress" style={{ marginTop: 6 }} aria-hidden="true">
            <div
              style={{
                width:
                  backgroundTask.progress < 0 ? '40%' : `${Math.round(backgroundTask.progress * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {result && (
        <div className="prop-row" style={{ marginTop: 10, alignItems: 'flex-start' }}>
          <FileDown size={15} style={{ marginTop: 2 }} />
          <div>
            <div><b>Searchable PDF ready</b> — “{fileName.replace(/\.pdf$/i, '')}-searchable.pdf” downloaded.</div>
            <div className="hint" style={{ marginTop: 4 }}>
              {result.perPage.map((p) => (
                <span key={p.pageIndex} style={{ marginRight: 10 }}>
                  p{p.pageIndex + 1}: {p.words} words ({p.avgConfidence}%)
                </span>
              ))}
            </div>
            {/* single "Open in editor" action — the modal footer owns it (dedup 14e) */}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ------------------- Redact save confirmation (Task 90) ------------------- */

/**
 * Save-time confirmation when unapplied redaction boxes exist. Redactions are
 * irreversible in the exported file — the boxes burn in, the text underneath
 * is removed and redacted pages are rasterized so the covered image pixels
 * (the whole point of redaction on scans) are scrubbed from the output.
 * savePdfNow opens this modal instead of saving; "Save PDF" here re-enters
 * the save with skipRedactConfirm. Cancel leaves the boxes editable.
 */
export function RedactConfirmModal() {
  const { annotations } = useAppStore();
  const boxes = annotations.filter((a) => a.type === 'whiteout' && a.redact === true);
  const pageSet = [...new Set(boxes.map((b) => b.pageIndex))].sort((a, b) => a - b);
  const pageList = pageSet.map((i) => `p${i + 1}`).join(', ');
  const close = () => store.closeModal();
  const confirm = () => {
    close();
    logAction('redact-confirm', 'save', `boxes:${boxes.length} pages:${pageList}`);
    void import('../exportActions').then((m) => m.savePdfNow({ skipRedactConfirm: true }));
  };
  return (
    <Modal title="Save with redactions?" onClose={close}>
      <div data-testid="redact-confirm">
        <p>
          <b>{boxes.length}</b> redaction box{boxes.length === 1 ? '' : 'es'} on{' '}
          {pageSet.length === 1 ? 'page' : 'pages'} <b>{pageList}</b> will be burned in permanently
          when the PDF is saved:
        </p>
        <ul style={{ margin: '8px 0 8px 18px' }}>
          <li>Text underneath is <b>removed</b> from the document — not just covered.</li>
          <li>
            On scanned pages, the redacted page is <b>rasterized on save</b>: the pixels under the
            boxes are scrubbed from the file, so nothing survives in the exported image data.
          </li>
          <li>This cannot be undone in the exported file (undo still works here in the editor).</li>
        </ul>
        <div className="scanned-notice-foot">
          <button type="button" className="btn ghost" onClick={close} data-testid="redact-confirm-cancel">
            Cancel — keep editing
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn primary" data-testid="redact-confirm-save" onClick={confirm}>
            Save PDF with redactions
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ----------------------------- PDF/A preflight ----------------------------- */

import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { PreflightReport } from '@/engine/office/preflight';
import { checkPdfACompliance } from '../exportActions';

export function PreflightModal() {
  // U-02 (Bug-Hunt 2026-12-05): the Welcome "Check PDF/A" card opens this
  // modal without running the check first (window.__pdfeditPreflight is
  // written only by checkPdfACompliance), so it dead-ended on "No report
  // available". The modal now auto-runs the check on mount when no report
  // exists yet, shows its own busy indicator, and keeps a manual re-run
  // button for every other entry path. NOTE: the window global hand-off is
  // checkPdfACompliance's existing side effect — relied on for now (single
  // writer, read on demand).
  const { docLoaded } = store.getSnapshot();
  const [report, setReport] = useState<PreflightReport | null>(() =>
    (typeof window !== 'undefined'
      ? (window as unknown as Record<string, unknown>).__pdfeditPreflight
      : null) as PreflightReport | null,
  );
  const [running, setRunning] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const autoRan = useRef(false);

  const runCheck = async () => {
    if (running) return;
    setRunning(true);
    try {
      // checkPdfACompliance owns its failures (toast + background task) and
      // no-ops without a loaded document — the report global then simply
      // stays absent and the honest empty state below renders.
      await checkPdfACompliance();
      setReport(
        (window as unknown as Record<string, unknown>).__pdfeditPreflight as PreflightReport | null,
      );
    } finally {
      setRunning(false);
      setAttempted(true);
    }
  };

  useEffect(() => {
    if (autoRan.current) return; // StrictMode double-invoke guard
    autoRan.current = true;
    // Deferred: react-hooks/set-state-in-effect forbids a synchronous
    // setState path inside the effect body (runCheck sets `running` first);
    // a macrotask keeps the auto-run while satisfying the rule.
    const t = setTimeout(() => {
      if (!report) void runCheck();
    }, 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <Modal
      title="PDF/A-1b archival preflight"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => void runCheck()} disabled={running}>
            {running ? <span className="pe-spinner" /> : 'Re-run check'}
          </button>
          <button className="btn primary" onClick={() => store.closeModal()}>Close</button>
        </>
      }
    >
      {report ? (
        <>
          <div className="prop-row">
            {report.isPdfA1bCompliant
              ? <><CheckCircle2 size={16} style={{ color: 'var(--success)' }} /> <b>No blocking issues — compliant with PDF/A-1b checks.</b></>
              : <><AlertTriangle size={16} style={{ color: 'var(--warning, #d4a72c)' }} /> <b>Issues found — the document is not PDF/A-1b compliant.</b></>}
          </div>
          {report.issues.length === 0 ? (
            <p className="hint">All checks passed: metadata present, XMP metadata stream embedded, no encryption.</p>
          ) : (
            <div className="pe-scroll" style={{ maxHeight: 260 }}>
              {report.issues.map((issue, i) => (
                <div key={i} className="hint" style={{ marginBottom: 8 }}>
                  <b>[{issue.severity}] {issue.code}</b> — {issue.message}
                </div>
              ))}
            </div>
          )}
        </>
      ) : running ? (
        <p className="hint"><span className="pe-spinner" /> Running PDF/A-1b preflight…</p>
      ) : attempted && docLoaded ? (
        <p className="hint">Preflight could not complete — check the notification for details.</p>
      ) : (
        <p className="hint">No report available — run Preflight from the Export section.</p>
      )}
    </Modal>
  );
}

/* ------------------------ Scan Cleanup (Task 91) ------------------------ */

/**
 * Protect → Clean Scan: straighten tilted scans (±12° projection-variance
 * deskew), whiten dingy backgrounds (levels stretch), optional crisp B/W
 * binarization, 150/200/300 DPI, whole document or the current page. Two
 * outcomes: Apply to Document (reloads the cleaned bytes into the editor —
 * page order/sizes preserved so annotations stay valid) or Download Cleaned
 * PDF. The rebuild is destructive on scoped pages (no text layer) — stated
 * in the modal, same honesty as the Compress rasterize presets.
 */
export function ScanCleanupModal() {
  const { pdfDoc, fileBytes, pages, currentPageIndex, fileName, docLoaded } = useAppStore();
  const [deskew, setDeskew] = useState(true);
  const [whiten, setWhiten] = useState(true);
  const [binarize, setBinarize] = useState(false);
  const [dpi, setDpi] = useState(200);
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ p: number; label: string } | null>(null);
  const [results, setResults] = useState<Array<{ seq: number; angle: number }>>([]);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState<Uint8Array | null>(null);

  const run = async () => {
    if (!pdfDoc || !fileBytes || running) return;
    setRunning(true);
    setDone(false);
    setResults([]);
    setPending(null);
    setProgress({ p: 0, label: 'Preparing…' });
    const scopePages = scope === 'current' ? [currentPageIndex] : pages.map((_, i) => i);
    try {
      const { cleanupScanToPdfBytes } = await import('@/engine/scanCleanup');
      const res = await cleanupScanToPdfBytes(
        pdfDoc,
        fileBytes,
        pages,
        scopePages,
        { deskew, whiten, binarize, dpi },
        (p, label) => setProgress({ p, label }),
      );
      setResults(res.pages);
      setPending(res.bytes);
      setDone(true);
      logAction('scan-cleanup-run', fileName, `${res.pages.length} pages @${dpi}dpi${binarize ? ' bw' : ''}`);
    } catch (e) {
      store.toast(`Scan cleanup failed: ${e instanceof Error ? e.message : 'unknown'}`);
      logAction('scan-cleanup-failed', fileName, e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const applyToDoc = () => {
    if (!pending) return;
    const base = fileName.replace(/\.pdf$/i, '') || 'document';
    store.closeModal();
    void store.applyCleanedScan(pending, `${base}-cleaned.pdf`);
  };

  const download = () => {
    if (!pending) return;
    const base = fileName.replace(/\.pdf$/i, '') || 'document';
    triggerAutoDownload(`${base}-cleaned.pdf`, pending as unknown as BlobPart, 'application/pdf');
    store.toast('Cleaned PDF downloading');
    logAction('scan-cleanup-download', fileName, `${results.length} pages`);
  };

  return (
    <Modal
      title="Clean scan — deskew & whiten"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => store.closeModal()} disabled={running}>Cancel</button>
          <button className="btn" onClick={run} disabled={running || !docLoaded} data-testid="scanclean-run">
            {running ? <Loader2 size={14} className="pe-spin" /> : <Sparkles size={14} />} {running ? 'Cleaning…' : 'Run cleanup'}
          </button>
          <button className="btn" onClick={applyToDoc} disabled={!done || running} data-testid="scanclean-apply">
            Apply to document
          </button>
          <button className="btn primary" onClick={download} disabled={!done || running} data-testid="scanclean-download">
            <Download size={14} /> Download cleaned PDF
          </button>
        </>
      }
    >
      <p className="hint">
        Straightens tilted scans (up to ±12°), whitens dingy gray backgrounds, and can binarize to
        crisp black-and-white. Cleaned pages are re-rendered at the chosen DPI — their text layer is
        replaced by the cleaned image (run Advanced OCR afterwards to restore searchability).
        Pages outside the scope are kept verbatim.
      </p>

      <div className="field">
        <span className="field-label">Corrections</span>
        <span className="check-row">
          <input id="sc-deskew" type="checkbox" checked={deskew} onChange={(e) => setDeskew(e.target.checked)} disabled={running} />
          <label htmlFor="sc-deskew">Deskew — straighten tilted pages (±12°)</label>
        </span>
        <span className="check-row">
          <input id="sc-whiten" type="checkbox" checked={whiten} onChange={(e) => setWhiten(e.target.checked)} disabled={running} />
          <label htmlFor="sc-whiten">Whiten — stretch levels so gray backgrounds go white</label>
        </span>
        <span className="check-row">
          <input id="sc-bw" type="checkbox" checked={binarize} onChange={(e) => setBinarize(e.target.checked)} disabled={running} data-testid="scanclean-binarize" />
          <label htmlFor="sc-bw">Black &amp; white — crisp 1:1 binarization (smaller file, no anti-aliasing)</label>
        </span>
      </div>

      <div className="field-row">
        <div className="field">
          <label className="field-label" htmlFor="sc-dpi">Render DPI</label>
          <select id="sc-dpi" className="pe-select" value={dpi} onChange={(e) => setDpi(parseInt(e.target.value, 10))} disabled={running}>
            <option value={150}>150 — draft</option>
            <option value={200}>200 — standard</option>
            <option value={300}>300 — print</option>
          </select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="sc-scope">Scope</label>
          <select id="sc-scope" className="pe-select" value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'current')} disabled={running} data-testid="scanclean-scope">
            <option value="all">All pages ({pages.length})</option>
            <option value="current">Current page only ({currentPageIndex + 1})</option>
          </select>
        </div>
      </div>

      {running && progress && (
        <div className="ocr-progress" data-testid="scanclean-progress" role="status" aria-live="polite">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <Loader2 size={14} className="pe-spinner" />
            <span>{progress.label}</span>
            <span style={{ marginLeft: 'auto', fontWeight: 600 }}>{Math.round(progress.p * 100)}%</span>
          </div>
          <div className="task-progress" style={{ marginTop: 6 }} aria-hidden="true">
            <div style={{ width: `${Math.round(progress.p * 100)}%` }} />
          </div>
        </div>
      )}

      {done && (
        <div className="field" data-testid="scanclean-results">
          <span className="field-label">Result</span>
          <p className="hint">
            {results.length} page{results.length === 1 ? '' : 's'} cleaned at {dpi} DPI
            {results.some((r) => r.angle !== 0)
              ? ` — deskewed: ${results.filter((r) => r.angle !== 0).map((r) => `p${r.seq + 1} ${r.angle > 0 ? '+' : ''}${r.angle.toFixed(1)}°`).join(', ')}`
              : ' — no tilt detected'}
            . Apply reloads the cleaned pages into the editor; Download saves them as a new PDF.
          </p>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------ Verify DSC (Task 91) ------------------------ */

const VERDICT_META: Record<string, { label: string; cls: string }> = {
  'integrity-verified': { label: 'Integrity Verified', cls: 'ok' },
  'altered-after-signing': { label: 'Altered After Signing', cls: 'danger' },
  'signed-revision-intact': { label: 'Signed Revision Intact', cls: 'warn' },
  'metadata-only': { label: 'Metadata Only', cls: 'warn' },
  invalid: { label: 'Invalid Signature', cls: 'danger' },
};

/**
 * Protect → Verify DSC: inspects every /FT /Sig field + PKCS#7 certificate in
 * the opened document — Signer CN, Issuer, signing time, certificate validity,
 * digest algorithm, ByteRange whole-document coverage, and a Web Crypto
 * digest-integrity verdict computed from the file's own bytes.
 */
export function VerifySigModal() {
  const { fileBytes, docLoaded } = useAppStore();
  const [results, setResults] = useState<import('@/engine/sign/verify').SignatureVerification[] | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!fileBytes) return;
    setRunning(true);
    setError(null);
    try {
      const { verifyPdfSignatures } = await import('@/engine/sign/verify');
      const r = await verifyPdfSignatures(fileBytes);
      setResults(r);
      logAction('verify-dsc', 'panel', `${r.length} signature(s)`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verification failed');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (!docLoaded || !fileBytes) return;
    // deferred: the run body flips local state, and the react-hooks v6 rule
    // rightly rejects synchronous setState inside an effect body — the timer
    // moves it into a callback (also cancels on fast close)
    const t = setTimeout(() => void run(), 0);
    return () => clearTimeout(t);
  }, [docLoaded, fileBytes]);

  const fmt = (d: Date | null) => (d ? d.toLocaleString('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) + ' UTC' : '—');

  return (
    <Modal
      title="Verify digital signatures"
      onClose={() => store.closeModal()}
      footer={
        <>
          <button className="btn" onClick={() => void run()} disabled={running || !docLoaded} data-testid="verifysig-rerun">
            {running ? 'Checking…' : 'Re-check'}
          </button>
          <button className="btn primary" onClick={() => store.closeModal()}>Close</button>
        </>
      }
    >
      <p className="hint">
        Every <b>/Sig</b> form field is inspected: the PKCS#7 certificate (signer, issuer,
        validity window, digest algorithm), the <b>/ByteRange</b> coverage, and the recomputed
        SHA-256 over the covered byte ranges — verified with Web Crypto against the certificate's
        public key. Nothing is uploaded; the file stays in this tab.
      </p>

      {running && <div className="hint" data-testid="verifysig-running">Analyzing signatures…</div>}
      {error && <p className="hint" role="alert" style={{ color: 'var(--danger, #dc2626)' }}>{error}</p>}

      {results && results.length === 0 && (
        <div className="field" data-testid="verifysig-none">
          <p className="hint">This document carries no digital signatures.</p>
        </div>
      )}

      {results && results.map((r, i) => {
        const meta = VERDICT_META[r.verdict] ?? VERDICT_META.invalid;
        const certValid = r.cert && r.signingTime
          ? r.signingTime >= r.cert.notBefore && r.signingTime <= r.cert.notAfter
          : null;
        return (
          <div className="vsig-card" key={`${r.fieldName}-${i}`} data-testid="vsig-card">
            <div className="vsig-head">
              <span className={`vsig-chip vsig-${meta.cls}`} data-testid={`vsig-verdict-${i}`}>
                {meta.label}
              </span>
              <b className="vsig-field">{r.fieldName}</b>
            </div>
            <div className="vsig-note">{r.note}</div>
            <table className="vsig-table">
              <tbody>
                <tr><th>Signer</th><td>{r.signerCN ?? '—'}</td></tr>
                <tr><th>Issuer</th><td>{r.issuerCN ?? '—'}</td></tr>
                <tr><th>Signed at</th><td>{fmt(r.signingTime)}</td></tr>
                <tr>
                  <th>Certificate validity</th>
                  <td>
                    {r.cert ? `${fmt(r.cert.notBefore)} → ${fmt(r.cert.notAfter)}` : '—'}
                    {certValid !== null && (
                      <span className={certValid ? 'vsig-ok-inline' : 'vsig-bad-inline'}>
                        {certValid ? ' · valid at signing time' : ' · NOT valid at signing time'}
                      </span>
                    )}
                  </td>
                </tr>
                <tr><th>Digest algorithm</th><td>{digestName(r.digestOid)}</td></tr>
                <tr>
                  <th>ByteRange coverage</th>
                  <td>
                    {r.byteRange ? `[${r.byteRange.join(' ')}] — ${r.coversWholeDocument ? 'covers the whole document' : 'covers a partial revision'}` : '—'}
                  </td>
                </tr>
                <tr><th>RSA signature check</th><td>{r.rsaVerified === true ? 'verified' : r.rsaVerified === false ? 'FAILED' : 'not attempted (non-RSA or unsupported key)'}</td></tr>
                <tr><th>Recomputed digest</th><td className="vsig-mono">{r.computedDigestHex ?? '—'}{r.signedDigestHex ? ` vs signed ${r.signedDigestHex}` : ''}</td></tr>
                {r.error && <tr><th>Detail</th><td>{r.error}</td></tr>}
              </tbody>
            </table>
          </div>
        );
      })}
    </Modal>
  );
}
