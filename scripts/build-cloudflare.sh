#!/usr/bin/env bash
# Static export build for Cloudflare Pages (and any static host).
#
#   npm run build:static          → produces ./out ready for:
#                                   npx wrangler pages deploy out
#
# What it does differently from `next build` (standalone):
#   1. Stashes src/proxy.ts — the nonce-CSP middleware is incompatible with
#      output:"export". Next 16 hard-errors on proxy.ts + export.
#   2. Sets BUILD_TARGET=static — next.config.ts switches to output:"export"
#      and drops headers(); src/app/layout.tsx skips headers()/nonce so the
#      route renders statically.
#   3. Runs `next build` → emits ./out
#   4. Generates out/_headers (security headers + hash-based CSP + caching)
#      via scripts/gen_cloudflare_headers.mjs
# The proxy is restored unconditionally afterwards (trap on EXIT).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROXY="src/proxy.ts"
STASH=".cf-proxy-stash.ts"

restore_proxy() {
  if [ -f "$STASH" ]; then
    mv "$STASH" "$PROXY"
    echo "[build-cloudflare] restored $PROXY"
  fi
}
trap restore_proxy EXIT

if [ -f "$PROXY" ]; then
  mv "$PROXY" "$STASH"
  echo "[build-cloudflare] stashed $PROXY (incompatible with output:export)"
else
  echo "[build-cloudflare] WARNING: $PROXY not found — was a previous run interrupted?" >&2
  [ -f "$STASH" ] && mv "$STASH" "$PROXY"
fi

echo "[build-cloudflare] running static export (BUILD_TARGET=static)..."
BUILD_TARGET=static npx next build

echo "[build-cloudflare] generating out/_headers (CSP hashes + security headers)..."
node scripts/gen_cloudflare_headers.mjs

echo "[build-cloudflare] done — deploy ./out with: npx wrangler pages deploy out"
