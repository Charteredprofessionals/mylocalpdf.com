import { NextResponse, type NextRequest } from 'next/server';

// R10 (audit §9.1): nonce-based Content-Security-Policy, replacing the
// deferred-CSP stance documented in the v3 audit. Preconditions that made
// this possible:
//   - R8 self-hosted the Tesseract OCR assets under /ocr/ — the bundled
//     default language (eng) needs no CDN host at all.
//   - The app is 100% client-side (invariant): no server actions, no API
//     fetches, no websockets in production.
//   - EXCEPTION (deliberate, user-initiated only): OCR languages beyond the
//     bundled English are downloaded once from cdn.jsdelivr.net when the user
//     explicitly picks them in the Advanced OCR modal, then cached in
//     IndexedDB and offline from then on (src/engine/ocrLangs.ts, ADR-0003
//     amendment). This is the ONLY third-party connect-src entry; script-src
//     stays closed — no third-party code can execute.
//   - EXCEPTION 2 (opt-in, build-time): when NEXT_PUBLIC_ADSENSE_CLIENT is set
//     the Welcome-screen AdSense banner ships (src/components/pdfedit/
//     AdsBanner.tsx, ADR-0009). The loader script itself is injected from this
//     trusted bundle and executes via the nonce + 'strict-dynamic' chain —
//     exactly Google's recommended strict-CSP pattern — so script-src stays
//     free of ad hosts. Only frames/images/beacons of the ad iframe need
//     explicit hosts below. Without the env var the policy is byte-identical
//     to the pre-ads build.
// Directives:
//   - script-src nonce + strict-dynamic: Next.js reads the CSP header from
//     the request and stamps its bootstrap scripts with the nonce; injected
//     chunk scripts inherit trust via strict-dynamic.
//   - wasm-unsafe-eval: pdf.js (openjpeg/jbig2 WASM decoders) and the
//     Tesseract WASM core compile WebAssembly.
//   - worker-src 'self' blob:: pdf.js + Tesseract workers are same-origin;
//     blob: is kept as a safety net for pdf.js fallback paths.
//   - img-src data: blob:: annotation images and thumbnails are dataURLs.
//   - style-src 'unsafe-inline': Next.js injects inline styles.
// Dev-only relaxations: 'unsafe-eval' (React Refresh runtime) and ws: HMR
// socket. The production build is validated without them.
const ADS_ENABLED = !!process.env.NEXT_PUBLIC_ADSENSE_CLIENT;

// Ad-iframe hosts (AdSense display unit + Google's certified CMP when later
// enabled from AdSense → Privacy & messaging). Google's own advice: creative
// code inside these iframes is governed by the iframe's own origin, not this
// policy — do not chase nested creative hosts here.
const adFrameSrc = [
  'https://googleads.g.doubleclick.net',
  'https://tpc.googlesyndication.com',
  'https://*.googlesyndication.com',
  'https://fundingchoicesmessages.google.com',
];
const adImgSrc = [
  'https://pagead2.googlesyndication.com',
  'https://tpc.googlesyndication.com',
  'https://googleads.g.doubleclick.net',
  'https://www.google.com',
];
const adConnectSrc = [
  'https://pagead2.googlesyndication.com',
  'https://googleads.g.doubleclick.net',
  'https://www.google.com',
];

export function proxy(request: NextRequest) {
  const isDev = process.env.NODE_ENV !== 'production';
  // Nonce is only meaningful in production: in dev the preview gateway sits
  // between the browser and this server and may cache the HTML document and
  // its headers independently, or rewrite the document (dropping nonce
  // attributes). A per-request nonce CSP survives none of that — one
  // mispaired response silently blocks EVERY script and the app renders as
  // dead SSR HTML: CSS paints, native route links work, and every React
  // onClick is dead. That exact signature was reported by QA on the preview
  // ("mouse click does not work"; only hover/focus CSS + route links lived).
  // So dev ships a nonce-free policy: 'self' covers external chunks,
  // 'unsafe-inline' covers Next's inline bootstrap/flight scripts even when
  // a gateway strips attributes, 'unsafe-eval' keeps React Refresh working,
  // and ws:/wss: keep the HMR socket alive. frame-ancestors is dropped in
  // dev so the Preview Panel can embed the app however it needs to.
  // PRODUCTION IS UNCHANGED: strict nonce + strict-dynamic, unframeable.
  const nonce = isDev ? '' : btoa(crypto.randomUUID());

  const csp = isDev
    ? [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
        `worker-src 'self' blob:`,
        `img-src 'self' data: blob:${ADS_ENABLED ? ' ' + adImgSrc.join(' ') : ''}`,
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        `connect-src 'self' https://cdn.jsdelivr.net${ADS_ENABLED ? ' ' + adConnectSrc.join(' ') : ''} ws: wss:`,
        ...(ADS_ENABLED ? [`frame-src 'self' ${adFrameSrc.join(' ')}`] : []),
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
      ].join('; ')
    : [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'`,
        `worker-src 'self' blob:`,
        `img-src 'self' data: blob:${ADS_ENABLED ? ' ' + adImgSrc.join(' ') : ''}`,
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        `connect-src 'self' https://cdn.jsdelivr.net${ADS_ENABLED ? ' ' + adConnectSrc.join(' ') : ''}`,
        // frame-src is omitted entirely when ads are disabled: the closed
        // default-src 'self' keeps the app unframeable/unembeddable.
        ...(ADS_ENABLED ? [`frame-src 'self' ${adFrameSrc.join(' ')}`] : []),
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; ');

  const requestHeaders = new Headers(request.headers);
  if (!isDev) {
    requestHeaders.set('x-nonce', nonce);
    // Next.js extracts the nonce from this request header to stamp its
    // bootstrap scripts. Dev sets no nonce: the dev policy below never
    // requires one, and a missing nonce directive means nothing is stamped.
    requestHeaders.set('Content-Security-Policy', csp);
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    // App routes only — skip bundled static assets, self-hosted pdf.js/OCR
    // assets, generated workers and misc public files; they never execute as
    // app documents.
    '/((?!_next/static|_next/image|pdfjs/|ocr/|workers/|favicon\\.ico|robots\\.txt|logo\\.svg).*)',
  ],
};
