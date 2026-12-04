#!/usr/bin/env bash
# restore-vendored-assets.sh — rebuild public/ vendored runtime assets from
# node_modules + (only where unavoidable) pinned network downloads.
#
# Why this exists: the GitHub repository intentionally excludes the large
# binary assets under public/pdfjs, public/ocr and public/fonts (~59 MB) —
# they are byte-verifiable against docs/asset-integrity.json, so a source
# checkout can rebuild them deterministically instead of carrying them in
# git. Every restored file is verified against the committed sha256 manifest
# (scripts/check_vendored_assets.ts) at the end — a wrong download fails the
# run rather than shipping silently.
#
# Sources:
#   public/pdfjs/*            ← node_modules/pdfjs-dist (lockfile-pinned)
#   public/ocr/core/*         ← node_modules/tesseract.js-core (restore-ocr-assets.sh)
#   public/ocr/worker.min.js* ← node_modules/tesseract.js/dist
#   public/fonts/*            ← system font packages, else pinned google/fonts
#                                raw URLs (Carlito/Tinos — byte-identical upstreams);
#                                Liberation/DejaVu ship patched in Debian packages,
#                                so they restore from system fonts only
#   public/ocr/lang/eng.traineddata.gz ← jsDelivr @tesseract.js-data/eng (pinned,
#                                the SAME URL the app's ocrLangCdnUrl() uses)
#
# Usage:   bash scripts/restore-vendored-assets.sh
# Run after: bun install / npm install. Idempotent; safe to re-run.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
MANIFEST="docs/asset-integrity.json"

