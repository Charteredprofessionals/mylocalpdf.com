#!/bin/sh
# Task 67 bug-hunt push: child of remote main (0b79fa1 = v3.18.0) carrying the
# Task 67 payload. Same pattern as Task 66: temp index seeded from the remote
# tree, overlaid with the worktree (gitignore-aware), policy-excluded paths
# removed at index level, EXACT delta sanity check, commit-tree on top of the
# remote HEAD, fast-forward push. Token from GH_PUSH_TOKEN env — never stored.
set -e
cd /home/z/my-project

REMOTE=0b79fa1f0786cffb159f10de2f985648fba27e6f
REPO_URL=https://github.com/Charteredprofessionals/mylocalpdf.com.git

# 1. temp index = remote tree overlaid with the worktree
export GIT_INDEX_FILE=/tmp/pushline67.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

# 2. policy exclusions (index-level only — worktree untouched)
git rm --cached --ignore-unmatch -q -r \
  upload/pasted_image_1796455971655.png \
  scripts/.msg_task64.txt scripts/.msg_task66.txt scripts/.msg_task67.txt \
  scripts/push_task64_wcag.sh scripts/push_task66_quicktools.sh scripts/push_task67_bugfix.sh \
  scripts/.trace_focus.log scripts/.verify_extract_focus.sh scripts/.e2e_input_focus_run.sh \
  public/task66-fixture.pdf \
  .zscripts/dev.pid \
  references/docs_extracted \
  download/screenshots download/ocr-coverage-invoice \
  download/PdfEditor-Security-Audit-Cover.html download/PdfEditor-Security-Audit-Report.pdf

NEWTREE=$(git write-tree)
unset GIT_INDEX_FILE
echo "new tree: $NEWTREE"

# 3. sanity: tree delta vs remote must be EXACTLY the Task 67 file set (63)
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/delta67.txt
echo "delta count: $(wc -l < /tmp/delta67.txt) (expect 63)"
SORTED=$(sed 's/\t\+/ /' /tmp/delta67.txt | sort)
EXPECTED_SORTED=$(printf '%s\n' \
"M README.md" \
"M docs/CHANGELOG.md" \
"A docs/audits/bughunt-2026-12-05-v3.16.0.md" \
"M docs/testing.md" \
"M download/pdf-editor-source.zip" \
"M download/pdf-editor-workspace.zip" \
"M public/workers/export.worker.js" \
"M scripts/e2e_input_focus.sh" \
"M src/app/help/page.tsx" \
"M src/components/pdfedit/AttachmentsDrawer.tsx" \
"M src/components/pdfedit/ErrorBoundary.tsx" \
"M src/components/pdfedit/InkToolbar.tsx" \
"M src/components/pdfedit/Modals.tsx" \
"M src/components/pdfedit/PdfEditorApp.tsx" \
"M src/components/pdfedit/ThumbnailSidebar.tsx" \
"M src/components/pdfedit/Viewport.tsx" \
"M src/components/pdfedit/WelcomeScreen.tsx" \
"M src/components/pdfedit/canvas/AnnotationLayer.tsx" \
"M src/components/pdfedit/canvas/handles.tsx" \
"M src/components/pdfedit/canvas/usePageRender.ts" \
"M src/components/pdfedit/debugHook.ts" \
"M src/components/pdfedit/exportActions.ts" \
"M src/components/pdfedit/modals/AdvancedModals.tsx" \
"M src/components/pdfedit/modals/DocumentModals.tsx" \
"M src/components/pdfedit/modals/Modal.tsx" \
"M src/components/pdfedit/modals/ProtectModals.tsx" \
"M src/components/pdfedit/modals/SettingsModal.tsx" \
"M src/components/pdfedit/toolbar/AnnotateToolbar.tsx" \
"M src/components/pdfedit/toolbar/EditToolbar.tsx" \
"M src/components/pdfedit/toolbar/ExportToolbar.tsx" \
"M src/components/pdfedit/toolbar/OrganizeToolbar.tsx" \
"M src/components/pdfedit/toolbar/ProtectToolbar.tsx" \
"M src/components/pdfedit/toolbar/ViewToolbar.tsx" \
"M src/components/pdfedit/toolbar/shared.tsx" \
"M src/engine/attachments.ts" \
"M src/engine/audit.ts" \
"M src/engine/convert.ts" \
"M src/engine/exportOps.ts" \
"M src/engine/exportOpsClient.ts" \
"M src/engine/exportWorker.ts" \
"M src/engine/ocrLayer.ts" \
"M src/engine/ocrRecognize.ts" \
"M src/engine/office/docxChart.ts" \
"M src/engine/office/docxToPdf.ts" \
"M src/engine/office/pdfToDocx.ts" \
"M src/engine/office/pdfToEpub.ts" \
"M src/engine/office/winAnsi.ts" \
"M src/engine/pdfExporter.ts" \
"M src/engine/pdfRenderer.ts" \
"M src/engine/rasterize.ts" \
"A src/engine/reachabilityGc.ts" \
"M src/engine/redact.ts" \
"M src/engine/storage.ts" \
"M src/engine/textEdit.ts" \
"M src/state/actions/annotationActions.ts" \
"M src/state/actions/attachmentActions.ts" \
"M src/state/actions/documentActions.ts" \
"M src/state/actions/pageActions.ts" \
"M src/state/appState.ts" \
"M src/state/normalize.ts" \
"M src/state/store.ts" \
"M src/state/storeCore.ts" \
"M worklog.md" | sort)
if [ "$SORTED" != "$EXPECTED_SORTED" ]; then
  echo "DELTA MISMATCH — refusing to commit (see /tmp/delta67.txt vs expected list)"
  exit 1
fi

# 4. commit on top of remote HEAD
COMMIT=$(git commit-tree "$NEWTREE" -p "$REMOTE" -F /home/z/my-project/scripts/.msg_task67.txt)
echo "push commit: $COMMIT"
git update-ref refs/heads/pushline67 "$COMMIT"

# 5. push (fast-forward: parent == remote HEAD)
printf '#!/bin/sh\necho "$GH_PUSH_TOKEN"\necho "x-oauth-basic"\n' > /tmp/askpass67.sh
chmod 700 /tmp/askpass67.sh
GH_PUSH_TOKEN="$GH_PUSH_TOKEN" GIT_ASKPASS=/tmp/askpass67.sh GIT_TERMINAL_PROMPT=0 \
  git push "$REPO_URL" pushline67:main
rm -f /tmp/askpass67.sh
echo "PUSH OK — commit $COMMIT is remote main"
