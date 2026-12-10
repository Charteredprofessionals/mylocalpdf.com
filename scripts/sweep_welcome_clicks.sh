#!/bin/bash
# Interactive sweep: clean state per case (via same-origin /help page — about:blank
# can't touch IndexedDB), click each welcome control, assert modal/picker/workspace.
set -u
URL="${URL:-http://localhost:3000/}"
PASS=0; FAIL=0
declare -a FAILED=()

note() { echo "[$1] $2"; }

fresh_welcome() {
  agent-browser open "http://localhost:3000/help" >/dev/null 2>&1
  sleep 0.8
  agent-browser eval "(() => { ['keyval-store','pdfedito'].forEach(n => { try { indexedDB.deleteDatabase(n); } catch(e) {} }); try { localStorage.clear(); } catch(e) {} return 'cleaned'; })()" >/dev/null 2>&1
  sleep 1
  agent-browser open "$URL" >/dev/null 2>&1
  local ok=""
  for i in $(seq 1 24); do
    ok=$(agent-browser eval "!!document.querySelector('.welcome-screen')" 2>/dev/null | tr -d '"')
    [ "$ok" = "true" ] && break
    sleep 0.5
  done
  [ "$ok" = "true" ]
}

modal_open() {
  agent-browser eval "(() => {
    const sels = ['.modal-overlay', '.modal-backdrop', '[role=dialog]'];
    return sels.some(s => [...document.querySelectorAll(s)].some(el => {
      const r = el.getBoundingClientRect();
      return r.width > 150 && r.height > 80;
    }));
  })()" 2>/dev/null | tr -d '"'
}

picker_flag_setup() {
  agent-browser eval "(() => { window.__pickers = 0; document.querySelectorAll('input[type=file]').forEach(i => i.addEventListener('click', () => { window.__pickers++; })); return document.querySelectorAll('input[type=file]').length; })()" >/dev/null 2>&1
}

picker_flag_read() {
  agent-browser eval "window.__pickers || 0" 2>/dev/null | tr -d '"'
}

click_btn() {
  local label="$1"
  agent-browser eval "(() => { const b = [...document.querySelectorAll('button')].find(x => (x.textContent||'').replace(/\\s+/g,' ').trim().startsWith('$label')); if (!b) return 'notfound'; b.click(); return 'clicked'; })()" 2>/dev/null | tr -d '"'
}

run_case() {
  local name="$1" label="$2" expect="$3"
  fresh_welcome || { FAIL=$((FAIL+1)); FAILED+=("$name (welcome screen never mounted)"); note "FAIL" "$name -> welcome screen never mounted"; return; }
  if [ "$expect" = "picker" ]; then picker_flag_setup; fi
  click_btn "$label" >/dev/null 2>&1
  sleep 1.3
  local got=""
  case "$expect" in
    modal) [ "$(modal_open)" = "true" ] && got="modal" ;;
    picker) [ "$(picker_flag_read)" -ge 1 ] && got="picker" ;;
  esac
  if [ "$got" = "$expect" ]; then
    PASS=$((PASS+1)); note "PASS" "$name -> $got"
  else
    FAIL=$((FAIL+1)); FAILED+=("$name (expected $expect, got ${got:-nothing})"); note "FAIL" "$name -> expected $expect, got ${got:-nothing}"
  fi
}

# --- Hero file actions ---
run_case "Open (native picker)"        "Open"               picker
run_case "Image -> PDF"                "Image → PDF"        modal
run_case "Supported formats"           "Supported formats"  modal

# Create Blank (workspace outcome)
fresh_welcome
click_btn "Create Blank" >/dev/null 2>&1
sleep 4
got=$(agent-browser eval "(!document.querySelector('.welcome-screen') && (document.querySelector('.status-bar') || document.querySelector('canvas'))) ? 'workspace' : 'none'" 2>/dev/null | tr -d '"')
if [ "$got" = "workspace" ]; then PASS=$((PASS+1)); note "PASS" "Create Blank -> workspace"; else FAIL=$((FAIL+1)); FAILED+=("Create Blank (expected workspace, got ${got:-none})"); note "FAIL" "Create Blank -> ${got:-none}"; fi

# --- Quick tools ---
run_case "QuickTool: Merge PDFs" "Merge PDFs" modal
for t in "Split PDF" "Organize Pages" "Compress" "Extract Text" "PDF → Images" "Header & Footer" "Bates Numbers" "Watermark" "Signature" "Digital Signature" "Protect PDF" "Check PDF/A"; do
  run_case "QuickTool: $t" "$t" picker
done

# Ctrl+O keyboard parity (reviewer cross-check: shortcut works, so the button
# must be wired to the SAME hidden input — both paths fire a picker click)
fresh_welcome
picker_flag_setup
agent-browser eval "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }))" >/dev/null 2>&1
sleep 1.3
if [ "$(picker_flag_read)" -ge 1 ]; then PASS=$((PASS+1)); note "PASS" "Ctrl+O -> picker"; else FAIL=$((FAIL+1)); FAILED+=("Ctrl+O (expected picker)"); note "FAIL" "Ctrl+O -> no picker click"; fi

# --- Settings gear ---
fresh_welcome
agent-browser eval "(() => { const b = [...document.querySelectorAll('button')].find(x => (x.getAttribute('aria-label')||'').includes('Settings') || (x.textContent||'').trim() === 'Settings'); if (b) { b.click(); return 'clicked'; } return 'notfound'; })()" >/dev/null 2>&1
sleep 1.2
if [ "$(modal_open)" = "true" ]; then PASS=$((PASS+1)); note "PASS" "Settings gear -> modal"; else FAIL=$((FAIL+1)); FAILED+=("Settings gear (expected modal)"); note "FAIL" "Settings gear -> no modal"; fi

echo "=============================="
echo "SWEEP RESULT: PASS=$PASS FAIL=$FAIL"
for f in "${FAILED[@]}"; do [ -n "$f" ] && echo "  FAILED: $f"; done
