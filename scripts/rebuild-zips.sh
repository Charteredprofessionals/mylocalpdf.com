#!/bin/bash
# Rebuild both delivery zips (Task 17-established structure):
#   pdf-editor-source.zip    — slim runnable project (no ocr/core wasm; restore via scripts/restore-ocr-assets.sh)
#   pdf-editor-workspace.zip — full snapshot incl. prebuilt ocr/core wasm
#     v3.22.4 (Task 79, open question #21 resolved): upload/ and public/qa-* are NO
#     LONGER included — delivery zips never carry user documents (the old layout
#     re-embedded files purged from the remote tree by v3.20.1: upload/ via the
#     workspace zip, and public/qa-mca1.pdf + public/qa-pmj.pdf — byte-identical to
#     real user uploads — via the public/*.pdf glob in BOTH zips). Guards enforce it.
# Excludes for both: node_modules .next .git skills platform download, public/qa-*
#     (workspace additionally excludes upload/)
set -eu
cd /home/z/my-project
ROOT_FILES="bun.lock package.json package-lock.json components.json eslint.config.mjs next.config.ts postcss.config.mjs tsconfig.json worklog.md"
DIRS="src docs references scripts platform-tests"
PUB_COMMON="public/fonts public/pdfjs public/ocr/lang public/fixtures public/*.pdf public/logo.svg public/robots.txt public/ads.txt"

rm -f download/pdf-editor-source.zip download/pdf-editor-workspace.zip

zip -qr download/pdf-editor-source.zip $ROOT_FILES $DIRS $PUB_COMMON -x "public/qa-*"
zip -qr download/pdf-editor-workspace.zip $ROOT_FILES $DIRS public/ocr $PUB_COMMON -x "public/qa-*"

unzip -t download/pdf-editor-source.zip >/dev/null && echo "source zip OK: $(du -h download/pdf-editor-source.zip | cut -f1) $(unzip -l download/pdf-editor-source.zip | tail -1 | awk '{print $2}') files"
unzip -t download/pdf-editor-workspace.zip >/dev/null && echo "workspace zip OK: $(du -h download/pdf-editor-workspace.zip | cut -f1) $(unzip -l download/pdf-editor-workspace.zip | tail -1 | awk '{print $2}') files"
# sanity: new code must be inside
unzip -l download/pdf-editor-source.zip | grep -q "engine/ocrLangs.ts" && echo "source zip contains ocrLangs.ts"
unzip -l download/pdf-editor-workspace.zip | grep -q "engine/ocrLangs.ts" && echo "workspace zip contains ocrLangs.ts"
# privacy guards (v3.22.4, open question #21 + Task 79 audit): no user documents in delivery zips
for z in download/pdf-editor-source.zip download/pdf-editor-workspace.zip; do
  if unzip -l "$z" | grep -Eq "(^|[[:space:]])(upload/|public/qa-)"; then
    echo "FAIL: $z contains upload/ or public/qa-* entries" >&2; exit 1
  fi
  echo "privacy guard OK ($z): zero upload/ and zero public/qa-* entries"
done
