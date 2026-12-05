import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

// Static-export builds (Cloudflare Pages, scripts/build-cloudflare.sh) cannot
// call headers(): that opts the route into dynamic rendering, which
// output:"export" rejects. There is no per-request nonce there — the CSP is
// delivered hash-based via the generated out/_headers file. Must stay in
// sync with the isStaticExport flag in next.config.ts.
const IS_STATIC_EXPORT = process.env.BUILD_TARGET === "static";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') ??
      'https://pdfeditor.pages.dev',
  ),
  title: {
    default: 'PdfEditor — Fast, Private PDF Editing',
    template: '%s — PdfEditor',
  },
  description:
    'Offline-first PDF editor: text, shapes, annotations, whiteout redaction, signatures, form fields, page organization and lossless export — 100% in your browser.',
  applicationName: 'PdfEditor',
  openGraph: {
    type: 'website',
    siteName: 'PdfEditor',
    title: 'PdfEditor — Fast, Private PDF Editing',
    description:
      'Edit, annotate, redact, sign and organize PDFs for free — 100% in your browser, your files never leave your device.',
    url: '/',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // WCAG 1.4.4 Resize Text: no maximumScale / userScalable lock — pinch-zoom
  // must stay available (the previous maximumScale: 1 failed AA audits).
  themeColor: "#0f172a",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // R10 CSP nonce: reading headers() opts the route into dynamic rendering —
  // a nonce can only be stamped on dynamically rendered pages. src/proxy.ts
  // generates the per-request policy; Next.js extracts the nonce from the CSP
  // request header and applies it to its bootstrap scripts automatically.
  // Static export: no headers() call, no nonce (hash-based CSP instead).
  const nonce = IS_STATIC_EXPORT
    ? undefined
    : ((await headers())
        .get("content-security-policy")
        ?.match(/nonce-["']([^"']+)["']/)?.[1] ?? "");
  return (
    <html lang="en" nonce={nonce} suppressHydrationWarning>
      <body className="theme-dark">{children}</body>
    </html>
  );
}
