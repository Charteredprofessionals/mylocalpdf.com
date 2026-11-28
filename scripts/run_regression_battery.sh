#!/bin/bash
# Task 56 regression battery — run the baseline e2e suites (Task 50 era) and
# summarize PASS/FAIL per suite. Suites keep their own pass counters; we parse
# the final tally line or exit code. Task 58: added the task56/57/58 suites.
cd /home/z/my-project
SUITES=(
  e2e_task13_ocr_engines.sh
  e2e_task12_scanned.sh
  e2e_task50_crop_scope.sh
  e2e_crop_margins.sh
  e2e_annotate_suite.sh
  e2e_redaction.sh
  e2e_burn_textedit.sh
  e2e_textedit_flush.sh
  e2e_textedit_blocks.sh
  e2e_input_focus.sh
  e2e_flatten_save.sh
  e2e_image_replace.sh
  e2e_ink_tools.sh
  e2e_session_restore.sh
  e2e_stale_defaults.sh
  e2e_compress_toolbar.sh
  e2e_task56_attachments.sh
  e2e_task57_workflow_closeout.sh
  e2e_task58_perf_workerization.sh
)
TOTAL_PASS=0; TOTAL_FAIL=0
# Optional args = run only those suites (chunked mode — sandbox tool calls cap
# at ~10 min, so the full battery is run as several chunk invocations).
if [ $# -gt 0 ]; then SUITES=("$@"); fi
for s in "${SUITES[@]}"; do
  echo "=== $s ==="
  OUT=$(timeout 420 bash "scripts/$s" 2>&1)
  RC=$?
  TALLY=$(echo "$OUT" | rg -o "[0-9]+ passed, [0-9]+ failed|[0-9]+/[0-9]+|PASS: [0-9]+|E2E[A-Z0-9_]*: (PASS|FAIL)" | tail -2 | tr '\n' ' ')
  if [ $RC -eq 0 ]; then
    echo "  RESULT: OK ($TALLY)"
    TOTAL_PASS=$((TOTAL_PASS+1))
  else
    echo "  RESULT: FAIL (rc=$RC) ($TALLY)"
    echo "$OUT" | rg "^FAIL" | head -6
    TOTAL_FAIL=$((TOTAL_FAIL+1))
  fi
done
echo "=================================="
echo "SUITES OK: $TOTAL_PASS / ${#SUITES[@]}  (FAILED: $TOTAL_FAIL)"
