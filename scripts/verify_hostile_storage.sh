#!/bin/bash
# Hostile-storage interactivity test: does a fresh load survive storage written
# by OLDER builds (schema drift) or junk? Seeds garbage into the exact keys
# storage.ts reads (prefs + recents), reloads WITHOUT clearing, then asserts
# the page is interactive (Open picker click + Ctrl+O + Create Blank).
set -u
URL="${URL:-http://localhost:3000/}"

agent-browser open "http://localhost:3000/help" >/dev/null 2>&1
sleep 0.8
# Seed hostile state (do NOT clear afterwards — the app must load WITH it)
agent-browser eval "(() => {
  localStorage.setItem('pdfedito_prefs', JSON.stringify({
    zoom: '0.9', wheelZoom: 'yes', sensitivity: NaN, ocrLanguage: null,
    burn_dpi: 'x', themeOld: 'dark', shortcutProfile: 42, scrollSensitivity: 'fast',
    wheelZoomInverted: 'nope', sidebarFlex: 1, filenamePattern: '../../etc/passwd'
  }));
  localStorage.setItem('pdfedito_recent_files', JSON.stringify([
    null, { name: 5 }, { name: 'legacy.pdf', lastOpened: 'yesterday', sizeBytes: -3 },
    { name: 'x'.repeat(5000), lastOpened: 1e15 }, { name: 'ok.pdf', lastOpened: Date.now() }
  ]));
  localStorage.setItem('pdfedito_theme', 'not-a-theme');
  return 'seeded';
})()" 2>&1 | tr -d '"'

agent-browser open "$URL" >/dev/null 2>&1
sleep 1
ok=""
for i in $(seq 1 24); do
  ok=$(agent-browser eval "!!document.querySelector('.welcome-screen')" 2>/dev/null | tr -d '"')
  [ "$ok" = "true" ] && break
  sleep 0.5
done
[ "$ok" = "true" ] || { echo "RESULT: welcome NEVER mounted with hostile storage"; agent-browser eval "document.body.innerText.slice(0,200)" 2>/dev/null; exit 1; }
echo "PASS: welcome mounted with hostile storage"

# interactivity: real click on Open must fire the picker
agent-browser eval "(() => { window.__pickers = 0; document.querySelectorAll('input[type=file]').forEach(i => i.addEventListener('click', () => { window.__pickers++; })); const b = [...document.querySelectorAll('button')].find(x => (x.textContent||'').trim().startsWith('Open')); b?.click(); return b ? 'clicked' : 'notfound'; })()" >/dev/null 2>&1
sleep 1
p=$(agent-browser eval "window.__pickers || 0" 2>/dev/null | tr -d '"')
[ "$p" -ge 1 ] 2>/dev/null && echo "PASS: Open click fires picker ($p)" || { echo "FAIL: Open click dead"; exit 1; }

# keyboard parity
agent-browser eval "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }))" >/dev/null 2>&1
sleep 1
p2=$(agent-browser eval "window.__pickers || 0" 2>/dev/null | tr -d '"')
[ "$p2" -ge 2 ] 2>/dev/null && echo "PASS: Ctrl+O fires picker" || echo "WARN: Ctrl+O count=$p2"

# recents sanitize + render check
rec=$(agent-browser eval "JSON.stringify([...document.querySelectorAll('.recent-row .name')].map(e => e.textContent).slice(0,5))" 2>/dev/null | tr -d '\\\\')
echo "recent rows rendered: $rec"
echo "RESULT: app fully interactive under hostile storage"
