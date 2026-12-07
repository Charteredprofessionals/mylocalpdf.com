#!/bin/sh
# Task 71 push (v3.19.3): residual welcome vw-cap fix + Task 70 source sync +
# docs program, on top of remote main (387aff2). Same curated pattern as
# push_task67_gate.sh: temp index seeded from the remote tree, overlaid with
# the worktree (gitignore-aware), policy-excluded paths removed at index
# level, EXACT delta sanity check (80 lines), commit-tree on top of the
# remote HEAD, fast-forward push. Token from GH_PUSH_TOKEN env — never stored.
set -e
cd /home/z/my-project

REMOTE=387aff2e4ff5d366a2d6c22d4507e7478321a8f1
REPO_URL=https://github.com/Charteredprofessionals/mylocalpdf.com.git

# 1. temp index = remote tree overlaid with the worktree
export GIT_INDEX_FILE=/tmp/pushline71.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

# 2. policy exclusions (index-level only — worktree untouched)
git rm --cached --ignore-unmatch -q -r \
  "upload/Pasted Content_1796628958549.txt" \
  "upload/Ministry Of Corporate Affairs - MCA Services (1).pdf" \
  "upload/PMJ GEMS_MCA-Master Data-UPDATED 24 Aug, 2026.pdf" \
  upload/pasted_image_*.png \
  public/qa-mca1.pdf public/qa-pmj.pdf public/qa-shot.png \
  public/task66-fixture.pdf public/large-bench-image-24.pdf \
  download/qa-artifacts download/PdfEditor-Security-Audit-Cover.html \
  download/PdfEditor-Security-Audit-Report.pdf download/screenshots \
  download/ocr-coverage-invoice \
  scripts/.msg_* scripts/.ocr_* scripts/.trace_focus.log \
  scripts/.verify_extract_focus.sh scripts/.e2e_input_focus_run.sh \
  scripts/push_task*.sh \
  .zscripts/dev.pid references/docs_extracted

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"

# 3. sanity: tree delta vs remote must be EXACTLY the 80 expected lines
git diff --name-status "$REMOTE" "$NEWTREE" | sort > /tmp/delta71_push.txt
echo "delta count: $(wc -l < /tmp/delta71_push.txt) (expect 64)"
if ! diff -q /tmp/delta71.txt /tmp/delta71_push.txt >/dev/null; then
  echo "DELTA MISMATCH — refusing to commit (diff /tmp/delta71.txt /tmp/delta71_push.txt)"
  exit 1
fi

# 4. commit on top of remote HEAD
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -F /home/z/my-project/scripts/.msg_task71.txt)
echo "push commit: $COMMIT"
git update-ref refs/heads/pushline71 "$COMMIT"

# 5. push (fast-forward: parent == remote HEAD)
printf '#!/bin/sh\necho "$GH_PUSH_TOKEN"\necho "x-oauth-basic"\n' > /tmp/askpass71.sh
chmod 700 /tmp/askpass71.sh
GH_PUSH_TOKEN="$GH_PUSH_TOKEN" GIT_ASKPASS=/tmp/askpass71.sh GIT_TERMINAL_PROMPT=0 \
  git push "$REPO_URL" pushline71:main
rm -f /tmp/askpass71.sh
echo "PUSH OK — commit $COMMIT is remote main"
