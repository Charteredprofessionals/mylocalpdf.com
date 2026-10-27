import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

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
  const nonce =
    (await headers())
      .get("content-security-policy")
      ?.match(/nonce-["']([^"']+)["']/)?.[1] ?? "";
  return (
    <html lang="en" nonce={nonce} suppressHydrationWarning>
      <body className="theme-dark">{children}</body>
    </html>
  );
}
