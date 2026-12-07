#!/bin/sh
# Task 73 finalization push: docs hygiene + privacy cleanup (upload/** purge).
# Curated pattern (same as Tasks 66/67/71/72): temp index seeded from the
# remote tree, overlaid with the worktree (gitignore-aware), ALLOWLIST filter
# (every staged delta path outside the Task 73 set is dropped — delivery-
# clipboard artifacts can never leak), explicit `git rm --cached` of the
# remote-tracked upload/** (privacy purge — worktree files are NOT touched),
# EXACT delta check, commit-tree on top of the remote HEAD, fast-forward push,
# verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

# current remote main (fresh fetch, not a stale constant)
git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

# 1. temp index = remote tree overlaid with the worktree
export GIT_INDEX_FILE=/tmp/pushfinal73.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

# 2. ALLOWLIST filter — drop every staged delta path outside the Task 73 set
ALLOWED="docs/CHANGELOG.md
docs/open-questions.md
worklog.md
README.md
download/pdf-editor-source.zip
download/pdf-editor-workspace.zip
scripts/push_task64_wcag.sh
scripts/push_task66_quicktools.sh
scripts/push_task67_bugfix.sh
scripts/push_task67_gate.sh
scripts/push_task71.sh
scripts/push_task72_online2pdf.sh
scripts/push_final_v3201.sh"
STAGED=$(GIT_INDEX_FILE="$GIT_INDEX_FILE" git diff --cached --name-only "$REMOTE" || true)
echo "$STAGED" | while IFS= read -r p; do
  [ -z "$p" ] && continue
  case "$ALLOWED" in
    *"$p"*) : ;;
    *) GIT_INDEX_FILE="$GIT_INDEX_FILE" git rm --cached --ignore-unmatch -q -- "$p" ;;
  esac
done

# 3. privacy purge: remove ALL remote-tracked upload/** from the index
#    (worktree upload/ files stay on disk — delivery clipboard, never tracked)
git rm -r --cached --ignore-unmatch -q -- upload

# 4. sanity: tree delta vs remote must be EXACTLY the Task 73 set
NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta73.txt
echo "delta count: $(wc -l < /tmp/delta73.txt) (expect 34: 6 M + 7 A + 21 D)"
{
  echo "M README.md"
  echo "M docs/CHANGELOG.md"
  echo "M docs/open-questions.md"
  echo "M worklog.md"
  echo "M download/pdf-editor-source.zip"
  echo "M download/pdf-editor-workspace.zip"
  echo "A scripts/push_final_v3201.sh"
  echo "A scripts/push_task64_wcag.sh"
  echo "A scripts/push_task66_quicktools.sh"
  echo "A scripts/push_task67_bugfix.sh"
  echo "A scripts/push_task67_gate.sh"
  echo "A scripts/push_task71.sh"
  echo "A scripts/push_task72_online2pdf.sh"
  git ls-tree -r --name-only "$REMOTE" upload/ | sed 's/^/D /'
} | sort > /tmp/expected73.txt
sed 's/\t\+/ /' /tmp/delta73.txt | sort > /tmp/delta73.sorted.txt
if ! diff -u /tmp/expected73.txt /tmp/delta73.sorted.txt; then
  echo "DELTA MISMATCH — refusing to commit"
  exit 1
fi
echo "DELTA EXACT MATCH"

# 5. commit on top of remote main, fast-forward push
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -m "chore: repo finalization — GitHub push hygiene + privacy cleanup (v3.20.1, Task 73) — purge tracked upload/** user documents (21 files) from the remote tree, commit one-shot curated-push scripts (token via env only), worklog Task 72 retro-entry + Task 73 entry, CHANGELOG [3.20.1], README v3.20.1, open-questions #13 resolved (CI green 12/12) + #21 added, delivery zips rebuilt; no app-code changes (tsc 0 strict, lint clean, verify --quick PASS, build:static + CSP verify PASS, CI green on 3e0a010)")
echo "commit: $COMMIT"
git push "$REPO_URL" "$COMMIT:refs/heads/main" 2>&1 | tail -2

# 6. verify
git fetch "$REPO_URL" main -q
VERIFIED=$(git rev-parse FETCH_HEAD)
echo "remote main after push: $VERIFIED"
[ "$VERIFIED" = "$COMMIT" ] && echo "PUSH VERIFIED OK" || { echo "PUSH VERIFY FAILED"; exit 1; }
