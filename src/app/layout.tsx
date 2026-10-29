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
  title: "PdfEditor — Fast, Private PDF Editing",
  description:
    "Offline-first PDF editor: text, shapes, annotations, whiteout redaction, signatures, form fields, page organization and lossless export — 100% in your browser.",
  applicationName: "PdfEditor",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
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
