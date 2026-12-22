'use client';

// ReflowView (Task 93, v3.28.0) — a reflowable reading column over the page
// canvas. The PDF's embedded text is extracted page by page (streamed, so
// long books paint as they parse), grouped into paragraphs (engine/reflow.ts)
// and rendered at the reader's chosen type size and column width. Clicking a
// page marker syncs the editor's current page (thumbnails/status bar follow).
//
// Honest paths: scanned pages carry no embedded text — the marker renders a
// "scanned page" chip and, if the WHOLE document is textless, the view shows
// OCR guidance instead of an empty column. The 500-page ceiling is stated,
// never silent. This is a reading aid — the page canvases remain the
// WYSIWYG source of truth for editing/export.

import { useEffect, useState } from 'react';
import { AlignLeft, BookOpenText, Loader2, ScanLine, X } from 'lucide-react';
import { store, useAppSelector, useAppStore } from '@/state/store';
import type { PdfDocumentProxy } from '@/engine/pdfRenderer';
import { extractReflowPages, REFLOW_PAGE_CAP, type ReflowPage } from '@/engine/reflow';
import { ErrorBoundary } from './ErrorBoundary';

const COLUMN_WIDTHS: Array<{ label: string; px: number }> = [
  { label: 'Narrow', px: 460 },
  { label: 'Medium', px: 680 },
  { label: 'Wide', px: 920 },
];

function ReflowBody({ pdfDoc, fromIndex, pageCount }: {
  pdfDoc: PdfDocumentProxy;
  fromIndex: number;
  pageCount: number;
}) {
  const [pages, setPages] = useState<ReflowPage[]>([]);
  const [done, setDone] = useState(false);
  const columnWidth = useAppSelector((s) => s.reflowColumnWidth);
  const fontSize = useAppSelector((s) => s.reflowFontSize);

  // Streamed extraction: one setState per page (bounded by the 500-page cap)
  // so the column grows as the parse progresses. The resets ride the async
  // chain (react-hooks v6 forbids synchronous setState inside effect bodies).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setPages([]);
      setDone(false);
      await extractReflowPages(pdfDoc, fromIndex, Math.min(fromIndex + REFLOW_PAGE_CAP, pageCount), (page) => {
        if (cancelled) return;
        setPages((prev) => [...prev, page]);
      });
      if (!cancelled) setDone(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, fromIndex, pageCount]);

  const extracted = pages.length;
  const planned = Math.min(fromIndex + REFLOW_PAGE_CAP, pageCount) - fromIndex;
  const anyText = pages.some((p) => p.paragraphs.length > 0);

  if (done && !anyText) {
    // every page textless — scanned document, no embedded layer at all
    return (
      <div className="reflow-empty">
        <ScanLine size={30} strokeWidth={1.5} />
        <h3>No embedded text found</h3>
        <p>
          Every page of this document looks like a scanned image — there is no
          text layer to reflow. Run <b>OCR</b> first (Extract ▸ Text &amp; OCR,
          or the Tools ▸ OCR entry) to recognize the pages, save the result,
          and reopen it here — the recognized text becomes reflowable.
        </p>
      </div>
    );
  }

  return (
    <div className="reflow-column" style={{ maxWidth: COLUMN_WIDTHS[columnWidth].px, fontSize: fontSize }}>
      {pages.map((p) => (
        <div key={p.pageIndex} className="reflow-page-block">
          <button
            type="button"
            className="reflow-page-marker"
            onClick={() => store.setCurrentPage(p.pageIndex)}
            title="Show this page in the editor"
            data-testid={`reflow-marker-${p.pageIndex + 1}`}
          >
            Page {p.pageIndex + 1}
            {p.paragraphs.length === 0 && (
              <span className="reflow-scan-chip">
                <ScanLine size={11} /> scanned — no text
              </span>
            )}
          </button>
          {p.paragraphs.map((para, j) => (
            // index key: paragraphs are immutable once extracted
            <p key={`p${j}`}>{para}</p>
          ))}
        </div>
      ))}
      {!done && (
        <div className="reflow-progress" role="status">
          <Loader2 size={13} className="pe-spinner" />
          Extracting text — page {extracted} of {planned}
          {fromIndex > 0 ? ' (from the current page)' : ''}
        </div>
      )}
      {done && fromIndex + REFLOW_PAGE_CAP < pageCount && (
        <div className="reflow-progress" role="status">
          Stopped at the {REFLOW_PAGE_CAP}-page reflow limit ({pageCount} pages total) —
          jump the editor to a later page and reopen Reflow to continue.
        </div>
      )}
      {done && pages.some((p) => p.paragraphs.length > 0) && pages.some((p) => p.paragraphs.length === 0) && (
        <div className="reflow-progress">
          Some pages carried no embedded text (marked “scanned”) — run OCR on those
          pages if you need them in the column.
        </div>
      )}
    </div>
  );
}

export function ReflowView() {
  const { pdfDoc, pages, reflowFontSize, reflowColumnWidth } = useAppStore();
  const [startedAt, setStartedAt] = useState<number | null>(null);

  // "continue reading here": the first ReflowView mount (or document change)
  // snapshots the CURRENT page as the extraction start. Staying mounted on
  // page-marker clicks does NOT restart the extraction — the page index is
  // read from the snapshot, never subscribed (a currentPageIndex dep would
  // restart the pass on every marker click). Deferred to a microtask
  // (react-hooks v6 — no synchronous setState in effect bodies).
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled && pdfDoc) setStartedAt(store.getSnapshot().currentPageIndex);
    });
    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  if (!pdfDoc) return null;

  return (
    <ErrorBoundary area="Reflow view">
      <div className="reflow-view">
        <div className="reflow-toolbar" role="toolbar" aria-label="Reflow reading controls">
          <span className="reflow-title">
            <BookOpenText size={14} /> Reflow
          </span>
          <span className="reflow-hint">reading copy — edits happen on the page canvas</span>
          <span style={{ flex: 1 }} />
          <div className="reflow-font-cluster">
            <button
              className="reflow-ctl"
              onClick={() => store.setReflowFontSize(reflowFontSize - 2)}
              disabled={reflowFontSize <= 12}
              aria-label="Smaller text"
              data-testid="reflow-font-down"
            >
              A−
            </button>
            <span className="reflow-size" aria-live="polite">{reflowFontSize}px</span>
            <button
              className="reflow-ctl"
              onClick={() => store.setReflowFontSize(reflowFontSize + 2)}
              disabled={reflowFontSize >= 32}
              aria-label="Larger text"
              data-testid="reflow-font-up"
            >
              A+
            </button>
          </div>
          <div className="reflow-width-cluster" data-testid="reflow-width">
            <AlignLeft size={13} />
            {COLUMN_WIDTHS.map((w, i) => (
              <button
                key={w.label}
                className={`reflow-ctl ${reflowColumnWidth === i ? 'active' : ''}`}
                onClick={() => store.setReflowColumnWidth(i as 0 | 1 | 2)}
                aria-label={`${w.label} column`}
                aria-pressed={reflowColumnWidth === i}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button
            className="reflow-ctl"
            onClick={() => store.setReflowOpen(false)}
            aria-label="Close reflow view"
            title="Close reflow view"
            data-testid="reflow-close"
          >
            <X size={14} />
          </button>
        </div>
        <div className="reflow-scroll pe-scroll">
          {startedAt !== null && (
            <ReflowBody pdfDoc={pdfDoc} fromIndex={startedAt} pageCount={pages.length} />
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}
