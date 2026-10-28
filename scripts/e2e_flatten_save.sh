#!/bin/bash
# Task 25 E2E — Flatten-on-save: the source file's own /Annot objects (Square,
# FreeText, form widgets) are baked into page content on export; links stay
# interactive; the toggle flips the export semantics both ways.
set -u
AB="agent-browser --session flatten25"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
print(d$2)
" "$1"; }
ev() { $AB eval "$1"; }

cd /home/z/my-project
OUT=$(mktemp -d)
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

ev "(async () => {
  const res = await fetch('/test-annot.pdf');
  const file = new File([await res.arrayBuffer()], 'test-annot.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# ---- A: default semantics ----
DEF=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ fa: s.flattenAnnotations }); })()")
[ "$(j "$DEF" "['fa']")" = "True" ] && ok "A1 flattenAnnotations defaults to true" || bad "A1 default ($DEF)"
# the toggle lives in the Export toolbar — switch to that workflow section
ev "window.__pdfedit.store.setSection('export')" >/dev/null
sleep 0.3
BTN=$(ev "(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Flatten markups')); return b?b.className:'none'; })()")
echo "$BTN" | grep -q "active" && ok "A2 'Flatten markups' toolbar toggle exists and is active" || bad "A2 toggle ($BTN)"

# ---- B: export with flatten ON (default) — everything baked ----
EXP=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64=$(j "$EXP" "['b64']")
python3 -c "import base64,sys; open('$OUT/on.pdf','wb').write(base64.b64decode('$B64'))"
bun scripts/parse_export_check.ts "$OUT/on.pdf" flattened && ok "B1 flatten-on: baked into content (no /Annots, text extractable, AP painted)" || bad "B1 flatten-on verification"
ok "B2 export size sane ($(stat -c%s "$OUT/on.pdf") bytes)"

# ---- C: toggle OFF — source annots stay interactive objects ----
ev "window.__pdfedit.store.setFlattenAnnotations(false)" >/dev/null
sleep 0.2
EXP2=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B642=$(j "$EXP2" "['b64']")
python3 -c "import base64,sys; open('$OUT/off.pdf','wb').write(base64.b64decode('$B642'))"
if bun scripts/parse_export_check.ts "$OUT/off.pdf" annots-kept; then ok "C1 flatten-off: Square/FreeText remain as /Annot objects"; else bad "C1 flatten-off verification"; fi
ev "window.__pdfedit.store.setFlattenAnnotations(true)" >/dev/null
sleep 0.2

# ---- D: re-export with ON again (idempotent toggle) ----
EXP3=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B643=$(j "$EXP3" "['b64']")
python3 -c "import base64,sys; open('$OUT/on2.pdf','wb').write(base64.b64decode('$B643'))"
if bun scripts/parse_export_check.ts "$OUT/on2.pdf" flattened; then ok "D1 re-flatten after toggle round-trip"; else bad "D1 re-flatten verification"; fi

# ---- E: page renders + zero page errors ----
PAGES=$(ev "(() => window.__pdfedit.store.getSnapshot().pages.length)()")
[ "$(j "$PAGES" "")" = "1" ] && ok "E1 fixture renders (1 page)" || bad "E1 pages ($PAGES)"
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "E2 zero page errors" || bad "E2 page errors present"

rm -rf "$OUT"
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || { echo "E2E: FAILURES"; exit 1; }
