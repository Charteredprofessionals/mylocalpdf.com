#!/bin/bash
# Task 40 — input focus/state E2E: modal inputs must not lose focus while
# typing, and numeric fields must not snap back while being edited.
#
# Regressions covered:
#   A. Modal.tsx focus-steal — the initial-focus effect re-ran on every parent
#      render (inline onClose = fresh identity per render), yanking focus from
#      any controlled input after ONE keystroke ("type a digit, click again
#      to type the next"). User-reported on the Split tool.
#   B. NumberInput (controls.tsx) — old `Number(v) || k` handlers snapped a
#      cleared field back to the fallback mid-edit and fought the typist.
#   C. Initial modal focus prefers a text-entry control (open → type at once).
#
# Run: bash scripts/e2e_input_focus.sh   (dev server already on :3000)
set -u
AB="agent-browser --session focus40"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
chk() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (want [$2] got [$3])"; fi }
ev() { $AB eval "$1"; }
# agent-browser eval prints a JSON array wrapping a (possibly double-encoded)
# result — normalize to the plain value / compact JSON.
val() { python3 -c '
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, list): d = d[0]
if isinstance(d, str):
    s = d.strip()
    if s[:1] in (chr(34), "{", "["):
        try: d = json.loads(s)
        except Exception: pass
if isinstance(d, (dict, list)): print(json.dumps(d, separators=(",", ":")))
else: print(d)' "$1"; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

# --- document ---
R=$(ev "(async () => {
  const res = await fetch('/nav-test-12.pdf');
  const file = new File([await res.arrayBuffer()], 'nav-test-12.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()")
chk "document loaded" "opened" "$(val "$R")"

# --- A/C: Split modal — initial focus lands on an entry control inside the card ---
$AB eval "window.__pdfedit.store.openModal('split')" >/dev/null
sleep 0.4
R=$(ev "JSON.stringify({inCard: !!document.activeElement.closest('.modal-card'), tag: document.activeElement.tagName})")
chk "split modal opens with focus on an entry control" '{"inCard":true,"tag":"SELECT"}' "$(val "$R")"

# --- A: THE reported bug — one click, then multi-digit typing; focus must stay ---
$AB click 'input[aria-label="Pages per file"]' >/dev/null
$AB keyboard type "12" >/dev/null
R=$(ev "JSON.stringify({tag: document.activeElement.tagName, val: document.querySelector('input[aria-label=\"Pages per file\"]').value})")
chk "focus stays in number field across keystrokes" '{"tag":"INPUT","val":"12"}' "$(val "$R")"
$AB keyboard type "3" >/dev/null
R=$(ev "document.querySelector('input[aria-label=\"Pages per file\"]').value")
chk "third digit appends without re-click" "123" "$(val "$R")"

# --- B: clearing must not snap back to the fallback (old: '' -> 1 instantly) ---
$AB press Control+a >/dev/null
$AB press Delete >/dev/null
R=$(ev "document.querySelector('input[aria-label=\"Pages per file\"]').value")
chk "cleared field stays empty (no snap-back)" "" "$(val "$R")"
$AB keyboard type "4" >/dev/null
R=$(ev "document.querySelector('input[aria-label=\"Pages per file\"]').value")
chk "typing after clear works without re-click" "4" "$(val "$R")"
$AB press Tab >/dev/null
R=$(ev "document.querySelector('input[aria-label=\"Pages per file\"]').value")
chk "blur drops raw buffer and shows stored value" "4" "$(val "$R")"

$AB press Escape >/dev/null
sleep 0.2

# --- C: Extract mode should focus its range input on switch; typing parses live ---
# (Bug-Hunt 2026-12-05 U-08: the dead 'extract' modal id was removed; the live
#  extract surface is SplitModal's extract mode, which now focuses its input)
$AB eval "window.__pdfedit.store.openModal('split')" >/dev/null
sleep 0.4
$AB eval "(() => { const sel = document.querySelector('select[aria-label=\"Split mode\"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, 'extract'); sel.dispatchEvent(new Event('change', { bubbles: true })); return 'switched'; })()" >/dev/null
sleep 0.3
R=$(ev "document.activeElement.getAttribute('aria-label')")
chk "extract mode focuses the range input on switch" "Pages to extract" "$(val "$R")"
$AB keyboard type "1-3" >/dev/null
R=$(ev "JSON.stringify({tag: document.activeElement.tagName, hint: [...document.querySelectorAll('.modal-card .hint')].map(h => h.textContent).find(t => t.includes('page(s) selected')) || ''})")
chk "range typing keeps focus + live parse" '{"tag":"INPUT","hint":"3 page(s) selected \u2014 ascending order, duplicates removed"}' "$(val "$R")"
$AB press Escape >/dev/null
sleep 0.2

# --- B variant: HeaderFooter patch-based number field (clear → empty, not 10) ---
$AB eval "window.__pdfedit.store.openModal('headerfooter')" >/dev/null
sleep 0.4
$AB click 'input[aria-label="Font size"]' >/dev/null
$AB press Control+a >/dev/null
$AB press Delete >/dev/null
R=$(ev "document.querySelector('input[aria-label=\"Font size\"]').value")
chk "header/footer font size clears without snap-back" "" "$(val "$R")"
$AB keyboard type "9" >/dev/null
R=$(ev "document.querySelector('input[aria-label=\"Font size\"]').value")
chk "header/footer font size accepts fresh value" "9" "$(val "$R")"
$AB press Escape >/dev/null

echo "---"
echo "console errors: $($AB errors 2>/dev/null | tail -1)"
echo "RESULT: $PASS passed, $FAIL failed"
$AB close >/dev/null 2>&1
[ "$FAIL" = "0" ]
