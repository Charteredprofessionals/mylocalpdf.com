#!/bin/sh
# Task 72 push: online2pdf-parity compression + page-spec engine.
# Same pattern as Task 66/67: temp index seeded from the remote tree, overlaid
# with the worktree (gitignore-aware), ALLOWLIST filter (every staged delta
# path not in the expected set is removed from the index — delivery-clipboard
# artifacts can never leak), EXACT delta sanity check, commit-tree on top of
# the remote HEAD, fast-forward push, verify via fresh fetch.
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
export GIT_INDEX_FILE=/tmp/pushline72.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

# 2. ALLOWLIST filter — drop every staged delta path outside the Task 72 set
ALLOWED="public/workers/export.worker.js
src/components/pdfedit/exportActions.ts
src/components/pdfedit/modals/AdvancedModals.tsx
src/components/pdfedit/modals/DocumentModals.tsx
src/engine/pdfExporter.ts
src/engine/pageSpec.ts
scripts/test_pagespec.ts
docs/CHANGELOG.md
download/pdf-editor-source.zip
download/pdf-editor-workspace.zip"
STAGED=$(GIT_INDEX_FILE="$GIT_INDEX_FILE" git diff --cached --name-only "$REMOTE" || true)
echo "$STAGED" | while IFS= read -r p; do
  [ -z "$p" ] && continue
  case "$ALLOWED" in
    *"$p"*) : ;;
    *) GIT_INDEX_FILE="$GIT_INDEX_FILE" git rm --cached --ignore-unmatch -q -- "$p" ;;
  esac
done

# 3. sanity: tree delta vs remote must be EXACTLY the Task 72 file set (10)
NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta72.txt
echo "delta count: $(wc -l < /tmp/delta72.txt) (expect 10)"
SORTED=$(sed 's/\t\+/ /' /tmp/delta72.txt | sort)
EXPECTED_SORTED=$(printf '%s\n' \
 "M download/pdf-editor-source.zip" \
 "M download/pdf-editor-workspace.zip" \
 "M docs/CHANGELOG.md" \
 "M public/workers/export.worker.js" \
 "A scripts/test_pagespec.ts" \
 "M src/components/pdfedit/exportActions.ts" \
 "M src/components/pdfedit/modals/AdvancedModals.tsx" \
 "M src/components/pdfedit/modals/DocumentModals.tsx" \
 "A src/engine/pageSpec.ts" \
 "M src/engine/pdfExporter.ts" | sort)
if [ "$SORTED" != "$EXPECTED_SORTED" ]; then
  echo "DELTA MISMATCH — refusing to commit"
  echo "$EXPECTED_SORTED" > /tmp/expected72.txt
  diff /tmp/expected72.txt /tmp/delta72.s.txt || true
  exit 1
fi
cat /tmp/delta72.txt

# 4. commit on top of remote main, fast-forward push
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -m "feat: online2pdf.com benchmark parity — custom DPI/quality compression with page scope, order-preserving page-spec engine (3-, 5-1, #, #-1, 1,3..., 0=blank), blank-page extraction, export worker regenerated (v3.20.0, Task 72)")
echo "commit: $COMMIT"
git push "$REPO_URL" "$COMMIT:refs/heads/main" 2>&1 | tail -2

# 5. verify
git fetch "$REPO_URL" main -q
VERIFIED=$(git rev-parse FETCH_HEAD)
echo "remote main after push: $VERIFIED"
[ "$VERIFIED" = "$COMMIT" ] && echo "PUSH VERIFIED OK" || { echo "PUSH VERIFY FAILED"; exit 1; }
