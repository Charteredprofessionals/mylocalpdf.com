#!/bin/sh
# v3.28.1 push (Task 94): modal copy cleanup — page-selection dialogs.
# Same curated pattern as the Tasks 92-93 push: temp index seeded from the
# remote tree, overlaid with the worktree (gitignore-aware), ALLOWLIST filter,
# EXACT delta check (6 entries: 4 M + 2 A), commit-tree on top of the remote
# HEAD, fast-forward push, verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE=/tmp/pushv3281.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

ALLOWED="docs/CHANGELOG.md
src/components/pdfedit/modals/AdvancedModals.tsx
src/components/pdfedit/modals/DocumentModals.tsx
scripts/e2e_task94_copy_cleanup.sh
scripts/push_v3281.sh
worklog.md"

# drop everything the allowlist does not name
GIT_INDEX_FILE="$GIT_INDEX_FILE" git diff --cached --name-only "$REMOTE" | while IFS= read -r p; do
  [ -z "$p" ] && continue
  case "$ALLOWED" in
    *"$p"*) : ;;
    *) GIT_INDEX_FILE="$GIT_INDEX_FILE" git rm --cached --ignore-unmatch -q -- "$p" ;;
  esac
done

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta3281.txt
echo "delta count: $(wc -l < /tmp/delta3281.txt) (expect 6: 4 M + 2 A)"
{
  printf 'A\tscripts/e2e_task94_copy_cleanup.sh\n'
  printf 'A\tscripts/push_v3281.sh\n'
  printf 'M\tdocs/CHANGELOG.md\n'
  printf 'M\tsrc/components/pdfedit/modals/AdvancedModals.tsx\n'
  printf 'M\tsrc/components/pdfedit/modals/DocumentModals.tsx\n'
  printf 'M\tworklog.md\n'
} > /tmp/expected3281.txt
sort /tmp/expected3281.txt > /tmp/expected3281.sorted
sort /tmp/delta3281.txt > /tmp/delta3281.sorted
if ! diff -u /tmp/expected3281.sorted /tmp/delta3281.sorted; then
  echo "DELTA MISMATCH — refusing to push"
  exit 1
fi

COMMIT=$(GIT_AUTHOR_NAME="PdfEditor Task 94" GIT_AUTHOR_EMAIL="task@pdfeditor.local" \
  GIT_COMMITTER_NAME="PdfEditor Task 94" GIT_COMMITTER_EMAIL="task@pdfeditor.local" \
  git commit-tree "$NEWTREE" -p "$REMOTE" -m "chore: modal copy cleanup — page-selection dialogs (v3.28.1, Task 94)

- Compress PDF: label 'Pages — leave empty for all N' → 'Pages'; the 6-line 'Page syntax: 1-4 · 3- (to the end) · …' paragraph → one honest line 'Image-PDF mode re-renders pages as pictures — text becomes non-selectable.'
- Split PDF (ranges): hint → live 'N group(s) defined' only; (extract): standalone 'Syntax: …' paragraph removed; ExtractPagesModal (dead code, zero callers) paragraph removed
- Live feedback hints kept (selection counts incl. blank, order-preserving note, result sizes) — dialogs read as fields + feedback, not documentation; parser untouched (invariant #21)
- Harness e2e_task94_copy_cleanup 5/5 (DOM assertions on all three surfaces + screenshot download/screenshots/task94-compress-clean.png); tsc 0 (strict); eslint 0/0; verify.sh --quick PASS (hook contract, 231/231 vendored assets)")

git push "$REPO_URL" "$COMMIT:refs/heads/main"
echo "pushed: $COMMIT"

# verify via fresh fetch
git fetch "$REPO_URL" main -q
VERIFY=$(git rev-parse FETCH_HEAD)
if [ "$VERIFY" = "$COMMIT" ]; then
  echo "PUSH VERIFIED OK"
else
  echo "PUSH VERIFY FAILED (remote: $VERIFY)"
  exit 1
fi
