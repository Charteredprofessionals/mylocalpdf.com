'use client';

// Export tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import {
  Baseline,
  BookOpen,
  CheckSquare,
  FileImage,
  FileOutput,
  FileSpreadsheet,
  FileType2,
  Images,
  Info,
  Presentation,
  ShieldCheck,
} from 'lucide-react';
import { store, useAppStore } from '@/state/store';
// Task 51: exportActions links the pdf-lib engine chain (pdfExporter → redact/
// flatten/sanitize). The Export toolbar is part of the always-mounted shell, so
// the import must stay lazy — each handler fetches the chunk on first use.
const ex = (pick: (m: typeof import('../exportActions')) => unknown) =>
  void import('../exportActions').then((m) => void pick(m));
import { Dropdown } from './shared';

export function ExportToolbar() {
  // No local "Save PDF" button here — the app-bar Save (and Ctrl+S) is the single
  // save action; this tab hosts export SETTINGS and conversion targets only.
  const { flattenForms, flattenAnnotations } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="Export tools">
      <div className="toolbar-group">
        <button className={`tool-btn ${flattenAnnotations ? 'active' : ''}`} onClick={() => store.setFlattenAnnotations(!flattenAnnotations)} title="Bake the original file's annotations into page content on save (Acrobat-style flatten). Default on.">
          <CheckSquare size={15} /> Flatten markups {flattenAnnotations ? '✓' : ''}
        </button>
        <button className={`tool-btn ${flattenForms ? 'active' : ''}`} onClick={() => store.setFlattenForms(!flattenForms)} title="Burn form fields into page content on save">
          <CheckSquare size={15} /> Flatten forms {flattenForms ? '✓' : ''}
        </button>
      </div>
      <div className="toolbar-group">
        <Dropdown
          label="Convert"
          icon={<FileOutput size={14} />}
        >
          {(close) => (
            <>
              <button onClick={() => { ex((m) => m.exportPagesToImages('png')); close(); }}>
                <FileImage size={13} /> Page images — PNG (zip)
              </button>
              <button onClick={() => { ex((m) => m.exportPagesToImages('jpeg')); close(); }}>
                <FileImage size={13} /> Page images — JPG (zip)
              </button>
              <button onClick={() => { ex((m) => m.extractAllTextToTxt()); close(); }}>
                <Baseline size={13} /> Plain text (.txt)
              </button>
              <button onClick={() => { ex((m) => m.extractToMarkdown()); close(); }}>
                <Baseline size={13} /> Markdown (.md)
              </button>
              <button onClick={() => { ex((m) => m.extractToRtf()); close(); }}>
                <Baseline size={13} /> Rich text (.rtf)
              </button>
              <button onClick={() => { ex((m) => m.convertToDocx()); close(); }}>
                <FileType2 size={13} /> Word document (.docx)
              </button>
              <button onClick={() => { ex((m) => m.convertToXlsx()); close(); }} data-testid="convert-xlsx">
                <FileSpreadsheet size={13} /> Excel workbook (.xlsx)
              </button>
              <button onClick={() => { ex((m) => m.convertToPptx()); close(); }} data-testid="convert-pptx">
                <Presentation size={13} /> PowerPoint slides (.pptx)
              </button>
              <button onClick={() => { ex((m) => m.convertToEpub()); close(); }}>
                <BookOpen size={13} /> EPUB e-book (.epub)
              </button>
              <button onClick={() => { ex((m) => m.checkPdfACompliance()); close(); }}>
                <ShieldCheck size={13} /> PDF/A preflight…
              </button>
              {/* No-repeat mandate (audit duplicate #6): the Formats modal has
                  ONE entry point on this surface — the standalone button in
                  the next toolbar group (plus the Welcome card). */}
            </>
          )}
        </Dropdown>
        <button className="tool-btn" onClick={() => store.openModal('extractimages')} title="Pull embedded photos/logos out of the file">
          <Images size={15} /> Extract images
        </button>
        <button className="tool-btn" onClick={() => store.openModal('compress')}>
          <FileOutput size={15} /> Compress
        </button>
      </div>
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('imagetopdf')}>
          <Images size={15} /> Image → PDF
        </button>
        <button className="tool-btn" onClick={() => store.openModal('formats')} title="What this browser can convert — honest capability list">
          <Info size={15} /> Formats
        </button>
      </div>
      <span className="hint" style={{ marginLeft: 6 }}>
        Untouched pages export at full quality — Edit-Text pages are rasterized on save, and
        redactions on scanned pages scrub the pixels under the box (Settings → Save &amp; Export).
      </span>
    </div>
  );
}
