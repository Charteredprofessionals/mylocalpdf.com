import type { NextConfig } from "next";

// BUILD_TARGET=static (set by scripts/build-cloudflare.sh) switches to a
// fully static export for Cloudflare Pages. Static hosting has no Node
// runtime, so there is no per-request CSP nonce: the middleware (src/proxy.ts)
// is stashed during that build and the same policy is delivered hash-based
// via a generated out/_headers file. The default "standalone" build (this
// sandbox / any Node host) keeps the nonce proxy — do not change one path
// without reviewing the other.
const isStaticExport = process.env.BUILD_TARGET === "static";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
];

const nextConfig: NextConfig = {
  output: isStaticExport ? "export" : "standalone",
  poweredByHeader: false,
  // Dev-mode origin allowlist for Next internal resources (/_next/*, /__nextjs/*,
  // HMR websocket). The chat preview gateway serves the app from *.space-z.ai
  // hosts while the dev server sees a different Host header, so without this
  // every JS chunk request from the preview browser is 403'd ("Blocked
  // cross-origin request" in dev.log) and the app never boots there.
  // Wildcard semantics follow remotePatterns: '**.space-z.ai' matches any
  // subdomain depth but never the bare domain. Prod builds are unaffected.
  allowedDevOrigins: ["**.space-z.ai"],
  // Dev-only: keep the Next.js DevTools badge out of the bottom-left corner.
  // Default 'bottom-left' parks the badge exactly over the Welcome screen's
  // Settings gear (44x44 button at the rail's bottom edge), swallowing its
  // clicks — an automated QA pass saw "gear click does nothing" because the
  // click landed on the DevTools portal overlay instead. The status bar it
  // now floats over in the editor is read-only text, so nothing interactive
  // is covered. Production builds have no DevTools badge at all.
  devIndicators: {
    position: "bottom-right",
  },
  // lucide-react is imported in 18 files — tree-shake per-icon instead of
  // pulling the full icon barrel (bundle size + compile time).
  // agentUpgrade: set by `next upgrade --agent=security` (2026-12-04, Task 61)
  // — marks agent-driven security upgrades for the Next.js upgrade workflow.
  experimental: {
    optimizePackageImports: ["lucide-react"],
    agentUpgrade: "security",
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
  // NOTE: headers() is not supported with output:"export" — the static
  // Cloudflare build emits the equivalent headers through the generated
  // out/_headers file instead (see scripts/build-cloudflare.sh).
  ...(isStaticExport
    ? {}
    : {
        async headers() {
          return [
            {
              source: "/:path*",
              headers: securityHeaders,
            },
          ];
        },
      }),
};

export default nextConfig;