log()  { printf '\033[1;34m[restore]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[restore] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

sha_ok() { # sha_ok <file> <expected-sha256>
  local got
  got="$(sha256sum "$1" | awk '{print $1}')"
  [ "$got" = "$2" ]
}

# Read a file's expected sha256 from the integrity manifest (no jq needed).
manifest_sha() { # manifest_sha <public-relative-path>
  node -e "
    const m = require('./$MANIFEST');
    const files = m.files || m;
    const e = files.find((f) => f.path === '$1');
    process.stdout.write(e ? e.sha256 : '');
  "
}

# ---------------------------------------------------------------------------
# 1. pdf.js distribution (worker + cmaps + standard fonts) from node_modules
# ---------------------------------------------------------------------------
log "1/5 pdf.js runtime from node_modules/pdfjs-dist"
[ -d node_modules/pdfjs-dist ] || fail "node_modules/pdfjs-dist missing — run 'bun install' (or 'npm install') first"
mkdir -p public/pdfjs/cmaps public/pdfjs/standard_fonts
cp node_modules/pdfjs-dist/build/pdf.worker.min.mjs public/pdfjs/pdf.worker.min.mjs
cp node_modules/pdfjs-dist/cmaps/*.bcmap public/pdfjs/cmaps/
for lic in node_modules/pdfjs-dist/cmaps/LICENSE* node_modules/pdfjs-dist/standard_fonts/LICENSE*; do
  [ -e "$lic" ] || continue
  if [[ "$lic" == *cmaps* ]]; then cp "$lic" public/pdfjs/cmaps/; else cp "$lic" public/pdfjs/standard_fonts/; fi
done
if ls node_modules/pdfjs-dist/standard_fonts/*.pfb >/dev/null 2>&1; then
  cp node_modules/pdfjs-dist/standard_fonts/*.pfb public/pdfjs/standard_fonts/
  cp node_modules/pdfjs-dist/standard_fonts/*.ttf public/pdfjs/standard_fonts/ 2>/dev/null || true
else
  fail "pdfjs-dist/standard_fonts is missing its Foxit pfb files — unexpected package layout"
fi

# ---------------------------------------------------------------------------
# 2. OCR cores via the dedicated script + tesseract.js worker from node_modules
# ---------------------------------------------------------------------------
log "2/5 OCR runtime (cores + worker) from node_modules/tesseract.js*"
bash scripts/restore-ocr-assets.sh
for f in worker.min.js worker.min.js.map; do
  [ -e "node_modules/tesseract.js/dist/$f" ] || fail "node_modules/tesseract.js/dist/$f missing — unexpected package layout"
  cp "node_modules/tesseract.js/dist/$f" "public/ocr/$f"
done

# ---------------------------------------------------------------------------
# 3. Fonts — system font packages first (fully offline), then pinned downloads
# ---------------------------------------------------------------------------
log "3/5 metric-compatible font set (18 files per manifest — Liberation Serif ships Italic/BoldItalic only)"
mkdir -p public/fonts
declare -A FONT_SRC=(
  [Carlito-Regular]="/usr/share/fonts/truetype/english/Carlito-Regular.ttf /usr/share/fonts/truetype/crosextra/Carlito-Regular.ttf"
  [Carlito-Bold]="/usr/share/fonts/truetype/english/Carlito-Bold.ttf /usr/share/fonts/truetype/crosextra/Carlito-Bold.ttf"
  [Carlito-Italic]="/usr/share/fonts/truetype/english/Carlito-Italic.ttf /usr/share/fonts/truetype/crosextra/Carlito-Italic.ttf"
  [Carlito-BoldItalic]="/usr/share/fonts/truetype/english/Carlito-BoldItalic.ttf /usr/share/fonts/truetype/crosextra/Carlito-BoldItalic.ttf"
  [Tinos-Regular]="/usr/share/fonts/truetype/croscore/Tinos-Regular.ttf /usr/share/fonts/truetype/english/Tinos-Regular.ttf"
  [Tinos-Bold]="/usr/share/fonts/truetype/croscore/Tinos-Bold.ttf /usr/share/fonts/truetype/english/Tinos-Bold.ttf"
  [Tinos-Italic]="/usr/share/fonts/truetype/croscore/Tinos-Italic.ttf /usr/share/fonts/truetype/english/Tinos-Italic.ttf"
  [Tinos-BoldItalic]="/usr/share/fonts/truetype/croscore/Tinos-BoldItalic.ttf /usr/share/fonts/truetype/english/Tinos-BoldItalic.ttf"
  [LiberationSans-Regular]="/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf /usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"
  [LiberationSans-Bold]="/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf /usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf"
  [LiberationSans-Italic]="/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf /usr/share/fonts/truetype/liberation2/LiberationSans-Italic.ttf"
  [LiberationSans-BoldItalic]="/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf /usr/share/fonts/truetype/liberation2/LiberationSans-BoldItalic.ttf"
  [LiberationSerif-Italic]="/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf /usr/share/fonts/truetype/liberation2/LiberationSerif-Italic.ttf"
  [LiberationSerif-BoldItalic]="/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf /usr/share/fonts/truetype/liberation2/LiberationSerif-BoldItalic.ttf"
  [DejaVuSans]="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
  [DejaVuSans-Bold]="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
  [DejaVuSerif]="/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"
  [DejaVuSerif-Bold]="/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
)
# NOTE: the manifest tracks 18 fonts exactly — Liberation Serif contributes
# only the Italic/BoldItalic faces the app embeds (font registry: textEdit.ts
# metric table). All 18 loop names match manifest entries one-to-one; an extra
# name would fail the manifest lookup by design.
for name in Carlito-Regular Carlito-Bold Carlito-Italic Carlito-BoldItalic \
            Tinos-Regular Tinos-Bold Tinos-Italic Tinos-BoldItalic \
            LiberationSans-Regular LiberationSans-Bold LiberationSans-Italic LiberationSans-BoldItalic \
            LiberationSerif-Italic LiberationSerif-BoldItalic \
            DejaVuSans DejaVuSans-Bold DejaVuSerif DejaVuSerif-Bold; do
  dst="public/fonts/$name.ttf"
  [ -f "$dst" ] && { log "  $name.ttf present — skip"; continue; }
  want="$(manifest_sha "fonts/$name.ttf")"
  [ -n "$want" ] || fail "fonts/$name.ttf not in $MANIFEST — manifest and script disagree"
  copied=""
  for cand in ${FONT_SRC[$name]:-}; do
    if [ -f "$cand" ] && sha_ok "$cand" "$want"; then cp "$cand" "$dst"; copied="$cand"; break; fi
  done
  if [ -z "$copied" ]; then
    # Pinned network fallback — ONLY for the fonts whose upstream is byte-stable
    # and manifest-verified. Liberation/DejaVu intentionally have NO URL: the
    # GitHub release tarballs differ from the Debian-patched vendored bytes and
    # would fail the sha256 gate.
    case "$name" in
      Carlito-*) url="https://raw.githubusercontent.com/google/fonts/main/ofl/carlito/$name.ttf" ;;
      Tinos-*)   url="https://raw.githubusercontent.com/google/fonts/main/ofl/tinos/$name.ttf" ;;
      *)         url="" ;;
    esac
    if [ -n "$url" ]; then
      log "  $name.ttf — downloading from pinned upstream"
      curl -fsSL --retry 2 -o "$dst" "$url" || fail "download failed for $name.ttf from $url — install the system font package (fonts-crosextra-carlito / fonts-croscore) and re-run"
    else
      fail "$name.ttf: not in system font packages and no pinned URL — install fonts-liberation / fonts-dejavu-core (Debian/Ubuntu), copy the file from a working checkout, or download the Debian package for your distro, then re-run"
    fi
  fi
  sha_ok "$dst" "$want" || fail "$dst sha256 mismatch after restore — refusing to ship unverified bytes"
done

# ---------------------------------------------------------------------------
# 4. eng traineddata — the one asset with no node_modules source (pinned CDN)
# ---------------------------------------------------------------------------
log "4/5 OCR language pack (eng.traineddata.gz)"
TD="public/ocr/lang/eng.traineddata.gz"
mkdir -p public/ocr/lang
if [ -f "$TD" ]; then
  log "  present — skip"
else
  want="$(node -e "
    const m = require('./$MANIFEST');
    const files = m.files || m;
    const e = files.find((f) => f.path === 'ocr/lang/eng.traineddata.gz');
    process.stdout.write(e ? e.sha256 : '');
  ")"
  [ -n "$want" ] || fail "ocr/lang/eng.traineddata.gz not in $MANIFEST"
  curl -fsSL --retry 2 -o "$TD" "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz" \
    || fail "eng.traineddata.gz download failed — copy the file from a working checkout into public/ocr/lang/"
  sha_ok "$TD" "$want" || fail "eng.traineddata.gz sha256 mismatch — delete the file and re-run"
fi

# ---------------------------------------------------------------------------
# 5. Verify EVERYTHING against the committed integrity manifest
# ---------------------------------------------------------------------------
log "5/5 integrity verification (scripts/check_vendored_assets.ts)"
# bun, not node — Node 20 (CI) cannot execute .ts directly (ERR_UNKNOWN_FILE_EXTENSION);
# bun is the project's canonical TS runner (same invocation as verify.sh step 4).
bun scripts/check_vendored_assets.ts
log "DONE — public/ is complete and byte-verified against docs/asset-integrity.json"
