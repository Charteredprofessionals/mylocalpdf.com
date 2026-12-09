#!/usr/bin/env node
/**
 * serve_static.mjs — zero-dependency production static server for the
 * build:static export (out/). Task 77.
 *
 * WHY: the preview harness runs `next dev` (HMR, no-store, dev chunks) —
 * Lighthouse audits of the preview URL then report dev-only artifacts
 * ("[HMR] connected", main-thread/JS-exec overhead, no-store cache). Serving
 * the production export on :3000 removes every dev-mode artifact.
 *
 * Parity with the real Cloudflare Pages deploy:
 *   - security headers come from out/_headers (same file wrangler serves),
 *     parsed at startup — `/*` globals + per-path CSP (hash sets per doc);
 *   - cache rules: /_next/static/* immutable, HTML no-cache, assets 1 day;
 *   - transfer compression (v3.22.6): brotli > gzip when the client accepts,
 *     lazily computed + cached per (file, mtime, size) — a compressed result
 *     is served only when STRICTLY smaller than the raw bytes (identity
 *     fallback otherwise), so no response ever gets bigger on the wire and
 *     no file on disk is ever modified.
 *
 * Run: node scripts/serve_static.mjs   (env: PORT, STATIC_ROOT)
 * Supervisor: .zscripts/prod.sh — dev mode back with: bash .zscripts/dev.sh
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompress, gzip, constants as zlibConstants } from 'node:zlib';
import { promisify } from 'node:util';

const brAsync = promisify(brotliCompress);
const gzAsync = promisify(gzip);

// ---- transfer compression (v3.22.6 — never increase served size) ----
const COMPRESSIBLE = new Set([
  '.js', '.mjs', '.css', '.json', '.txt', '.xml', '.svg', '.webmanifest',
  '.map', '.html',
]);
const MIN_COMPRESS_BYTES = 1024;
const COMPRESS_CACHE_CAP = 600; // entries; Map order = insertion, first key evicted
const compressCache = new Map(); // `${file}:${mtimeMs}:${size}` -> { br?, gz? }

/** Parse Accept-Encoding honouring q=0 rejections. */
function acceptedEncodings(req) {
  const out = new Set();
  const raw = req.headers['accept-encoding'];
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const [enc, ...params] = part.trim().split(';').map((s) => s.trim());
    if (!enc) continue;
    const q = params.find((p) => p.startsWith('q='));
    if (q && Number(q.slice(2)) === 0) continue;
    out.add(enc.toLowerCase());
  }
  return out;
}

/** Compressed variant of the body for the negotiated encoding, or null when
 *  compression does not apply / is not strictly smaller (identity fallback). */
async function maybeCompress(hit, raw, encs) {
  const ext = path.extname(hit.file).toLowerCase();
  if (raw.length < MIN_COMPRESS_BYTES || !COMPRESSIBLE.has(ext)) return null;
  const enc = encs.has('br') ? 'br'
    : (encs.has('gzip') || encs.has('x-gzip')) ? 'gzip' : null;
  if (!enc) return null;
  const key = `${hit.file}:${hit.mtimeMs}:${raw.length}`;
  let entry = compressCache.get(key);
  if (!entry) {
    entry = {};
    if (compressCache.size >= COMPRESS_CACHE_CAP) {
      compressCache.delete(compressCache.keys().next().value);
    }
    compressCache.set(key, entry);
  }
  if (entry[enc] === undefined) {
    try {
      // quality 5: fast one-time cost per rebuild; level 8 gzip as fallback
      const buf = enc === 'br'
        ? await brAsync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
        : await gzAsync(raw, { level: 8 });
      entry[enc] = buf.length < raw.length ? buf : null; // never larger than raw
    } catch {
      entry[enc] = null;
    }
  }
  return entry[enc] ? { enc, buf: entry[enc] } : null;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.STATIC_ROOT || path.join(__dirname, '..', 'out'));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

