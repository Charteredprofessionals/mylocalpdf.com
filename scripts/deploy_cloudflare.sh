#!/bin/bash
# One-shot Cloudflare Pages deploy for PdfEditor (static export).
#
# Usage:
#   CLOUDFLARE_API_TOKEN=... bash scripts/deploy_cloudflare.sh          # deploy
#   CLOUDFLARE_API_TOKEN=... bash scripts/deploy_cloudflare.sh --init   # first run: also creates the project
#
# Auth (either works):
#   - CLOUDFLARE_API_TOKEN env var (recommended: custom token, Account >
#     Cloudflare Pages > Edit, scoped to account 507f770885e324cd62643917724bc069)
#   - or `npx wrangler login` beforehand (interactive OAuth)
#
# Account ID is pre-set below (override with CLOUDFLARE_ACCOUNT_ID).
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

PROJECT_NAME="${PROJECT_NAME:-pdfeditor}"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-507f770885e324cd62643917724bc069}"

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  echo "ERROR: set CLOUDFLARE_API_TOKEN (Account > API Tokens > Create Token >" >&2
  echo "custom token: Account / Cloudflare Pages / Edit). Or run 'npx wrangler login' first." >&2
  exit 1
fi

echo "[1/3] verify CSP headers..."
node scripts/verify_csp_headers.mjs

if [ ! -f out/index.html ]; then
  echo "out/ missing — running build:static..."
  bash scripts/build-cloudflare.sh
fi

if [ "${1:-}" = "--init" ]; then
  echo "[2/3] creating Pages project '$PROJECT_NAME' (first run only)..."
  npx wrangler pages project create "$PROJECT_NAME" --production-branch main || true
  STEP="[3/3]"
else
  STEP="[2/2]"
fi

echo "$STEP deploying out/ -> Pages project '$PROJECT_NAME'..."
npx wrangler pages deploy out --project-name "$PROJECT_NAME" --commit-dirty=true

echo "DONE — https://$PROJECT_NAME.pages.dev (production branch: main)"
