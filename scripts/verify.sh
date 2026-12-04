#!/usr/bin/env bash
# verify.sh — single quality gate for PdfEditor (tech-debt #8: CI-less discipline helper)
# Usage: bash scripts/verify.sh [--quick]   (skip E2E with --quick)
set -uo pipefail
cd "$(dirname "$0")/.."
FAIL=0

echo "== 1/4 tsc (strict: noImplicitAny) =="
npx tsc --noEmit || FAIL=1

echo "== 2/4 eslint =="
npm run lint --silent || FAIL=1

echo "== 3/4 debug-hook contract (E2E depends on these names — ADR-0007) =="
HOOK="src/components/pdfedit/debugHook.ts"
for member in store debugExport debugExportFull debugVerifyExport debugRasterize debugPageText \
              debugAdvancedOcr debugOcrLangs debugOcrBoot debugConvertDocx debugConvertEpub debugPreflight audit \
              debugRedactVerify debugAnnotStats debugPageImages debugReplaceImage debugTextLines debugTextBlocks; do
  # accept both `name:` and shorthand `name,` property forms
  if ! grep -qE "(^|[^a-zA-Z])${member}\s*[,:]" "$HOOK"; then
    echo "  MISSING hook member: ${member}"; FAIL=1
  fi
done
STORE="src/state/store.ts"
for method in setTool select; do
  grep -qE "${method}\(" "$STORE" || { echo "  MISSING store method: ${method}"; FAIL=1; }
done
grep -q "pdfedit.scanNotice.dismissed" src/components/pdfedit/ScannedNotice.tsx \
  || { echo "  MISSING localStorage key pdfedit.scanNotice.dismissed"; FAIL=1; }
# installDebugHook call site is pinned + dev-guarded (tech-debt #19 / audit SEC-A4)
# the guard spans two lines, so join lines before matching
tr '\n' ' ' < src/components/pdfedit/PdfEditorApp.tsx | grep -qE "NODE_ENV.*installDebugHook" \
  || { echo "  UNGUARDED installDebugHook call (expect NODE_ENV guard in PdfEditorApp.tsx)"; FAIL=1; }
leaks=$(grep -rl "installDebugHook" src/ | grep -v "debugHook.ts" | grep -v "PdfEditorApp.tsx" | wc -l)
[ "$leaks" -eq 0 ] || { echo "  installDebugHook imported outside PdfEditorApp.tsx (${leaks} file(s))"; FAIL=1; }
echo "  contract OK"

echo "== 4/4 self-hosted asset contract (invariants #7) =="
for path in public/pdfjs/pdf.worker.min.mjs public/ocr/worker.min.js \
            public/ocr/lang/eng.traineddata.gz public/fonts/Carlito-Regular.ttf \
            public/workers/imageops.worker.js \
            public/workers/export.worker.js; do
  [ -f "$path" ] || { echo "  MISSING asset: $path"; FAIL=1; }
done
# Integrity of ALL vendored runtime assets vs the committed manifest + npm sources (tech-debt #19)
bun scripts/check_vendored_assets.ts || FAIL=1
# Generated imageops worker must match its TS source (ADR-0010, ONE algorithm source)
bun scripts/gen_imageops_worker.ts --check || FAIL=1
# Generated export worker must match its TS source (Task 62, same ADR-0010 discipline)
bun scripts/gen_export_worker.ts --check || FAIL=1
echo "  assets OK"

if [ "${1:-}" != "--quick" ]; then
  echo "== 5/4 E2E: e2e_task13_ocr_engines.sh (17 checks) =="
  bash scripts/e2e_task13_ocr_engines.sh || FAIL=1
  echo "== 5/5 E2E: e2e_ocr_langs.sh (multi-language: bundled eng + download-on-demand + IDB cache) =="
  bash scripts/e2e_ocr_langs.sh || FAIL=1
  echo "== 5/6 E2E: e2e_ink_tools.sh (drawboard ink: pen styles, highlighter, eraser, export parity) =="
  bash scripts/e2e_ink_tools.sh || FAIL=1
  echo "== 5/7 E2E: e2e_session_restore.sh (zustand persist: auto-save + auto-restore) =="
  bash scripts/e2e_session_restore.sh || FAIL=1
  echo "== 5/8 E2E: e2e_autoocr_convert.sh (auto-OCR before DOCX/EPUB conversion) =="
  bash scripts/e2e_autoocr_convert.sh || FAIL=1
  echo "== 5/9 E2E: e2e_annotate_suite.sh (drawboard suite: snapped markup, squiggle, polyline/polygon, dash, stamp, callout) =="
  bash scripts/e2e_annotate_suite.sh || FAIL=1
  echo "== 5/10 engine harness: test_flatten_harness.ts (Task 25/26: AP flatten incl. compressed, image dict repoint) =="
  bun scripts/make_fixtures_task24_26.ts >/dev/null
  bun scripts/test_flatten_harness.ts || FAIL=1
  echo "== 5/11 E2E: e2e_flatten_save.sh (flatten-on-save: source /Annot bake, toggle semantics, export parity) =="
  bash scripts/e2e_flatten_save.sh || FAIL=1
  echo "== 5/12 E2E: e2e_image_replace.sh (Task 26: in-place image XObject replacement, export parity) =="
  bash scripts/e2e_image_replace.sh || FAIL=1
  echo "== 5/13 E2E: e2e_compress_toolbar.sh (Task 28: toolbar dedup — rotate/save; compress image-PDF color/gray/bw) =="
  bash scripts/e2e_compress_toolbar.sh || FAIL=1
  echo "== 5/14 E2E: e2e_cloud_bump.sh (Task 29: revision-cloud bump-density slider — panel, render, round-trip, export parity) =="
  bash scripts/e2e_cloud_bump.sh || FAIL=1
  echo "== 5/15 engine harness: check_ink_outline.ts (Task 30: outline-true ink export — CTM path parse, MediaBox bounds, centerline containment, determinism) =="
  bun scripts/check_ink_outline.ts || FAIL=1
  echo "== 5/16 engine harness: test_decompression_limits.ts (Task 30 / tech-debt #18: zip + flate decompression ceilings) =="
  bun scripts/test_decompression_limits.ts || FAIL=1
  echo "== 5/17 E2E: e2e_stale_defaults.sh (persisted-session merge backfill — stale defaults heal, NaN zoom sanitized, eraser ring finite) =="
  bash scripts/e2e_stale_defaults.sh || FAIL=1
  echo "== 5/18 E2E: e2e_task63_deskew.sh (Task 63 / Bug-Hunt C5: deskewed-scan searchable-layer alignment + pre-fix discrimination) =="
  bash scripts/e2e_task63_deskew.sh || FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then echo "VERIFY: FAIL"; exit 1; fi
echo "VERIFY: PASS"
