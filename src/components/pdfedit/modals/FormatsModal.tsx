'use client';

// FormatsModal — the honest Supported-formats & conversion capability matrix.
// Matches engine/convert.ts routes exactly: what converts, what is
// text-only, and what the browser genuinely cannot decode (never faked).

import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { Modal } from './Modal';
import { store } from '@/state/store';

type Status = 'full' | 'partial' | 'no';

const STATUS_META: Record<Status, { chip: string; label: string }> = {
  full: { chip: 'fmt-full', label: 'Full' },
  partial: { chip: 'fmt-partial', label: 'Text-only' },
  no: { chip: 'fmt-no', label: 'Not supported' },
};

interface Row {
  ext: string;
  label: string;
  status: Status;
  note: string;
}

const TO_PDF: Row[] = [
  { ext: 'PDF', label: 'Portable Document Format', status: 'full', note: 'Opens natively — the file is read directly, no conversion needed' },
  { ext: 'EPUB', label: 'E-book (EPUB 2 / 3)', status: 'full', note: 'Opens in the built-in reader — spine chapters, table of contents, images and reading position; books are read, not converted to PDF' },
  { ext: 'JPG · PNG', label: 'Raster images', status: 'full', note: 'One page per image at native resolution — original bytes embedded unmodified' },
  { ext: 'GIF · BMP · WEBP · AVIF · SVG', label: 'Browser-decodable images', status: 'full', note: 'Decoded by the browser engine, rasterized onto the page (SVG at 2× intrinsic size)' },
  { ext: 'TIF · TIFF · HEIC · HEIF', label: 'Engine-restricted images', status: 'no', note: 'Chromium/Firefox cannot decode these — re-export as JPG/PNG first' },
  { ext: 'TXT · JSON · XML · LOG', label: 'Plain text & code', status: 'full', note: 'Typeset onto A4 with pagination (JSON/XML in monospace)' },
  { ext: 'MD · MARKDOWN', label: 'Markdown', status: 'full', note: 'Headings, lists, quotes and code fences get real styles' },
  { ext: 'CSV', label: 'Comma-separated values', status: 'full', note: 'Monospace grid text — columns stay aligned' },
  { ext: 'HTML · HTM', label: 'Web pages', status: 'partial', note: 'Stripped to readable text — CSS, scripts and layout are dropped' },
  { ext: 'RTF', label: 'Rich Text Format', status: 'partial', note: 'Basic RTF text extraction — emphasis and images not reconstructed' },
  { ext: 'DOCX', label: 'Word (OOXML)', status: 'full', note: 'Full layout render — headings, styled runs, tables, embedded images and page setup' },
  { ext: 'ODT', label: 'OpenDocument Text', status: 'partial', note: 'Paragraph text extraction' },
  { ext: 'PPTX', label: 'PowerPoint (OOXML)', status: 'partial', note: 'Slide-by-slide text extraction' },
  { ext: 'XLSX · ODS', label: 'Spreadsheets', status: 'partial', note: 'Cell values dumped per sheet — formatting and formulas not preserved' },
  { ext: 'DOC · XLS · PPT · PS · XPS · OXPS', label: 'Legacy binary formats', status: 'no', note: 'No browser-side decoder exists — desktop converters required' },
];

const FROM_PDF: Row[] = [
  { ext: 'PDF', label: 'Edited PDF (lossless)', status: 'full', note: 'Full-fidelity export — selectable text, annotations, rotations and page size preserved' },
  { ext: 'PNG · JPG', label: 'Page images (zip)', status: 'full', note: '2× resolution render per page; JPG is white-flattened at quality 0.9' },
  { ext: 'TXT', label: 'Plain text', status: 'full', note: 'Per-page text-layer dump' },
  { ext: 'MD', label: 'Markdown', status: 'full', note: 'Document title + per-page headings with the text layer' },
  { ext: 'RTF', label: 'Rich Text Format', status: 'partial', note: 'Plain text in a minimal RTF wrapper — styling not reconstructed' },
  { ext: 'Searchable OCR PDF', label: 'Advanced OCR text layer', status: 'full', note: 'Protect → Advanced OCR recognizes scanned pages and burns an invisible, positioned text layer — reopen in the editor to edit it' },
  { ext: 'DOCX', label: 'Word export', status: 'full', note: 'Text layer clustered into paragraphs with headings, bold/italic and table-grid reconstruction; scanned pages are OCR-recognized' },
  { ext: 'XLSX', label: 'Excel export', status: 'full', note: 'One worksheet per page — positioned text clustered into table grids, numeric cells typed, header row bold; scanned pages are OCR-recognized' },
  { ext: 'PPTX', label: 'PowerPoint export', status: 'full', note: 'One full-bleed high-resolution slide per page (200 DPI) with the original aspect ratio as the slide size' },
  { ext: 'EPUB 3.0', label: 'E-book export', status: 'full', note: 'Compliant EPUB (mimetype, OPF, NCX, per-page XHTML chapters); scanned books are OCR-recognized' },
];

function Section({ title, icon, rows }: { title: string; icon: React.ReactNode; rows: Row[] }) {
  return (
    <div className="fmt-section">
      <h3 className="fmt-title">{icon} {title}</h3>
      <div className="fmt-table" role="table" aria-label={title}>
        {rows.map((r) => (
          <div key={r.ext} className="fmt-row" role="row">
            <div className="fmt-ext" role="cell">{r.ext}</div>
            <div className="fmt-main" role="cell">
              <div className="fmt-label">
                {r.label}
                <span className={`fmt-chip ${STATUS_META[r.status].chip}`}>{STATUS_META[r.status].label}</span>
              </div>
              <div className="fmt-note">{r.note}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FormatsModal() {
  return (
    <Modal
      title="Supported formats & conversion capabilities"
      onClose={() => store.closeModal()}
      wide
      footer={
        <button className="btn primary" onClick={() => store.closeModal()}>
          Got it
        </button>
      }
    >
      <p className="hint">
        Everything runs <b>locally in your browser</b> — files never leave this tab. Drop any
        supported file onto the workspace (or use <b>Open</b>) and it converts to PDF automatically.
      </p>
      <Section title="Convert to PDF — just open / drop the file" icon={<ArrowDownToLine size={14} />} rows={TO_PDF} />
      <Section title="Convert from PDF — Export toolbar → Convert" icon={<ArrowUpFromLine size={14} />} rows={FROM_PDF} />
      <p className="hint">
        <b>Text-only</b> means the words survive but the original layout, images and styling do
        not — the result is honest, readable text on PDF pages, never a fake reproduction.
      </p>
    </Modal>
  );
}
