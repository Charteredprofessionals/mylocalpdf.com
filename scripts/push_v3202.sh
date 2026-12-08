#!/bin/sh
# Task 73b push (v3.20.2): real-document fixture purge + slim-delivery docs.
# Same curated pattern as Tasks 72/73: temp index seeded from the remote tree,
# overlaid with the worktree (gitignore-aware), ALLOWLIST filter, EXACT delta
# check (11 entries: 8 M + 2 A + 1 D), commit-tree on top of the remote HEAD,
# fast-forward push, verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE=/tmp/pushv3202.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

ALLOWED="scripts/e2e_task12_scanned.sh
scripts/make_synthetic_scan_fixture.py
docs/dev-setup.md
docs/config-and-env.md
docs/CHANGELOG.md
worklog.md
README.md
public/synthetic-scan.pdf
download/pdf-editor-source.zip
download/pdf-editor-workspace.zip
public/vitae.pdf"
STAGED=$(GIT_INDEX_FILE="$GIT_INDEX_FILE" git diff --cached --name-only "$REMOTE" || true)
echo "$STAGED" | while IFS= read -r p; do
  [ -z "$p" ] && continue
  case "$ALLOWED" in
    *"$p"*) : ;;
    *) GIT_INDEX_FILE="$GIT_INDEX_FILE" git rm --cached --ignore-unmatch -q -- "$p" ;;
  esac
done
# explicit purge: the real user document leaves the remote tree
git rm --cached --ignore-unmatch -q -- public/vitae.pdf

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta73b.txt
echo "delta count: $(wc -l < /tmp/delta73b.txt) (expect 11: 8 M + 2 A + 1 D)"
{
  echo "M scripts/e2e_task12_scanned.sh"
  echo "A scripts/make_synthetic_scan_fixture.py"
  echo "M docs/dev-setup.md"
  echo "M docs/config-and-env.md"
  echo "M docs/CHANGELOG.md"
  echo "M worklog.md"
  echo "M README.md"
  echo "A public/synthetic-scan.pdf"
  echo "D public/vitae.pdf"
  echo "M download/pdf-editor-source.zip"
  echo "M download/pdf-editor-workspace.zip"
} | sort > /tmp/expected73b.txt
sed 's/\t\+/ /' /tmp/delta73b.txt | sort > /tmp/delta73b.sorted.txt
if ! diff -u /tmp/expected73b.txt /tmp/delta73b.sorted.txt; then
  echo "DELTA MISMATCH — refusing to commit"
  exit 1
fi
echo "DELTA EXACT MATCH"

COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -m "fix: purge real user document from tracked fixtures — synthetic-scan.pdf replaces public/vitae.pdf (byte-identical to the Vitae Healthcare audit upload; HP Scan, zero text layer), e2e_task12_scanned.sh A1 repointed, suite 20/20 clean, docs fixture tables updated, delivery zips rebuilt; slim source zip produced for chat transfer (v3.20.2, Task 73b) — no app-code changes")
echo "commit: $COMMIT"
git push "$REPO_URL" "$COMMIT:refs/heads/main" 2>&1 | tail -2

git fetch "$REPO_URL" main -q
VERIFIED=$(git rev-parse FETCH_HEAD)
echo "remote main after push: $VERIFIED"
[ "$VERIFIED" = "$COMMIT" ] && echo "PUSH VERIFIED OK" || { echo "PUSH VERIFY FAILED"; exit 1; }
