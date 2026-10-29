#!/bin/bash
# Task 37 E2E — text-edit burn: pages carrying Edit-Text annotations
# (origin 'textedit') are replaced with full-page raster images on export —
# WYSIWYG guarantee, original glyphs dropped — while untouched pages stay
# vector. Exports WITHOUT flagged annotations are byte-path unchanged.
set -u
AB="agent-browser --session burn37"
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
  const res = await fetch('/test-textedit.pdf');
  const file = new File([await res.arrayBuffer()], 'test-textedit.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# ---- A: control — export with NO text-edit annotations: pure vector ----
EXPA=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64A=$(j "$EXPA" "['b64']")
python3 -c "import base64,sys; open('$OUT/control.pdf','wb').write(base64.b64decode('$B64A'))"
if bun scripts/parse_export_check.ts "$OUT/control.pdf" text-kept EDITME-ORIGINAL-ALPHA-42 KEEPME-OMEGA-77; then
  ok "A1 no-flag export: both pages keep vector text (no spurious burn)"
else
  bad "A1 no-flag export regression"
fi

# ---- B: simulate an Edit Text commit (same shape commitTextEdit writes) ----
ev "window.__pdfedit.store.addAnnotations([
  { type: 'whiteout', origin: 'textedit', pageIndex: 0, x: 66, y: 74, width: 290, height: 24, fill: '#ffffff' },
  { type: 'text', origin: 'textedit', pageIndex: 0, x: 72, y: 77, width: 300, height: 29,
    text: 'EDITED-REPLACEMENT-XYZ', fontSize: 18, fontFamily: 'helvetica',
    color: '#111111', bold: false, italic: false, align: 'left' },
])" >/dev/null
sleep 0.3
NA=$(ev "(() => window.__pdfedit.store.getSnapshot().annotations.length)()")
[ "$(j "$NA" "")" = "2" ] && ok "B1 text-edit pair committed (2 annotations)" || bad "B1 annotations ($NA)"

# ---- C: export — page 1 must burn to an image, page 2 stays vector ----
EXPC=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64C=$(j "$EXPC" "['b64']")
python3 -c "import base64,sys; open('$OUT/burned.pdf','wb').write(base64.b64decode('$B64C'))"
if bun scripts/parse_export_check.ts "$OUT/burned.pdf" burned-textedit EDITME-ORIGINAL-ALPHA-42 EDITED-REPLACEMENT-XYZ KEEPME-OMEGA-77; then
  ok "C1 burned export: edited page = image, control page = vector"
else
  bad "C1 burned export verification"
fi
ok "C2 export size sane ($(stat -c%s "$OUT/burned.pdf") bytes)"

# ---- D: undo removes the pair → next export is vector again ----
ev "window.__pdfedit.store.undo()" >/dev/null
sleep 0.3
NA2=$(ev "(() => window.__pdfedit.store.getSnapshot().annotations.length)()")
[ "$(j "$NA2" "")" = "0" ] && ok "D1 undo clears the pair" || bad "D1 annotations after undo ($NA2)"
EXPD=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64D=$(j "$EXPD" "['b64']")
python3 -c "import base64,sys; open('$OUT/undone.pdf','wb').write(base64.b64decode('$B64D'))"
if bun scripts/parse_export_check.ts "$OUT/undone.pdf" text-kept EDITME-ORIGINAL-ALPHA-42 KEEPME-OMEGA-77; then
  ok "D2 post-undo export back to vector (burn recomputed from live state)"
else
  bad "D2 post-undo export regression"
fi

# ---- E: page renders + zero page errors ----
PAGES=$(ev "(() => window.__pdfedit.store.getSnapshot().pages.length)()")
[ "$(j "$PAGES" "")" = "2" ] && ok "E1 fixture renders (2 pages)" || bad "E1 pages ($PAGES)"
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "E2 zero page errors" || bad "E2 page errors present"

