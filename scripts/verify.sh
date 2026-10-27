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
for member in store debugExport debugExportFull debugVerifyExport debugPageText \
              debugAdvancedOcr debugOcrLangs debugOcrBoot debugConvertDocx debugConvertEpub debugPreflight audit \
              debugRedactVerify debugAnnotStats; do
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
echo "  contract OK"

echo "== 4/4 self-hosted asset contract (invariants #7) =="
for path in public/pdfjs/pdf.worker.min.mjs public/ocr/worker.min.js \
            public/ocr/lang/eng.traineddata.gz public/fonts/Carlito-Regular.ttf; do
  [ -f "$path" ] || { echo "  MISSING asset: $path"; FAIL=1; }
done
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
fi

if [ "$FAIL" -ne 0 ]; then echo "VERIFY: FAIL"; exit 1; fi
echo "VERIFY: PASS"
