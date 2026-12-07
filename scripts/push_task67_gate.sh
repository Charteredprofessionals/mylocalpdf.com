#!/bin/sh
# Task 67 gate-restore push: docs-truth follow-up on top of remote main
# (1f44f76 = v3.19.0). The task65 step-0 baseline gate was unblocked by
# recreating backup/wcag-reland-6442673 at the pre-Task-65 commit and the
# suite ran 22/22 green; this commit records that in CHANGELOG/testing/worklog.
# Same curated pattern: temp index seeded from the remote tree, overlaid with
# the worktree (gitignore-aware), policy-excluded paths removed at index
# level, EXACT delta sanity check, commit-tree on top of the remote HEAD,
# fast-forward push. Token from GH_PUSH_TOKEN env — never stored.
set -e
cd /home/z/my-project

REMOTE=1f44f76de267b18d0c28071fe98c28e54bc08599
REPO_URL=https://github.com/Charteredprofessionals/mylocalpdf.com.git

# 1. temp index = remote tree overlaid with the worktree
export GIT_INDEX_FILE=/tmp/pushline67gate.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

# 2. policy exclusions (index-level only — worktree untouched)
git rm --cached --ignore-unmatch -q -r \
  upload/pasted_image_1796455971655.png \
  scripts/.msg_task64.txt scripts/.msg_task66.txt scripts/.msg_task67.txt scripts/.msg_task67_gate.txt \
  scripts/push_task64_wcag.sh scripts/push_task66_quicktools.sh scripts/push_task67_bugfix.sh scripts/push_task67_gate.sh \
  scripts/.trace_focus.log scripts/.verify_extract_focus.sh scripts/.e2e_input_focus_run.sh \
  scripts/.ocr_* \
  public/task66-fixture.pdf public/large-bench-image-24.pdf \
  .zscripts/dev.pid \
  references/docs_extracted \
  download/screenshots download/ocr-coverage-invoice \
  download/PdfEditor-Security-Audit-Cover.html download/PdfEditor-Security-Audit-Report.pdf

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"

# 3. sanity: tree delta vs remote must be EXACTLY the 3 docs files
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta67gate.txt
echo "delta count: $(wc -l < /tmp/delta67gate.txt) (expect 3)"
SORTED=$(sed 's/\t\+/ /' /tmp/delta67gate.txt | sort)
EXPECTED_SORTED=$(printf '%s\n' \
"M docs/CHANGELOG.md" \
"M docs/testing.md" \
"M worklog.md" | sort)
if [ "$SORTED" != "$EXPECTED_SORTED" ]; then
  echo "DELTA MISMATCH — refusing to commit (see /tmp/delta67gate.txt vs expected list)"
  exit 1
fi

# 4. commit on top of remote HEAD
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -F /home/z/my-project/scripts/.msg_task67_gate.txt)
echo "push commit: $COMMIT"
git update-ref refs/heads/pushline67gate "$COMMIT"

# 5. push (fast-forward: parent == remote HEAD)
printf '#!/bin/sh\necho "$GH_PUSH_TOKEN"\necho "x-oauth-basic"\n' > /tmp/askpass67gate.sh
chmod 700 /tmp/askpass67gate.sh
GH_PUSH_TOKEN="$GH_PUSH_TOKEN" GIT_ASKPASS=/tmp/askpass67gate.sh GIT_TERMINAL_PROMPT=0 \
  git push "$REPO_URL" pushline67gate:main
rm -f /tmp/askpass67gate.sh
echo "PUSH OK — commit $COMMIT is remote main"
