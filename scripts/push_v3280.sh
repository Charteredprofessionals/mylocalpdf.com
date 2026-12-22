#!/bin/sh
# v3.28.0 push (Tasks 92 + 93): collapsible reading chrome (v3.27.0) + reading
# batch — two-page spread, reflow column, EPUB reader (v3.28.0) + the user-file
# QA harness. Same curated pattern as Tasks 72-74/91 pushes: temp index seeded
# from the remote tree, overlaid with the worktree (gitignore-aware), ALLOWLIST
# filter, EXACT delta check (29 entries: 18 M + 11 A), commit-tree on top of
# the remote HEAD, fast-forward push, verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE=/tmp/pushv3280.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

ALLOWED="src/engine/reflow.ts
src/engine/epub.ts
src/engine/fileAccept.ts
src/engine/storage.ts
src/state/actions/documentActions.ts
src/state/appState.ts
src/state/store.ts
src/state/storeCore.ts
src/components/pdfedit/EpubReader.tsx
src/components/pdfedit/ReflowView.tsx
src/components/pdfedit/PdfEditorApp.tsx
src/components/pdfedit/StatusBar.tsx
src/components/pdfedit/Viewport.tsx
src/components/pdfedit/WelcomeScreen.tsx
src/components/pdfedit/modals/FormatsModal.tsx
src/components/pdfedit/toolbar/ViewToolbar.tsx
src/styles/app.css
scripts/e2e_task92_chrome.sh
scripts/e2e_task93_reading.sh
scripts/e2e_task93_user_files.sh
scripts/make_task93_fixtures.js
scripts/push_v3280.sh
public/qa-reading.pdf
public/qa-book.epub
docs/CHANGELOG.md
docs/change-impact.md
docs/invariants-and-gotchas.md
docs/testing.md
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
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta3280.txt
echo "delta count: $(wc -l < /tmp/delta3280.txt) (expect 29: 18 M + 11 A)"
{
  echo "A	public/qa-book.epub"
  echo "A	public/qa-reading.pdf"
  echo "A	scripts/e2e_task92_chrome.sh"
  echo "A	scripts/e2e_task93_reading.sh"
  echo "A	scripts/e2e_task93_user_files.sh"
  echo "A	scripts/make_task93_fixtures.js"
  echo "A	scripts/push_v3280.sh"
  echo "A	src/components/pdfedit/EpubReader.tsx"
  echo "A	src/components/pdfedit/ReflowView.tsx"
  echo "A	src/engine/epub.ts"
  echo "A	src/engine/reflow.ts"
  echo "M	docs/CHANGELOG.md"
  echo "M	docs/change-impact.md"
  echo "M	docs/invariants-and-gotchas.md"
  echo "M	docs/testing.md"
  echo "M	src/components/pdfedit/PdfEditorApp.tsx"
  echo "M	src/components/pdfedit/StatusBar.tsx"
  echo "M	src/components/pdfedit/Viewport.tsx"
  echo "M	src/components/pdfedit/WelcomeScreen.tsx"
  echo "M	src/components/pdfedit/modals/FormatsModal.tsx"
  echo "M	src/components/pdfedit/toolbar/ViewToolbar.tsx"
  echo "M	src/engine/fileAccept.ts"
  echo "M	src/engine/storage.ts"
  echo "M	src/state/actions/documentActions.ts"
  echo "M	src/state/appState.ts"
  echo "M	src/state/store.ts"
  echo "M	src/state/storeCore.ts"
  echo "M	src/styles/app.css"
  echo "M	worklog.md"
} > /tmp/expected3280.txt
sort /tmp/expected3280.txt > /tmp/expected3280.sorted
sort /tmp/delta3280.txt > /tmp/delta3280.sorted
if ! diff -u /tmp/expected3280.sorted /tmp/delta3280.sorted; then
  echo "DELTA MISMATCH — refusing to push"
  exit 1
fi

COMMIT=$(GIT_AUTHOR_NAME="PdfEditor Tasks 92-93" GIT_AUTHOR_EMAIL="task@pdfeditor.local" \
  GIT_COMMITTER_NAME="PdfEditor Tasks 92-93" GIT_COMMITTER_EMAIL="task@pdfeditor.local" \
  git commit-tree "$NEWTREE" -p "$REMOTE" -m "feat: collapsible reading chrome (Task 92, v3.27.0) + two-page spread, reflow column, EPUB reader (Task 93, v3.28.0)

- Task 92 / v3.27.0 — interactive status bar (canonical page nav + zoom + fit), floating page-ops pill (zero-height sticky wrapper, Task-28 rotate lock intact), collapsible tool row (persisted prefs.toolbarsCollapsed), immersive view (H / header expand, Esc restores, 14px top hotspot; transient by design)
- Task 93 / v3.28.0 — TWO-PAGE BOOK VIEW: cover-alone pairing then (2,3),(4,5)... in both scroll modes via one shared rule (Viewport spreadStartFor); spread-aware fit width. REFLOW: streamed embedded-text reading column (paragraph grouping, A-/A+, Narrow/Medium/Wide, clickable page markers, scanned-honesty chips + OCR guidance for textless docs, 500-page stated cap). EPUB READING: fully local JSZip parser (container -> OPF -> spine, EPUB3 nav + EPUB2 NCX, title/author), strict-allowlist sanitizer DOM walk (no script/style/iframe emission path, blob: image resolution, data-epub-goto chapter links, safe external links), dedicated reader chrome + keyboard (left/right chapters, Esc), Contents drawer, persisted epubFontSize, per-book position restore; .epub routed before the conversion table (OPEN_ACCEPT += .epub)
- STATE/DISCIPLINE: reflow*/epub* transient state resets on every document-swap path; twoPage + epubFontSize persist via the schema-validated EditorPrefs; editor keydown early-returns while a book is open
- Harness: e2e_task92_chrome.sh (16 checks), e2e_task93_reading.sh (38; auto-rebuilds its deterministic fixtures when absent), e2e_task93_user_files.sh (27 vs the user's real 40-page OKEN scan + 29-chapter book); fixture generator make_task93_fixtures.js
- Verified: tsc 0 (strict), eslint 0/0, verify.sh --quick PASS, regression suites green; no new dependencies (JSZip already shipped); no ADR-0001 impact")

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