// ---- parse out/_headers (Cloudflare Pages format) ----
// Entries: a path line at column 0, header lines indented by whitespace.
// Reloaded whenever the file's mtime changes: the supervisor keeps this
// server running across `npm run build:static` rebuilds, and a stale
// in-memory CSP hash set (old inline scripts) vs the new HTML would have
// Chromium silently refuse the flight script — hydration dies with React
// #608 and every handler (file open…) never attaches. Self-healing beats
// "remember to restart after every rebuild".
async function loadHeaders() {
  const entries = [];
  try {
    const text = await readFile(path.join(ROOT, '_headers'), 'utf8');
    let current = null;
    for (const line of text.split('\n')) {
      if (!line.trim() || line.startsWith('#')) continue;
      if (/^\s/.test(line) && current) {
        const idx = line.indexOf(':');
        if (idx > 0) current.headers.push([line.slice(0, idx).trim(), line.slice(idx + 1).trim()]);
      } else {
        current = { path: line.trim(), headers: [] };
        entries.push(current);
      }
    }
  } catch {
    // no _headers — serve without CSP (dev parity only)
  }
  return entries;
}

let HEADERS = await loadHeaders();
let headersMtime = 0;
try {
  headersMtime = (await stat(path.join(ROOT, '_headers'))).mtimeMs;
} catch { /* absent — 0 */ }

/** Re-read out/_headers when it changed on disk (rebuilds swap the CSP set). */
async function refreshHeaders() {
  try {
    const mtime = (await stat(path.join(ROOT, '_headers'))).mtimeMs;
    if (mtime !== headersMtime) {
      headersMtime = mtime;
      HEADERS = await loadHeaders();
      console.log(`[serve_static] reloaded _headers (${HEADERS.length} entries) — CSP set refreshed`);
    }
  } catch {
    // file vanished (mid-rebuild) — keep serving the last known set
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.p12': 'application/x-pkcs12',
  '.webmanifest': 'application/manifest+json',
};

/** Security headers for a request path: `/*` globals + first matching variant. */
function headersFor(pathname) {
  const out = [];
  const candidates = [pathname, `${pathname}/`, `${pathname}.html`, '/index.html', '/'];
  const seen = new Set();
  for (const entry of HEADERS) {
    if (entry.path !== '/*' && !candidates.includes(entry.path)) continue;
    for (const [k, v] of entry.headers) {
      const key = k.toLowerCase();
      if (seen.has(key)) continue; // first match wins, like Cloudflare Pages
      seen.add(key);
      out.push([k, v]);
    }
  }
  return out;
}

function cacheFor(pathname, isHtml) {
  if (pathname.startsWith('/_next/static/')) return 'public, max-age=31536000, immutable';
  if (isHtml) return 'no-cache';
  return 'public, max-age=86400';
}

/** Resolve a URL path to a file inside ROOT (traversal-safe) or null. */
async function resolveFile(pathname) {
  const clean = path.resolve(ROOT, `.${pathname}`);
  if (clean !== ROOT && !clean.startsWith(ROOT + path.sep)) return null;
  const candidates = [clean, path.join(clean, 'index.html'), `${clean}.html`];
  for (const file of candidates) {
    try {
      const st = await stat(file);
      if (st.isFile()) return { file, mtime: st.mtime, mtimeMs: st.mtimeMs };
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  await refreshHeaders();
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let hit = await resolveFile(pathname);
  let status = 200;
  if (!hit) {
    status = 404;
    hit = await resolveFile('/404.html'); // Next static-export 404 page
  }
  if (!hit) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }
  const ext = path.extname(hit.file).toLowerCase();
  const isHtml = ext === '.html';
  const headers = Object.fromEntries(headersFor(pathname));
  headers['Content-Type'] = MIME[ext] || 'application/octet-stream';
  headers['Cache-Control'] = cacheFor(pathname, isHtml);
  headers['Last-Modified'] = hit.mtime.toUTCString();
  headers['X-Served-By'] = 'serve_static (production build)';
  try {
    let body = method === 'HEAD' ? null : await readFile(hit.file);
    let encNote = '';
    if (body) {
      const picked = await maybeCompress(hit, body, acceptedEncodings(req));
      if (picked) {
        headers['Content-Encoding'] = picked.enc;
        headers['Vary'] = 'Accept-Encoding';
        encNote = `, ${picked.enc} -${Math.round((1 - picked.buf.length / body.length) * 100)}%`;
        body = picked.buf;
      }
    }
    if (body) headers['Content-Length'] = String(body.length);
    res.writeHead(status, headers);
    res.end(body);
    console.log(`[serve_static] ${status} ${pathname} (${Date.now() - started}ms${encNote})`);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Read error');
    console.error(`[serve_static] 500 ${pathname}: ${err?.message || err}`);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[serve_static] serving ${ROOT} on http://${HOST}:${PORT} (${HEADERS.length} _headers entries)`);
});
