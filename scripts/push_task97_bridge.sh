#!/bin/sh
# Push Task 97 (v3.30.0): pdfbridge signing-helper background auto-start.
# Same curated pattern as push_v3282_v3290: temp index seeded from the remote
# tree, overlaid with the worktree (gitignore-aware), ALLOWLIST filter, EXACT
# delta check (10 entries: 5 M + 5 A), commit-tree on top of the remote HEAD,
# fast-forward push, verify via fresh fetch.
# Token from GH_PUSH_TOKEN env — never stored, never echoed.
set -e
cd /home/z/my-project

: "${GH_PUSH_TOKEN:?GH_PUSH_TOKEN must be set}"
REPO_URL="https://x-access-token:${GH_PUSH_TOKEN}@github.com/Charteredprofessionals/mylocalpdf.com.git"

git fetch "$REPO_URL" main -q
REMOTE=$(git rev-parse FETCH_HEAD)
echo "remote main: $REMOTE"

export GIT_INDEX_FILE=/tmp/pushtask97.idx
rm -f "$GIT_INDEX_FILE"
git read-tree "${REMOTE}^{tree}"
git add -A

ALLOWED="bridge/README.md
bridge/pdfbridge.py
docs/CHANGELOG.md
scripts/e2e_task97_bridge_autostart.sh
scripts/mock_bridge.py
scripts/push_task97_bridge.sh
scripts/task97_init_mock.js
scripts/verify_bridge_autostart.py
src/components/pdfedit/modals/DscModal.tsx
worklog.md"

# filter the index: allowlisted paths keep worktree content; everything else
# is reset to its REMOTE state — untracked local files (pycache, screenshots)
# dropped, tracked-but-drifted files restored to the remote blob so they
# vanish from the delta instead of showing up as accidental deletions.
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
git diff --name-status "$REMOTE" "$NEWTREE" > /tmp/deltatask97.txt
echo "delta count: $(wc -l < /tmp/deltatask97.txt) (expect 10: 5 M + 5 A)"
{
  printf 'M\tbridge/README.md\n'
  printf 'M\tbridge/pdfbridge.py\n'
  printf 'M\tdocs/CHANGELOG.md\n'
  printf 'A\tscripts/e2e_task97_bridge_autostart.sh\n'
  printf 'A\tscripts/mock_bridge.py\n'
  printf 'A\tscripts/push_task97_bridge.sh\n'
  printf 'A\tscripts/task97_init_mock.js\n'
  printf 'A\tscripts/verify_bridge_autostart.py\n'
  printf 'M\tsrc/components/pdfedit/modals/DscModal.tsx\n'
  printf 'M\tworklog.md\n'
} > /tmp/expectedtask97.txt
sort /tmp/expectedtask97.txt > /tmp/expectedtask97.sorted
sort /tmp/deltatask97.txt > /tmp/deltatask97.sorted
if ! diff -u /tmp/expectedtask97.sorted /tmp/deltatask97.sorted; then
  echo "DELTA MISMATCH — refusing to push"
  exit 1
fi

COMMIT=$(GIT_AUTHOR_NAME="PdfEditor Task 97" GIT_AUTHOR_EMAIL="task@pdfeditor.local" \
  GIT_COMMITTER_NAME="PdfEditor Task 97" GIT_COMMITTER_EMAIL="task@pdfeditor.local" \
  git commit-tree "$NEWTREE" -p "$REMOTE" -m "feat: pdfbridge helper auto-start in background (v3.30.0, Task 97)

Task 97 — 'IT SHOULD AUTO START IN BACKGROUND' (owner pasted the DSC modal's
'Run the helper first: python bridge/pdfbridge.py' hint): the signing helper
must not be a manual step.

Helper (bridge/pdfbridge.py -> v1.1.0):
- --install-autostart / --uninstall-autostart / --autostart-status /
  --autostart-dry-run {windows,macos,linux}; one artifact per OS, stdlib only
- Windows: hidden pythonw .vbs in the Startup folder (window style 0);
  macOS: LaunchAgent com.pdfeditor.pdfbridge (RunAtLoad, headless);
  Linux: freedesktop ~/.config/autostart/pdfbridge.desktop (Terminal=false)
- no-console PIN: PDFBRIDGE_PIN env -> input() on TTY -> tkinter dialog, so
  'the PIN is typed into its own window' holds in background mode
- single-instance guard: any HTTP answer on /bridge/v1/health counts alive
  (incl. 503 tokenless); second instance exits 0 'already running'
- PNA: OPTIONS answers Access-Control-Allow-Private-Network: true; wire
  contract unchanged (health/sign)

Editor (DscModal.tsx):
- auto-probe effect on idSrc==='bridge' entry (ref-guarded, re-fires per
  re-entry); probe(silent=true) misses show the hint without a red error
- hint rewritten to lead with the one-time --install-autostart setup plus
  Chrome's one-time local-network prompt clause

emBridge/eMSigner: investigated, NOT integrated — request bodies are AES-
encrypted with a proprietary per-session key (NDA/SDK-gated, unauditable);
documented as a coexisting alternative in bridge/README.md ('Alternatives');
pdfbridge stays the open digest-only default (9475 != 26769, no port
conflict).

Harness: scripts/verify_bridge_autostart.py 33/33 (OS dry-run artifact
invariants incl. pythonw substitution, real install->status->uninstall
round-trip, single-instance guard, tokenless 503, PDFBRIDGE_PIN precedence);
scripts/e2e_task97_bridge_autostart.sh 12/12 (auto-probe fires with zero
clicks, hint copy, no red error on silent miss, wire-contract identity
auto-population, no stale identities after the helper dies; headless-Chrome
LNA limitation documented, wire-contract fetch stub injected via
--init-script while the helper HTTP layer is covered against real sockets).

GATES: tsc 0 (strict); eslint 0/0; verify.sh --quick PASS (hook contract,
231/231 vendored assets, workers no-drift). No ADR-0001 impact (stdlib only).")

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
