#!/bin/sh
# Task 64 WCAG push: child of remote main (2fcffdf) carrying ONLY the curated
# Task 64 payload. Token comes from GH_PUSH_TOKEN env — never stored on disk.
set -e
cd /home/z/my-project

REMOTE=2fcffdfd1a7f14aab893d21370a55a8cbc6e7eac
WCAG=644267331d6017299b4b1d222900ae7e78168c6a
REPO_URL=https://github.com/Charteredprofessionals/mylocalpdf.com.git

FILES=".gitignore README.md docs/CHANGELOG.md docs/testing.md \
download/pdf-editor-source.zip download/pdf-editor-workspace.zip \
scripts/audit_contrast.py src/app/layout.tsx \
src/components/pdfedit/PageCanvas.tsx src/components/pdfedit/PdfEditorApp.tsx \
src/components/pdfedit/ThumbnailSidebar.tsx src/components/pdfedit/Viewport.tsx \
src/components/pdfedit/WelcomeScreen.tsx \
src/components/pdfedit/modals/DocumentModals.tsx src/components/seo/SeoShell.tsx \
src/styles/app.css src/styles/design-tokens.css worklog.md"

# 1. temp index seeded from remote tree, patched with the 18 payload blobs
export GIT_INDEX_FILE=/tmp/pushline.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
for f in $FILES; do
  entry=$(git ls-tree "$WCAG" -- "$f")
  [ -n "$entry" ] || { echo "MISSING in $WCAG: $f"; exit 1; }
  mode=$(printf '%s' "$entry" | awk '{print $1}')
  sha=$(printf '%s' "$entry" | awk '{print $3}')
  git update-index --add --cacheinfo "$mode,$sha,$f"
done
NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"

# 2. sanity: tree delta vs remote must be exactly the 18 files
git diff --name-only "${REMOTE}" "${NEWTREE}" > /tmp/delta.txt
echo "delta count: $(wc -l < /tmp/delta.txt) (expect 18)"

# 3. commit on top of remote HEAD
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -F /home/z/my-project/scripts/.msg_task64.txt)
echo "push commit: $COMMIT"
git update-ref refs/heads/pushline "$COMMIT"

# 4. push (fast-forward: parent == remote HEAD)
printf '#!/bin/sh\necho "$GH_PUSH_TOKEN"\necho "x-oauth-basic"\n' > /tmp/askpass.sh
chmod 700 /tmp/askpass.sh
GH_PUSH_TOKEN="$GH_PUSH_TOKEN" GIT_ASKPASS=/tmp/askpass.sh GIT_TERMINAL_PROMPT=0 \
  git push "$REPO_URL" pushline:main
rm -f /tmp/askpass.sh
echo "PUSH OK — commit $COMMIT is remote main"
