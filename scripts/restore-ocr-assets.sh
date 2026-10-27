#!/usr/bin/env bash
# restore-ocr-assets.sh — rebuild public/ocr/core from node_modules/tesseract.js-core
#
# Why this exists: the slim distribution zip (pdf-editor-source.zip) excludes
# public/ocr/core (~43 MB of prebuilt wasm binaries) to keep the archive small.
# The wasm cores ship verbatim inside the tesseract.js-core npm package, which
# `bun install` / `npm install` already placed in node_modules — so the full
# offline OCR runtime is restorable with this one command, no network needed.
#
# Usage:  bash scripts/restore-ocr-assets.sh
# Run after: bun install (or npm install). Idempotent; safe to re-run.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/node_modules/tesseract.js-core"
DST="$ROOT/public/ocr/core"

if [ ! -d "$SRC" ]; then
  echo "ERROR: $SRC not found. Run 'bun install' (or 'npm install') first." >&2
  exit 1
fi

mkdir -p "$DST"
# Only copy what the app's OCR loader references: the 5 wasm cores + their
# .wasm.js ESM wrappers (see src/engine/ocr/recognize.ts workerOptions).
copied=0
for f in "$SRC"/*.wasm "$SRC"/tesseract-core*.wasm.js; do
  [ -e "$f" ] || continue
  base="$(basename "$f")"
  if [ ! -f "$DST/$base" ] || ! cmp -s "$f" "$DST/$base"; then
    cp "$f" "$DST/$base"
    copied=$((copied + 1))
  fi
done

echo "restore-ocr-assets: OK ($copied file(s) copied/updated -> public/ocr/core)"
echo "Next required OCR asset: public/ocr/lang/eng.traineddata.gz (shipped in the zip;"
echo "if missing, see docs/ENGINES.md for the one-time traineddata download)."
