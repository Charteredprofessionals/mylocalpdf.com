// Generates out/_headers for the Cloudflare Pages static build.
//
// Why: the production nonce CSP lives in src/proxy.ts (per-request middleware)
// which static hosting cannot run. The exported HTML is frozen at build time,
// so the equivalent policy uses 'sha256-...' hashes of every inline <script>
// instead of a nonce. Same directive set as proxy.ts, minus 'strict-dynamic'
// (no nonce chain needed: all chunk scripts are same-origin files covered by
// 'self').
//
// The CSP is scoped to the document routes only (every top-level *.html the
// export produces — currently /, /help, /privacy — matched as pretty URL,
// .html and trailing-slash request paths) — NOT to /* — so asset responses
// (e.g. /ocr/worker.min.js, pdf.js workers) keep carrying no CSP, exactly
// like the proxy matcher excludes them today.
// Generic hardening headers + immutable caching for hashed chunks apply to
// their own path blocks. 404.html is covered for its literal path only —
// the on-missing-route request path is arbitrary and cannot be pinned in
// _headers; that response is a bare Next error document with no app code.
//
// Run after `next build` with BUILD_TARGET=static. Idempotent.

import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "out");

if (!existsSync(path.join(outDir, "index.html"))) {
  console.error(
    `[gen_cloudflare_headers] ${outDir}/index.html not found — run the static build first (npm run build:static).`
  );
  process.exit(1);
}

// Hash every inline <script> (no src= attribute) of one HTML document.
function analyzeHtml(file) {
  const html = readFileSync(file, "utf8");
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
          `[gen_cloudflare_headers] ERROR: external script tag in export (${path.basename(file)}): ${src}\n` +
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
      `[gen_cloudflare_headers] ERROR: no inline scripts found in ${path.basename(file)} — unexpected export shape; refusing to emit an empty script-src.`
    );
    process.exit(1);
  }

  return { hashes, inlineCount, externalCount };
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

function buildCsp(hashes) {
  return [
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
}

// One _headers entry set per exported document. Each doc gets its own CSP
// block for every request path Cloudflare Pages can serve it under:
//   /help.html  →  /help  ·  /help/  ·  /help.html
//   index.html  →  /      ·  /index.html
const docFiles = readdirSync(outDir).filter(
  (f) => f.endsWith(".html") && f !== "_not-found.html"
);

const blocks = [
  `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`,
];

let totals = { inline: 0, external: 0, unique: 0 };
for (const file of docFiles) {
  const { hashes, inlineCount, externalCount } = analyzeHtml(
    path.join(outDir, file)
  );
  totals.inline += inlineCount;
  totals.external += externalCount;
  totals.unique += hashes.size;
  const csp = buildCsp(hashes);

  const route =
    file === "index.html" ? "/" : "/" + file.replace(/\.html$/, "");
  const paths =
    file === "index.html" ? ["/", "/index.html"] : [route, `${route}/`, file === "404.html" ? "/404.html" : `${route}.html`];

  for (const p of [...new Set(paths)]) {
    blocks.push(`\n${p}\n  Content-Security-Policy: ${csp}`);
  }
}

// Cloudflare Pages _headers format: blocks of "path" + indented header lines.
const headers = `# Generated by scripts/gen_cloudflare_headers.mjs — do not edit by hand.
# Rebuilt on every build:static run.

${blocks.join("\n")}

/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
`;

writeFileSync(path.join(outDir, "_headers"), headers);

console.log(
  `[gen_cloudflare_headers] wrote out/_headers — ${docFiles.length} document(s): ` +
    `${totals.unique} unique inline-script hash(es) ` +
    `(${totals.inline} inline tags, ${totals.external} same-origin script tags)` +
    `${ADS_ENABLED ? ", ad-host allowlist ON" : ""}.`
);
