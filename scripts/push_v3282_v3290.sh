#!/bin/sh
# Push Tasks 95 + 96 (v3.28.2 + v3.29.0): Acrobat font heal + thumbnail action
# bar / page preview. Same curated pattern as push_v3280/push_v3281: temp index
# seeded from the remote tree, overlaid with the worktree (gitignore-aware),
# ALLOWLIST filter, EXACT delta check (12 entries: 6 M + 6 A), commit-tree on
# top of the remote HEAD, fast-forward push, verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE=/tmp/pushv3282.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

ALLOWED="docs/CHANGELOG.md
public/workers/export.worker.js
scripts/e2e_task95_font_heal.sh
scripts/e2e_task96_page_actions.sh
scripts/push_v3282_v3290.sh
scripts/validate_healed_fonts.py
scripts/verify_font_heal.ts
src/components/pdfedit/ThumbnailSidebar.tsx
src/engine/fontHeal.ts
src/engine/pdfExporter.ts
src/styles/app.css
worklog.md"

# filter the index: allowlisted paths keep worktree content; everything else
# is reset to its REMOTE state — untracked local files dropped, tracked-but-
# drifted files (e.g. bun.lock) restored to the remote blob so they vanish
# from the delta instead of showing up as accidental deletions.
GIT_INDEX_FILE="$GIT_INDEX_FILE" git diff --cached --name-only "$REMOTE" | while IFS= read -r p; do
  [ -z "$p" ] && continue
  case "$ALLOWED" in
    *"$p"*) : ;;
    *)
      MODESHA=$(git ls-tree "$REMOTE" -- "$p" | awk '{print $1" "$3}')
      if [ -n "$MODESHA" ]; then
        GIT_INDEX_FILE="$GIT_INDEX_FILE" git update-index --cacheinfo "${MODESHA%% *},${MODESHA##* },$p"
      else
        GIT_INDEX_FILE="$GIT_INDEX_FILE" git rm --cached --ignore-unmatch -q -- "$p"
      fi
      ;;
  esac
done

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta3282.txt
echo "delta count: $(wc -l < /tmp/delta3282.txt) (expect 12: 6 M + 6 A)"
{
  printf 'M\tdocs/CHANGELOG.md\n'
  printf 'M\tpublic/workers/export.worker.js\n'
  printf 'A\tscripts/e2e_task95_font_heal.sh\n'
  printf 'A\tscripts/e2e_task96_page_actions.sh\n'
  printf 'A\tscripts/push_v3282_v3290.sh\n'
  printf 'A\tscripts/validate_healed_fonts.py\n'
  printf 'A\tscripts/verify_font_heal.ts\n'
  printf 'M\tsrc/components/pdfedit/ThumbnailSidebar.tsx\n'
  printf 'A\tsrc/engine/fontHeal.ts\n'
  printf 'M\tsrc/engine/pdfExporter.ts\n'
  printf 'M\tsrc/styles/app.css\n'
  printf 'M\tworklog.md\n'
} > /tmp/expected3282.txt
sort /tmp/expected3282.txt > /tmp/expected3282.sorted
sort /tmp/delta3282.txt > /tmp/delta3282.sorted
if ! diff -u /tmp/expected3282.sorted /tmp/delta3282.sorted; then
  echo "DELTA MISMATCH — refusing to push"
  exit 1
fi

COMMIT=$(GIT_AUTHOR_NAME="PdfEditor Tasks 95-96" GIT_AUTHOR_EMAIL="task@pdfeditor.local" \
  GIT_COMMITTER_NAME="PdfEditor Tasks 95-96" GIT_COMMITTER_EMAIL="task@pdfeditor.local" \
  git commit-tree "$NEWTREE" -p "$REMOTE" -m "fix+feat: Acrobat font heal (v3.28.2, Task 95) + thumbnail action bar & page preview (v3.29.0, Task 96)

Task 95 — 'Cannot extract the embedded font' (Acrobat, user's SWACHH letter):
- @pdf-lib/fontkit TTFSubset.encode() emits FontFile2 without name/cmap/post/OS/2 (its own source admits standalone fonts need them); Acrobat refuses extraction while pdf.js/Chrome render fine — class-wide defect for every subsetted family incl. Inter
- new src/engine/fontHeal.ts: structure-only sfnt rebuild — post v3.0 synthesized, (3,0) fmt-4 symbolic cmap synthesized (0xF000+gid→gid; fmt-12 beyond 4095 glyphs), name grafted from vendored face by BaseFont (fallback synth), OS/2 opportunistic; pre-existing tables byte-identical except recomputed head.checkSumAdjustment; heal trigger = name/post/cmap so passes converge; wired in ensureFontFileLength1 (all 5 save/merge/rasterize/export call sites); export worker regenerated
- verified: verify_font_heal.ts 14/14, validate_healed_fonts.py 19/19 (fontTools/qpdf/pdftotext), e2e_task95_font_heal 7/7 on the real export path with the user's upload; verify_font_export still ALL PASS

Task 96 — per-page action bar + large preview (owner request):
- ThumbnailSidebar: 5-button bar per card (move up/down, rotate, zoom, delete) wired to store actions, edge states disabled; PagePreview overlay (820px render, Page N of M, Prev/Next + arrow keys, Esc/backdrop/X) behind zoom; card keydown no longer steals focus keys
- e2e_task96_page_actions 11/11; screenshots task96-page-actions.png, task96-preview.png

GATES: tsc 0 (strict); eslint 0/0; verify.sh --quick PASS (hook contract, 231/231 vendored assets, workers no-drift)")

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
