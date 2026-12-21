import type { Metadata } from 'next';
import Link from 'next/link';
import { SeoShell } from '@/components/seo/SeoShell';

export const metadata: Metadata = {
  title: 'About PdfEditor',
  description:
    'Why PdfEditor exists: a free, privacy-first PDF editor that runs entirely in your browser — no uploads, no accounts, no tracking. Learn how it works and who builds it.',
  alternates: { canonical: '/about' },
};

export default function AboutPage() {
  return (
    <SeoShell>
      <h1>About PdfEditor</h1>

      <p>
        PdfEditor is a free online PDF editor with one defining idea: your
        documents belong to you, so they should never have to leave your
        device. The entire application — rendering, editing, OCR, conversion
        and export — runs inside your browser tab using standard web
        technology. There is no upload step, no processing queue on a distant
        server, and no copy of your file left behind anywhere.
      </p>

      <h2>Why we built it this way</h2>
      <p>
        Most online PDF tools work like a fax machine from the 1990s: you send
        your document away, wait for it to be processed, and hope it comes back
        intact — and deleted. That model has real costs. Uploads are slow for
        large files, services impose size limits and daily quotas, and every
        transfer is a privacy decision you did not actually make. For anyone
        handling contracts, invoices, medical records, academic papers or
        client documents, &ldquo;trust us, we delete it soon&rdquo; is not a
        satisfying answer.
      </p>
      <p>
        PdfEditor takes a different route. When you open this site, your
        browser downloads a complete, self-contained PDF editor. From that
        moment on it works the same way a desktop app does — entirely on your
        machine. You can prove this to yourself: open your browser&rsquo;s
        network inspector, edit a document, and watch that nothing is
        transmitted. Disconnect from the internet entirely and the editor keeps
        working.
      </p>

      <h2>How it works</h2>
      <p>
        Under the hood, PdfEditor combines a WebAssembly build of a
        production-grade PDF engine with modern browser APIs: canvas rendering
        for faithful page display, worker threads so heavy operations never
        freeze the interface, IndexedDB for local session recovery, and a
        strict Content-Security-Policy that locks down which external hosts the
        app may talk to at all. Annotations, form fields and structure edits are
        written back into the document&rsquo;s real structure. Pages rewritten with
        Edit Text are rasterized into high-resolution images so the changes are
        truly burned in, and redaction permanently removes what it covers — on
        scanned pages the affected page is rasterized so no pixels survive under
        the box; everything else keeps its original vectors, fonts and
        searchability.
      </p>
      <p>
        The optional OCR feature follows the same rules. English recognition is
        bundled with the app and works offline. Additional languages are
        downloaded once, from a public open-source CDN, only when you explicitly
        request them — and no document content ever travels with those
        requests.
      </p>

      <h2>What PdfEditor costs</h2>
      <p>
        Nothing. Every tool is free to use, with no account, no watermark and
        no artificial daily limit. The project is funded by a small amount of
        advertising on the public landing and help pages only — the editing
        workspace itself stays free of ads. We deliberately chose unobtrusive
        banner placements over the pop-ups and interstitials that plague most
        free tool sites. See the <Link href="/privacy">privacy policy</Link>{' '}
        for exactly what advertising may and may not do.
      </p>

      <h2>Who it is for</h2>
      <p>
        Anyone who occasionally needs to fix, sign, redact or rearrange a PDF
        and does not want to install software, create an account or hand a
        sensitive file to a stranger&rsquo;s server. It is used by students
        submitting papers, office workers completing forms, freelancers signing
        contracts, lawyers and accountants handling confidential material, and
        anyone who simply prefers tools that respect their files.
      </p>

      <h2>The road ahead</h2>
      <p>
        PdfEditor is actively developed. Planned work focuses on deeper text
        reflow for complex layouts, broader OCR language coverage, richer form
        handling, and continued performance work for very large documents. If
        something you need is missing or broken, telling us helps us prioritize
        — see the contact section below.
      </p>

      <h2>Contact</h2>
      <p>
        Feedback, bug reports and feature requests are welcome at{' '}
        <a href="mailto:support@example.com">support@example.com</a>. Replace
        this placeholder with your own contact address before publishing the
        site.
      </p>

      <p className="seo-cta-row">
        <Link href="/" className="btn primary">
          Try the editor — free
        </Link>
        <Link href="/help">Read the guide</Link>
      </p>
    </SeoShell>
  );
}
