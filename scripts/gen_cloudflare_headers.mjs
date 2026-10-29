// Generates out/_headers for the Cloudflare Pages static build.
//
// Why: the production nonce CSP lives in src/proxy.ts (per-request middleware)
// which static hosting cannot run. The exported HTML is frozen at build time,
// so the equivalent policy uses 'sha256-...' hashes of every inline <script>
// instead of a nonce. Same directive set as proxy.ts, minus 'strict-dynamic'
// (no nonce chain needed: all chunk scripts are same-origin files covered by
// 'self').
//
// The CSP is scoped to the document routes only (/ and /index.html) — NOT to
// /* — so asset responses (e.g. /ocr/worker.min.js, pdf.js workers) keep
// carrying no CSP, exactly like the proxy matcher excludes them today.
// Generic hardening headers + immutable caching for hashed chunks apply to
// their own path blocks.
//
// Run after `next build` with BUILD_TARGET=static. Idempotent.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "out");
const indexHtml = path.join(outDir, "index.html");

if (!existsSync(indexHtml)) {
  console.error(
    `[gen_cloudflare_headers] ${indexHtml} not found — run the static build first (npm run build:static).`
  );
  process.exit(1);
}

const html = readFileSync(indexHtml, "utf8");

// Collect every inline script body (no src= attribute) and hash it.
const scriptTagRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const hashes = new Set();
let inlineCount = 0;
let externalCount = 0;

for (const match of html.matchAll(scriptTagRe)) {
  const attrs = match[1];
  const body = match[2];

  if (/\bsrc\s*=/i.test(attrs)) {
    const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
    if (/^https?:\/\//i.test(src)) {
      // Hard fail: a third-party script tag would silently break under the
      // closed script-src. The app is 100% client-side (ADR-0001) and must
      // stay that way.
      console.error(
        `[gen_cloudflare_headers] ERROR: external script tag in export: ${src}\n` +
          `script-src is closed (ADR-0001); remove it or add an explicit CSP exception in both proxy.ts and this file.`
      );
      process.exit(1);
    }
    externalCount += 1; // same-origin file — covered by script-src 'self'
    continue;
  }

  if (!body.trim()) continue;
  inlineCount += 1;
  const digest = createHash("sha256").update(body).digest("base64");
  hashes.add(`'sha256-${digest}'`);
}

if (hashes.size === 0) {
  console.error(
    "[gen_cloudflare_headers] ERROR: no inline scripts found in index.html — unexpected export shape; refusing to emit an empty script-src."
  );
  process.exit(1);
}

// Directive set mirrors src/proxy.ts (production branch, isDev=false):
//  - 'wasm-unsafe-eval'  → pdf.js WASM decoders + Tesseract WASM core
//  - worker-src blob:    → pdf.js/Tesseract worker fallbacks
//  - img-src data: blob: → annotation images and thumbnails (dataURLs)
//  - style-src 'unsafe-inline' → Next.js inline styles
//  - connect-src cdn.jsdelivr.net → deliberate OCR-language exception
//    (user-initiated, then cached in IndexedDB — src/engine/ocrLangs.ts)
//
// OPT-IN ADS (ADR-0009): when NEXT_PUBLIC_ADSENSE_CLIENT is set at build
// time the Welcome-screen AdSense banner ships (AdsBanner.tsx). Unlike the
// standalone build this policy has no 'strict-dynamic', so the injected
// AdSense loader needs an explicit script-src host; frames/images/beacons
// of the ad iframe need the same additions proxy.ts makes. Without the env
// var the emitted policy is byte-identical to the pre-ads build.
const ADS_ENABLED = !!process.env.NEXT_PUBLIC_ADSENSE_CLIENT;
const adScriptSrc = ["https://pagead2.googlesyndication.com"];
const adFrameSrc = [
  "https://googleads.g.doubleclick.net",
  "https://tpc.googlesyndication.com",
  "https://*.googlesyndication.com",
  "https://fundingchoicesmessages.google.com",
];
const adImgSrc = [
  "https://pagead2.googlesyndication.com",
  "https://tpc.googlesyndication.com",
  "https://googleads.g.doubleclick.net",
  "https://www.google.com",
];
const adConnectSrc = [
  "https://pagead2.googlesyndication.com",
  "https://googleads.g.doubleclick.net",
  "https://www.google.com",
];

const csp = [
  "default-src 'self'",
  `script-src 'self' ${[...hashes].join(" ")} 'wasm-unsafe-eval'${ADS_ENABLED ? " " + adScriptSrc.join(" ") : ""}`,
  "worker-src 'self' blob:",
  `img-src 'self' data: blob:${ADS_ENABLED ? " " + adImgSrc.join(" ") : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  `connect-src 'self' https://cdn.jsdelivr.net${ADS_ENABLED ? " " + adConnectSrc.join(" ") : ""}`,
  ...(ADS_ENABLED ? [`frame-src 'self' ${adFrameSrc.join(" ")}`] : []),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

// Cloudflare Pages _headers format: blocks of "path" + indented header lines.
const headers = `# Generated by scripts/gen_cloudflare_headers.mjs — do not edit by hand.
# Rebuilt on every build:static run.

/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()

/
  Content-Security-Policy: ${csp}

/index.html
  Content-Security-Policy: ${csp}

/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
`;

writeFileSync(path.join(outDir, "_headers"), headers);

console.log(
  `[gen_cloudflare_headers] wrote out/_headers — CSP with ${hashes.size} unique inline-script hash(es) ` +
    `(${inlineCount} inline tags, ${externalCount} same-origin script tags).`
);
