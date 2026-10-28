#!/bin/bash
# Task 26 E2E — In-place image XObject replacement: analyze → select → replace
# → preview → export parity (dict repoint, dims swap, position preserved).
set -u
AB="agent-browser --session imgrepl26"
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
BLUE_B64=$(base64 -w0 scripts/fixtures/blue.jpg)
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

ev "(async () => {
  const res = await fetch('/test-image.pdf');
  const file = new File([await res.arrayBuffer()], 'test-image.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# ---- A: analysis — XObject parsed, placement found ----
IMGS=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugPageImages(0)))()")
echo "images: $IMGS" | head -c 300; echo
[ "$(j "$IMGS" "['count']")" = "1" ] && ok "A1 one embedded image found on page 1" || bad "A1 count ($IMGS)"
[ "$(j "$IMGS" "['images'][0]['filter']")" = "DCTDecode" ] && ok "A2 filter = DCTDecode" || bad "A2 filter ($IMGS)"
[ "$(j "$IMGS" "['images'][0]['width']")" = "120" ] && ok "A3 original pixel dims 120x90" || bad "A3 dims ($IMGS)"
DW=$(j "$IMGS" "['images'][0]['displayRect']['width']")
DH=$(j "$IMGS" "['images'][0]['displayRect']['height']")
python3 -c "exit(0 if abs($DW-240)<2 and abs($DH-180)<2 else 1)" && ok "A4 placement ≈ 240x180 pt (cm honored)" || bad "A4 placement ($DW x $DH)"
IMGNAME=$(j "$IMGS" "['images'][0]['name']")
DX=$(j "$IMGS" "['images'][0]['displayRect']['x']")
DY=$(j "$IMGS" "['images'][0]['displayRect']['y']")

# ---- B: Select-tool click inside the image selects it (UI wiring) ----
ev "window.__pdfedit.store.setTool('select')" >/dev/null
sleep 0.2
CX=$(python3 -c "print($DX + $DW/2)")
CY=$(python3 -c "print($DY + $DH/2)")
ev "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const opts = (x, y) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: r.left + x, clientY: r.top + y });
  layer.dispatchEvent(new PointerEvent('pointerdown', opts($CX, $CY)));
  layer.dispatchEvent(new PointerEvent('pointerup', opts($CX, $CY)));
  return 'clicked';
})()" >/dev/null
sleep 0.3
SEL=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ sel: s.selectedImage, panel: !!document.querySelector('[data-testid=\"image-replace-status\"]'), status: document.querySelector('[data-testid=\"image-replace-status\"]')?.textContent }); })()")
[ "$(j "$SEL" "['sel']['imageName']")" = "$IMGNAME" ] && ok "B1 Select click inside placement selects the image" || bad "B1 selection ($SEL)"
[ "$(j "$SEL" "['panel']")" = "True" ] && ok "B2 Properties image card rendered" || bad "B2 panel ($SEL)"
[ "$(j "$SEL" "['status']")" = "Original" ] && ok "B3 card shows 'Original'" || bad "B3 status ($SEL)"

# ---- C: replace via hook (same store path as the file input) ----
REP=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugReplaceImage(0, 0, 'data:image/jpeg;base64,$BLUE_B64', 'blue.jpg')))()")
[ "$(j "$REP" "['ok']")" = "True" ] && ok "C1 replacement registered (imageName $(j "$REP" "['imageName']"))" || bad "C1 replace ($REP)"
STATUS=$(ev "(() => document.querySelector('[data-testid=\"image-replace-status\"]')?.textContent)()")
echo "$STATUS" | grep -q "Replaced with blue.jpg" && ok "C2 card flips to 'Replaced with blue.jpg'" || bad "C2 status ($STATUS)"
PREV=$(ev "(() => !!document.querySelector('.annotation-layer img[alt=\"replaced image\"]'))()")
[ "$PREV" = "true" ] && ok "C3 live preview overlay rendered at placement" || bad "C3 preview"

# ---- D: reset restores original, then re-replace for export ----
ev "(() => { const s = window.__pdfedit.store.getSnapshot(); s.imageReplacements.length && s.imageReplacements.forEach(r => window.__pdfedit.store.removeImageReplacement(r.id)); return 'reset'; })()" >/dev/null
sleep 0.2
STATUS2=$(ev "(() => document.querySelector('[data-testid=\"image-replace-status\"]')?.textContent)()")
[ "${STATUS2//\"/}" = "Original" ] && ok "D1 reset restores 'Original'" || bad "D1 status ($STATUS2)"
ev "(async () => window.__pdfedit.debugReplaceImage(0, 0, 'data:image/jpeg;base64,$BLUE_B64', 'blue.jpg'))()" >/dev/null

# ---- E: export parity — XObject dict repointed in place ----
EXP=$(ev "(async () => await window.__pdfedit.debugExportFull())()")
B64=$(j "$EXP" "['b64']")
python3 -c "import base64,sys; open('$OUT/swapped.pdf','wb').write(base64.b64decode('$B64'))"
if bun scripts/parse_export_check.ts "$OUT/swapped.pdf" image-swap 64 64; then ok "E1 exported XObject repointed to 64x64 blue.jpg (in place, DCTDecode)"; else bad "E1 export verification"; fi

# ---- F: zero page errors ----
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "F1 zero page errors" || bad "F1 page errors present"

rm -rf "$OUT"
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || { echo "E2E: FAILURES"; exit 1; }
