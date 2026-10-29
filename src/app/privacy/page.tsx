import type { Metadata } from 'next';
import { SeoShell } from '@/components/seo/SeoShell';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'PdfEditor privacy policy: your documents are processed entirely on your device and never uploaded. No accounts, no analytics, no tracking — plus full disclosure of local storage and advertising.',
  alternates: { canonical: '/privacy' },
};

export default function PrivacyPage() {
  return (
    <SeoShell>
      <h1>Privacy policy</h1>
      <p className="seo-muted">Last updated: October 29, 2026</p>

      <h2>Short version</h2>
      <p>
        PdfEditor is a client-side application. Your documents are opened,
        edited, converted and saved entirely on your own device, inside your
        browser tab. They are never uploaded to us — there is no server that
        could receive them. We ask for no account, we run no analytics, and we
        place no tracking cookies of our own.
      </p>

      <h2>Documents and local storage</h2>
      <p>
        Everything you do with a document — rendering, annotating, redacting,
        OCR, compression and export — is performed locally using standard
        browser technology (JavaScript and WebAssembly). To make the app
        resilient and convenient, some data is stored <em>only in your
        browser</em> using IndexedDB and similar local storage:
      </p>
      <ul>
        <li>a short list of recently opened file names and timestamps, so you can locate them again (browsers do not let a web app reopen files by path, so you re-pick the file yourself);</li>
        <li>session recovery data for the document currently being edited, in case the tab closes unexpectedly;</li>
        <li>OCR language packs you explicitly downloaded, so they work offline afterwards.</li>
      </ul>
      <p>
        This data stays on your device, is never transmitted, and disappears
        when you clear your browser&rsquo;s site data. The recent-files list can
        be erased at any time with the Clear button on the welcome screen.
      </p>

      <h2>Network requests</h2>
      <p>
        The application makes only the following kinds of network requests:
      </p>
      <ul>
        <li>
          <strong>App delivery.</strong> Your browser downloads the application
          code and bundled assets (fonts, OCR engine, browser-PDF resources)
          from the site&rsquo;s own content delivery network.
        </li>
        <li>
          <strong>Optional OCR languages.</strong> English is bundled. If you
          explicitly select an additional OCR language, its data file is
          downloaded once from <em>cdn.jsdelivr.net</em> (a public open-source
          package CDN), cached in your browser, and used offline from then on.
          No document content is sent with that request.
        </li>
        <li>
          <strong>Advertising, if shown.</strong> If advertising is enabled on
          this site, it is served on the public landing and help pages only —
          never inside the editing workspace, and never with access to your
          documents. Advertising partners are third-party vendors, including
          Google, that may use cookies and similar technologies to serve and
          measure ads. Where required by law (such as in the EEA and the UK),
          a consent banner lets you accept, reject or personalize this before
          ad technologies are used. You can review Google&rsquo;s practices at
          policies.google.com/technologies/ads and opt out of personalized
          advertising in your Google Ad Settings.
        </li>
      </ul>

      <h2>What we do not do</h2>
      <ul>
        <li>We do not receive, store or process your documents on any server.</li>
        <li>We do not require or offer accounts, so we hold no identity data.</li>
        <li>We run no analytics, telemetry or session recording.</li>
        <li>We do not sell or share personal information, because we do not collect it.</li>
      </ul>

      <h2>Security</h2>
      <p>
        The site is served exclusively over HTTPS with a strict
        Content-Security-Policy that controls which external hosts the app may
        talk to. Documents are handled with the same browser security model that
        protects your banking sessions; because processing is local, there is no
        upload step to intercept and no server database to breach.
      </p>

      <h2>Children&rsquo;s privacy</h2>
      <p>
        The service is a general-audience tool and does not knowingly collect
        any personal information from anyone, including children under 13.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        If the service&rsquo;s data practices change, this page will be updated
        and the &ldquo;last updated&rdquo; date above revised. Material changes
        will be highlighted on the landing page for a reasonable period.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about this policy can be sent to{' '}
        <a href="mailto:privacy@example.com">privacy@example.com</a>. Replace
        this placeholder with your own contact address before publishing the
        site.
      </p>
    </SeoShell>
  );
}
