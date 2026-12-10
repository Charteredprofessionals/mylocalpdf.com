#!/bin/bash
# End-to-end proof for the reviewer's WelcomeScreen "Open" diagnosis: the Open
# button's hidden input must carry a picked file through onChange →
# store.openFile → editor workspace. Injects a REAL PDF (public/qa-dsc-form.pdf,
# same-origin) into the fileInputRef input (direct child of .app-container —
# the input the Open button and Ctrl+O both click) via DataTransfer + change.
set -u
URL="${URL:-http://localhost:3000/}"
# Target file served same-origin by the dev server (public/). Defaults to the
# 2 KB qa fixture; point VERIFY_PDF_URL at a temp-staged copy of a user file
# to prove the pipeline with real documents.
PUrl="${VERIFY_PDF_URL:-/qa-dsc-form.pdf}"
PName="${VERIFY_PDF_NAME:-qa-dsc-form.pdf}"

agent-browser open "http://localhost:3000/help" >/dev/null 2>&1
sleep 0.8
# clean slate: clear session storage so a leftover autosave can't auto-land us
# in the editor (same reset discipline as the sweep's fresh_welcome)
agent-browser eval "(() => { ['keyval-store','pdfedito'].forEach(n => { try { indexedDB.deleteDatabase(n); } catch(e) {} }); try { localStorage.clear(); } catch(e) {} return 'cleaned'; })()" >/dev/null 2>&1
sleep 1
agent-browser open "$URL" >/dev/null 2>&1
sleep 1
for i in $(seq 1 24); do
  ok=$(agent-browser eval "!!document.querySelector('.welcome-screen')" 2>/dev/null | tr -d '"')
  [ "$ok" = "true" ] && break
  sleep 0.5
done
[ "$ok" = "true" ] || { echo "FAIL: welcome screen never mounted"; exit 1; }

agent-browser eval "(async () => {
  try {
    const res = await fetch('$PUrl');
    if (!res.ok) return 'fetch-failed: ' + res.status;
    const buf = await res.arrayBuffer();
    const file = new File([buf], '$PName', { type: 'application/pdf' });
    const input = document.querySelector('.app-container > input[type=file]');
    if (!input) return 'no-input';
    const dt = new DataTransfer(); dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'dispatched';
  } catch (err) { return 'error: ' + String(err).slice(0, 80); }
})()" 2>/dev/null | tr -d '"'

# poll for the editor workspace (welcome gone + status bar / canvas present)
for i in $(seq 1 40); do
  got=$(agent-browser eval "(!document.querySelector('.welcome-screen') && (document.querySelector('.status-bar') || document.querySelector('canvas'))) ? 'workspace' : 'none'" 2>/dev/null | tr -d '"')
  [ "$got" = "workspace" ] && break
  sleep 0.5
done
name=$(agent-browser eval "(document.querySelector('.header-file')?.textContent || '').slice(0, 60)" 2>/dev/null | tr -d '"')
echo "PIPELINE RESULT: ${got:-none}"
echo "header-file: $name"
[ "$got" = "workspace" ] && echo "VERDICT: Open pipeline WORKS end-to-end (button input → onChange → store.openFile → editor)"
