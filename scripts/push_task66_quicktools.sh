#!/bin/sh
# Task 66 Quick Tools push: child of remote main (3278019 = v3.17.0) carrying
# ONLY the Task 66 payload. The payload comes from the WORKING TREE (local
# HEAD is a stale checkpoint — same recycle-rollback pattern as Task 64), so
# the temp index is seeded from the remote tree, overlaid with the worktree
# (gitignore-aware), then policy-excluded paths are removed at index level.
# Token comes from GH_PUSH_TOKEN env — never stored on disk.
set -e
cd /home/z/my-project

REMOTE=3278019bf2831612f969fa0a2393949f0d9057b5
REPO_URL=https://github.com/Charteredprofessionals/mylocalpdf.com.git

# 1. temp index = remote tree overlaid with the worktree
export GIT_INDEX_FILE=/tmp/pushline66.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

# 2. policy exclusions (index-level only — worktree untouched):
#    user uploads, commit-message files, the push harnesses themselves,
#    the runtime e2e fixture, session runtime files (.zscripts/dev.pid is
#    tracked in the stale local checkpoint but NOT on the remote line),
#    extracted reference docs and local-only evidence/clipboard artifacts
#    (download/screenshots etc. are untracked on the slim remote line from
#    Task 60 packaging). references/ ITSELF stays tracked (engine_extracted,
#    archive) — only docs_extracted goes.
git rm --cached --ignore-unmatch -q -r \
  upload/pasted_image_1796455971655.png \
  scripts/.msg_task64.txt scripts/.msg_task66.txt \
  scripts/push_task64_wcag.sh scripts/push_task66_quicktools.sh \
  public/task66-fixture.pdf \
  .zscripts/dev.pid \
  references/docs_extracted \
  download/screenshots \
  download/ocr-coverage-invoice \
  download/PdfEditor-Security-Audit-Cover.html \
  download/PdfEditor-Security-Audit-Report.pdf

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"

# 3. sanity: tree delta vs remote must be EXACTLY the 9 Task 66 files
#    (incl. bun.lock: remote is inconsistent — package.json says next 16.5.0,
#    the pushed lockfile still pins 16.4.3; the worktree lockfile reconciles)
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta66.txt
cat /tmp/delta66.txt
echo "delta count: $(wc -l < /tmp/delta66.txt) (expect 9)"
# normalize status/path separators (tabs -> single space) then compare sorted
SORTED=$(sed 's/\t\+/ /' /tmp/delta66.txt | sort)
EXPECTED="A scripts/e2e_task66_quicktools.sh
M bun.lock
M docs/CHANGELOG.md
M docs/testing.md
M README.md
M download/pdf-editor-source.zip
M download/pdf-editor-workspace.zip
M src/components/pdfedit/WelcomeScreen.tsx
M worklog.md"
EXPECTED_SORTED=$(printf '%s\n' "$EXPECTED" | sort)
if [ "$SORTED" != "$EXPECTED_SORTED" ]; then
  echo "DELTA MISMATCH — refusing to commit"; exit 1
fi

# 4. commit on top of remote HEAD
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -F /home/z/my-project/scripts/.msg_task66.txt)
echo "push commit: $COMMIT"
git update-ref refs/heads/pushline66 "$COMMIT"

# 5. push (fast-forward: parent == remote HEAD)
printf '#!/bin/sh\necho "$GH_PUSH_TOKEN"\necho "x-oauth-basic"\n' > /tmp/askpass66.sh
chmod 700 /tmp/askpass66.sh
GH_PUSH_TOKEN="$GH_PUSH_TOKEN" GIT_ASKPASS=/tmp/askpass66.sh GIT_TERMINAL_PROMPT=0 \
  git push "$REPO_URL" pushline66:main
rm -f /tmp/askpass66.sh
echo "PUSH OK — commit $COMMIT is remote main"
