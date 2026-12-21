import type { Metadata } from 'next';
import Link from 'next/link';
import { SeoShell } from '@/components/seo/SeoShell';

export const metadata: Metadata = {
  title: 'How to Edit a PDF Online for Free',
  description:
    'Step-by-step guide to PdfEditor: annotate, add text, redact, fill forms, sign, OCR scanned documents, organize pages and export — free, private, entirely in your browser.',
  alternates: { canonical: '/help' },
};

export default function HelpPage() {
  return (
    <SeoShell>
      <h1>How to edit a PDF online — free, private, right in your browser</h1>

      <p>
        PdfEditor is a free online PDF editor that runs entirely inside your web
        browser. Unlike most PDF tools, there is no upload step: your document is
        opened, edited and saved locally on your own device, so even sensitive
        files — contracts, medical records, invoices — never leave your tab. This
        guide walks you through the workflow and every tool group, then answers
        the questions people ask most often.
      </p>

      <h2>Quick start: edit a PDF in three steps</h2>
      <ol>
        <li>
          <strong>Open a file.</strong> Click <em>Open</em> or drag a PDF (or an
          image, or a Word-style document) anywhere onto the welcome screen.
          Non-PDF files are converted to PDF automatically on your device before
          the editor opens them.
        </li>
        <li>
          <strong>Edit.</strong> Pick a tool from the rail on the left — annotate,
          edit text, draw, redact, add form fields or signatures, or organize
          pages. Every action can be undone and redone with the history arrows,
          so it is safe to experiment.
        </li>
        <li>
          <strong>Save PDF.</strong> Click <em>Save PDF</em> to download a new PDF. Untouched pages
          keep their original text, fonts and vector quality. Pages you rewrite with{' '}
          <em>Edit Text</em> are rasterized into high-resolution images so the changes are truly
          burned in, and redactions permanently remove what they cover — on scanned pages the
          affected page is rasterized so no pixels survive under the box. Settings → Save &amp;
          Export discloses this and lets you tune the DPI and image quality.
        </li>
      </ol>

      <h2>What you can do</h2>

      <h3>Annotate and mark up</h3>
      <p>
        Highlight text with live color and opacity preview, add sticky notes and
        callouts, draw freehand with pen or marker (pressure-tuned ink), place
        shapes, arrows, stamps and images, and attach clickable links. Every
        annotation stays a real annotation object in the exported PDF, so other
        readers can still select, search and reply to it.
      </p>

      <h3>Edit text and objects</h3>
      <p>
        Correct typos and change existing text, insert new text boxes, and move
        or resize what is already on the page. When you save, every page you
        edited with the in-place text editor is flattened into a high-resolution
        image of the edited view, so what you saw while editing is exactly what
        every PDF viewer shows — no font warnings, no reflow surprises. Pages
        you did not text-edit keep their original vector quality.
      </p>

      <h3>Redact, cover and clean up</h3>
      <p>
        Use the redaction tool for true redaction — the underlying characters are
        removed from the file on export, not hidden behind a black box — or
        whiteout for quick visual cover. Crop page margins, flatten everything
        into fixed content, and sanitize documents before sharing them.
      </p>

      <h3>Fill forms and sign</h3>
      <p>
        Fill interactive form fields, add your own form fields (text, checkbox,
        dropdown) to flat documents, and draw, type or insert a signature,
        then place it anywhere on the page.
      </p>

      <h3>Organize pages</h3>
      <p>
        Reorder, rotate, duplicate or delete pages, merge several PDFs into one,
        and split a document by page ranges — all with live thumbnail previews
        from the sidebar.
      </p>

      <h3>OCR scanned documents</h3>
      <p>
        Opened a scan that has no text layer? The built-in OCR engine recognizes
        the page image and adds a searchable, selectable text layer. English
        ships bundled and works offline; additional languages can be downloaded
        once on demand and are then cached in your browser.
      </p>

      <h3>Convert to and from PDF</h3>
      <p>
        Turn images (JPG, PNG and more) into PDFs, extract pages as images,
        convert documents to PDF, and export to formats such as DOCX, EPUB or
        plain text. Conversions run locally, which is why they keep working even
        when your internet connection drops.
      </p>

      <h2>Frequently asked questions</h2>

      <h3>Is PdfEditor really free?</h3>
      <p>
        Yes — every editing tool on this site is free to use, with no account
        required and no watermark added to your documents. The site is supported
        by unobtrusive advertising on this help and landing area only; the
        editing workspace itself stays clean.
      </p>

      <h3>Do my files get uploaded anywhere?</h3>
      <p>
        No. PdfEditor is a browser application: rendering, editing, OCR and
        export all happen on your device using WebAssembly. There is no server
        that could see, store or leak your documents. The only network requests
        are for loading the app itself and — if you explicitly choose them —
        extra OCR language packs. See the <Link href="/privacy">privacy
        policy</Link> for the full picture.
      </p>

      <h3>Which browsers are supported?</h3>
      <p>
        Any current version of Chrome, Edge, Firefox or Safari on desktop or
        tablet. The heavy lifting (PDF rendering and OCR) uses WebAssembly and
        Web Workers, which all modern browsers support.
      </p>

      <h3>How is this different from other online PDF editors?</h3>
      <p>
        Most &ldquo;online&rdquo; PDF editors upload your file to a server,
        process it there, and send it back. That adds waiting, file-size limits
        and a privacy risk. PdfEditor flips the model: the editor is delivered
        to your browser once, then works offline — faster for big files, and
        provably private if you watch the network tab while editing.
      </p>

      <h3>Can I undo a mistake?</h3>
      <p>
        Yes. Every action is captured in a full history stack with undo and
        redo. Closing a document keeps a recoverable session in your browser
        storage, so an accidental refresh will not lose your work.
      </p>

      <h3>Does editing reduce the quality of my PDF?</h3>
      <p>
        Untouched pages keep everything: the original fonts, vectors and image resolution, and
        their text stays selectable and searchable. Two tools intentionally rewrite the pages they
        touch, and both disclose it: <b>Edit Text</b> rasterizes the pages you edit into
        high-resolution images (the changed text becomes part of the page image, so it stops being
        selectable), and <b>Redaction</b> permanently removes what it covers — covered text is
        deleted from the document, and on scanned pages the affected page is rasterized so no
        pixels survive underneath the black box. Flatten and compress also tell you up front when
        they rewrite pages.
      </p>

      <p className="seo-cta-row">
        <Link href="/" className="btn primary">
          Open a PDF now
        </Link>
      </p>
    </SeoShell>
  );
}
