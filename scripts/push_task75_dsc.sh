#!/usr/bin/env bash
# Task 75 push (v3.22.0) — curated pattern: seed a temp index from the REMOTE
# tree, overlay ONLY the 12 allowlisted files as fresh blobs, exact-delta
# check, commit-tree -p remote, fast-forward push, verify via fresh fetch.
# The PAT travels ONLY via the GH_PUSH_TOKEN env var — never stored, never echoed.
: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
set -euo pipefail
cd /home/z/my-project

REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"
IDX=/tmp/push_task75.idx

git fetch "$REPO_URL" main -q --no-tags
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE="$IDX"
rm -f "$IDX"
git read-tree "${REMOTE}^{tree}"

ALLOWED=(
  src/engine/sign/incremental.ts
  src/engine/sign/pdfsign.ts
  src/components/pdfedit/modals/DscModal.tsx
  src/styles/app.css
  scripts/test_sign_pdf.mjs
  scripts/test_sign_pkcs12.mjs
  scripts/make_sign_test_certs.sh
  scripts/make_qa_dsc_fixture.mjs
  scripts/e2e_task75_dsc.sh
  docs/CHANGELOG.md
  README.md
  worklog.md
)

# overlay blobs
for f in "${ALLOWED[@]}"; do
  [ -f "$f" ] || { echo "missing allowlisted file: $f"; exit 1; }
  blob=$(git hash-object -w "$f")
  git update-index --add --cacheinfo "100644,$blob,$f"
done

# EXACT delta check: 12 entries (4 A + 8 M by remote state)
delta=$(git diff --cached --name-status "${REMOTE}^{tree}")
echo "$delta"
count=$(echo "$delta" | grep -c .)
adds=$(echo "$delta" | grep -c '^A' || true)
mods=$(echo "$delta" | grep -c '^M' || true)
[ "$count" = "12" ] && [ "$adds" = "4" ] && [ "$mods" = "8" ] || {
  echo "UNEXPECTED DELTA: $count entries ($adds A / $mods M) — refusing to push"
  exit 1
}

NEWTREE=$(git write-tree)
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -m "feat: DSC signing at Adobe-Acrobat parity — sequential multi-signer revisions, form-field signing, drag-to-place (v3.22.0, Task 75)

- incremental.ts: true PDF incremental revisions (Acrobat sequential signing)
- pdfsign.ts: rewrite + incremental modes, existing-field fill, signature listing
- DscModal: drag-to-place on pdf.js page preview, form-field click targets, Adobe reason list, signature panel
- harnesses: make_sign_test_certs.sh, test_sign_pdf.mjs 21-check suite, e2e_task75_dsc.sh 11/11")
git push "$REPO_URL" "$COMMIT:refs/heads/main"
echo "pushed: $COMMIT"

# verify via fresh fetch
git fetch "$REPO_URL" main -q --no-tags
NOW=$(git rev-parse FETCH_HEAD)
[ "$NOW" = "$COMMIT" ] && echo "PUSH VERIFIED OK: remote main = $NOW" || { echo "VERIFY FAILED: $NOW"; exit 1; }
git ls-tree -r --name-only "$NOW" | grep -c "engine/sign" | xargs echo "sign files on remote:"
