#!/bin/sh
# Task 74 push (v3.21.0): DSC signing engine + UI + welcome-stage drag-drop fix.
# Same curated pattern as Tasks 72/73/73b: temp index seeded from the remote
# tree, overlaid with the worktree (gitignore-aware), ALLOWLIST filter, EXACT
# delta check (23 entries: 11 M + 12 A), commit-tree on top of the remote HEAD,
# fast-forward push, verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE=/tmp/pushv3210.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

ALLOWED="src/engine/sign/asn1.ts
src/engine/sign/ciphers.ts
src/engine/sign/cert.ts
src/engine/sign/pkcs12.ts
src/engine/sign/rsa.ts
src/engine/sign/cms.ts
src/engine/sign/pdfsign.ts
src/components/pdfedit/modals/DscModal.tsx
scripts/test_sign_ciphers.mjs
scripts/test_sign_pkcs12.mjs
scripts/test_sign_pdf.mjs
scripts/push_v3210.sh
src/components/pdfedit/PdfEditorApp.tsx
src/components/pdfedit/Modals.tsx
src/components/pdfedit/WelcomeScreen.tsx
src/components/pdfedit/toolbar/ProtectToolbar.tsx
src/state/appState.ts
src/styles/app.css
docs/CHANGELOG.md
worklog.md
README.md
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

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta74.txt
echo "delta count: $(wc -l < /tmp/delta74.txt) (expect 23: 11 M + 12 A)"
{
  echo "A	src/engine/sign/asn1.ts"
  echo "A	src/engine/sign/ciphers.ts"
  echo "A	src/engine/sign/cert.ts"
  echo "A	src/engine/sign/pkcs12.ts"
  echo "A	src/engine/sign/rsa.ts"
  echo "A	src/engine/sign/cms.ts"
  echo "A	src/engine/sign/pdfsign.ts"
  echo "A	src/components/pdfedit/modals/DscModal.tsx"
  echo "A	scripts/test_sign_ciphers.mjs"
  echo "A	scripts/test_sign_pkcs12.mjs"
  echo "A	scripts/test_sign_pdf.mjs"
  echo "A	scripts/push_v3210.sh"
  echo "M	src/components/pdfedit/PdfEditorApp.tsx"
  echo "M	src/components/pdfedit/Modals.tsx"
  echo "M	src/components/pdfedit/WelcomeScreen.tsx"
  echo "M	src/components/pdfedit/toolbar/ProtectToolbar.tsx"
  echo "M	src/state/appState.ts"
  echo "M	src/styles/app.css"
  echo "M	docs/CHANGELOG.md"
  echo "M	worklog.md"
  echo "M	README.md"
  echo "M	download/pdf-editor-source.zip"
  echo "M	download/pdf-editor-workspace.zip"
} > /tmp/expected74.txt
sort /tmp/expected74.txt > /tmp/expected74.sorted
sort /tmp/delta74.txt > /tmp/delta74.sorted
if ! diff -u /tmp/expected74.sorted /tmp/delta74.sorted; then
  echo "DELTA MISMATCH — refusing to push"
  exit 1
fi

COMMIT=$(GIT_AUTHOR_NAME="PdfEditor Task 74" GIT_AUTHOR_EMAIL="task@pdfeditor.local" \
  GIT_COMMITTER_NAME="PdfEditor Task 74" GIT_COMMITTER_EMAIL="task@pdfeditor.local" \
  git commit-tree "$NEWTREE" -p "$REMOTE" -m "feat: DSC digital signing (adbe.pkcs7.detached) + welcome drag-drop fix (v3.21.0, Task 74)

- DSC engine src/engine/sign/*: PKCS#12 (.p12/.pfx) parsing (RFC 7292 KDF, PKCS#12 PBE 3DES/RC2/RC4, PBES2 PBKDF2+AES, MAC verify), pure-JS DES/3DES/RC2/RC4 (FIPS 46-3 / RFC 2268), X.509 reader, CMS SignedData (RFC 5652, SHA-256 + signedAttrs), raw RSA PKCS#1 v1.5 via BigInt CRT, ByteRange embedding via pdf-lib byte surgery with visible Adobe-style stamp
- DSC UI: Protect-tab DSC button, welcome quick-tool card, modal (cert + password + page/position/reason + visible toggle) — everything local, no uploads
- Fix: window-level drag & drop now active in every stage — drops on the welcome rail/header/margins open the PDF instead of navigating the tab away
- Verified: openssl cipher vectors + RFC 2268 official vectors; 7-variant .p12 matrix; pdfsig (NSS) 'Signature is Valid' + openssl cms -verify -binary on a generated PDF and the real MCA ADT-1 form (SRN AC8076143); browser UI E2E")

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