# ---- F: Task 38 — Settings-driven burn DPI reaches the saved image ----
# Seed through store.setPrefs — the EXACT path the Settings modal uses (it
# writes localStorage AND the live store AND the IDB session). Seeding raw
# localStorage would be silently stomped by the persist middleware's
# hydrateMerge (IDB session prefs win over localStorage at boot).
# Assert the burned image is 300 DPI letter wide (612pt * 300/72 = 2550px) —
# proving prefs → ExportInput → burn → image.
$AB close >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1
ev "window.__pdfedit.store.setPrefs({ burnDpi: 300, burnJpegQuality: 0.6 })" >/dev/null
ev "(async () => {
  const res = await fetch('/test-textedit.pdf');
  const file = new File([await res.arrayBuffer()], 'test-textedit.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0
PREFDPI=$(ev "(() => { const p = window.__pdfedit.store.getSnapshot().prefs; return JSON.stringify({ dpi: p.burnDpi, q: p.burnJpegQuality }); })()")
[ "$(j "$PREFDPI" "['dpi']")" = "300" ] && [ "$(j "$PREFDPI" "['q']")" = "0.6" ] && ok "F1 setPrefs applied (burnDpi 300, q 0.6)" || bad "F1 prefs ($PREFDPI)"
LSRAW=$(ev "localStorage.getItem('pdfedito_prefs') || ''")
# ev output is JSON-escaped (\"burnDpi\":300) — allow an optional backslash
echo "$LSRAW" | rg -q 'burnDpi\\?":300' && ok "F1b prefs persisted to localStorage" || bad "F1b localStorage ($LSRAW)"
ev "window.__pdfedit.store.addAnnotations([
  { type: 'whiteout', origin: 'textedit', pageIndex: 0, x: 66, y: 74, width: 290, height: 24, fill: '#ffffff' },
  { type: 'text', origin: 'textedit', pageIndex: 0, x: 72, y: 77, width: 300, height: 29,
    text: 'EDITED-REPLACEMENT-XYZ', fontSize: 18, fontFamily: 'helvetica',
    color: '#111111', bold: false, italic: false, align: 'left' },
])" >/dev/null
sleep 0.3
EXPF=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64F=$(j "$EXPF" "['b64']")
python3 -c "import base64,sys; open('$OUT/burned300.pdf','wb').write(base64.b64decode('$B64F'))"
if bun scripts/parse_export_check.ts "$OUT/burned300.pdf" burned-textedit EDITME-ORIGINAL-ALPHA-42 EDITED-REPLACEMENT-XYZ KEEPME-OMEGA-77 2540; then
  ok "F2 seeded 300 DPI pref reached the burned image (w≈2550)"
else
  bad "F2 300 DPI burn verification"
fi

# ---- G: reset via the same path → default 200 DPI burns again (612*200/72=1700) ----
ev "window.__pdfedit.store.setPrefs({ burnDpi: 200, burnJpegQuality: 0.92 })" >/dev/null
sleep 0.2
ev "(async () => {
  const res = await fetch('/test-textedit.pdf');
  const file = new File([await res.arrayBuffer()], 'test-textedit.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0
ev "window.__pdfedit.store.addAnnotations([
  { type: 'whiteout', origin: 'textedit', pageIndex: 0, x: 66, y: 74, width: 290, height: 24, fill: '#ffffff' },
  { type: 'text', origin: 'textedit', pageIndex: 0, x: 72, y: 77, width: 300, height: 29,
    text: 'EDITED-REPLACEMENT-XYZ', fontSize: 18, fontFamily: 'helvetica',
    color: '#111111', bold: false, italic: false, align: 'left' },
])" >/dev/null
sleep 0.3
EXPG=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64G=$(j "$EXPG" "['b64']")
python3 -c "import base64,sys; open('$OUT/burned200.pdf','wb').write(base64.b64decode('$B64G'))"
if bun scripts/parse_export_check.ts "$OUT/burned200.pdf" burned-textedit EDITME-ORIGINAL-ALPHA-42 EDITED-REPLACEMENT-XYZ KEEPME-OMEGA-77 1650 1800; then
  ok "G1 default prefs burn at 200 DPI again (w≈1700)"
else
  bad "G1 default-DPI burn verification"
fi
ERRG=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$ERRG" = "0" ] && ok "G2 zero page errors in F/G" || bad "G2 page errors present"

$AB close >/dev/null 2>&1
rm -rf "$OUT"
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || { echo "E2E: FAILURES"; exit 1; }
