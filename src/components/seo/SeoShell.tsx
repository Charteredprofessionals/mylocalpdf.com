import Link from 'next/link';
import type { ReactNode } from 'react';

// SeoShell — static chrome for the content routes (/help, /about, /privacy).
// Server component on purpose: zero client JS beyond the Next bootstrap.
// Styling reuses the app's design tokens (app.css) so the pages read as
// part of the product in both themes.

export function SeoShell({ children }: { children: ReactNode }) {
  return (
    <div className="seo-page">
      {/* WCAG 2.4.1 Bypass Blocks — skip the small header nav. */}
      <a className="skip-link" href="#seo-main">Skip to content</a>
      <header className="seo-header">
        <Link href="/" className="seo-brand">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
              stroke="var(--accent)"
              strokeWidth="1.6"
            />
            <path d="M14 2v6h6" stroke="var(--accent)" strokeWidth="1.6" />
          </svg>
          PdfEditor
        </Link>
        <Link href="/" className="btn primary seo-open-btn">
          Open the editor
        </Link>
      </header>

      <main id="seo-main" className="seo-main">{children}</main>

      <footer className="seo-footer">
        <Link href="/help">Help</Link>
        <span aria-hidden="true">·</span>
        <Link href="/about">About</Link>
        <span aria-hidden="true">·</span>
        <Link href="/privacy">Privacy</Link>
        <span aria-hidden="true">·</span>
        <Link href="/">Editor</Link>
      </footer>
    </div>
  );
}
