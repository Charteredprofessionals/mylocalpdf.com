import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Dev-mode origin allowlist for Next internal resources (/_next/*, /__nextjs/*,
  // HMR websocket). The chat preview gateway serves the app from *.space-z.ai
  // hosts while the dev server sees a different Host header, so without this
  // every JS chunk request from the preview browser is 403'd ("Blocked
  // cross-origin request" in dev.log) and the app never boots there.
  // Wildcard semantics follow remotePatterns: '**.space-z.ai' matches any
  // subdomain depth but never the bare domain. Prod builds are unaffected.
  allowedDevOrigins: ["**.space-z.ai"],
  // lucide-react is imported in 18 files — tree-shake per-icon instead of
  // pulling the full icon barrel (bundle size + compile time).
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  // R10: TypeScript errors now fail the build (audit required restoring this
  // gate once the build was verified clean — see scripts + tsconfig excludes).
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  // Baseline hardening headers. Content-Security-Policy is set per-request
  // with a nonce by src/proxy.ts (R10 — Next 16 middleware file; do NOT
  // rename back to middleware.ts) — it cannot live here because it
  // must vary per request and must be present on the request headers so
  // Next.js stamps its bootstrap scripts.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
