#!/bin/bash
# Task 28 E2E — (1) Organize toolbar no longer duplicates the page-bar Rotate
# CCW/CW controls; (2) Export toolbar no longer duplicates the app-bar Save PDF
# button; (3) Compress "image PDF" color modes — full color (JPEG), grayscale
# (DeviceGray 8-bit Flate) and black & white (DeviceGray 1-bit Flate, Otsu).
set -u
AB="agent-browser --session compress28"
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

# ---- A: Organize toolbar rotate dedup ----
ev "window.__pdfedit.store.setSection('organize')" >/dev/null
sleep 0.3
ORG_ROT=$(ev "(() => { const t=document.querySelector('div[aria-label=\"Organize tools\"]'); return t? t.textContent.includes('Rotate CW') : 'no-toolbar'; })()")
[ "$(j "$ORG_ROT" "")" = "False" ] && ok "A1 Organize toolbar has NO Rotate CW (dedup)" || bad "A1 Organize rotate still present ($ORG_ROT)"
ORG_ROT2=$(ev "(() => { const t=document.querySelector('div[aria-label=\"Organize tools\"]'); return t? t.textContent.includes('Rotate CCW') : 'no-toolbar'; })()")
[ "$(j "$ORG_ROT2" "")" = "False" ] && ok "A2 Organize toolbar has NO Rotate CCW (dedup)" || bad "A2 Organize rotate still present ($ORG_ROT2)"
PB_ROT=$(ev "(() => { const b=document.querySelector('.page-bar button[aria-label=\"Rotate clockwise\"]'); return !!b; })()")
[ "$(j "$PB_ROT" "")" = "True" ] && ok "A3 page bar still has Rotate CW" || bad "A3 page-bar rotate missing"
PB_ROT4=$(ev "(() => { const b=document.querySelector('.page-bar button[aria-label=\"Rotate counterclockwise\"]'); return !!b; })()")
[ "$(j "$PB_ROT4" "")" = "True" ] && ok "A4 page bar still has Rotate CCW" || bad "A4 page-bar rotate missing"

# ---- B: Export toolbar Save dedup ----
ev "window.__pdfedit.store.setSection('export')" >/dev/null
sleep 0.3
EXP_SAVE=$(ev "(() => { const t=document.querySelector('div[aria-label=\"Export tools\"]'); return t? t.textContent.includes('Save PDF') : 'no-toolbar'; })()")
[ "$(j "$EXP_SAVE" "")" = "False" ] && ok "B1 Export toolbar has NO Save PDF (dedup)" || bad "B1 Export save still present ($EXP_SAVE)"
GLOBAL=$(ev "(() => [...document.querySelectorAll('button')].filter(x=>x.textContent.trim().includes('Save PDF')).length)()")
[ "$(j "$GLOBAL" "")" = "1" ] && ok "B2 exactly ONE global Save PDF button (app bar)" || bad "B2 Save PDF count ($GLOBAL)"
FLAT=$(ev "(() => { const t=document.querySelector('div[aria-label=\"Export tools\"]'); return t? t.textContent.includes('Flatten markups') : 'no-toolbar'; })()")
[ "$(j "$FLAT" "")" = "True" ] && ok "B3 Export toolbar keeps the flatten toggles" || bad "B3 flatten toggle missing"

# ---- C: compress image-PDF color modes ----
R1=$(ev "(async () => await window.__pdfedit.debugRasterize('color', 72))()")
B64=$(j "$R1" "['b64']")
python3 -c "import base64,sys; open('$OUT/color.pdf','wb').write(base64.b64decode('$B64'))"
if bun scripts/parse_compress_check.ts "$OUT/color.pdf" color 1; then ok "C1 color mode: JPEG pages (DCTDecode)"; else bad "C1 color verification"; fi
COLOR_SIZE=$(j "$R1" "['size']")

R2=$(ev "(async () => await window.__pdfedit.debugRasterize('gray', 72))()")
B64G=$(j "$R2" "['b64']")
python3 -c "import base64,sys; open('$OUT/gray.pdf','wb').write(base64.b64decode('$B64G'))"
if bun scripts/parse_compress_check.ts "$OUT/gray.pdf" gray 1; then ok "C2 gray mode: DeviceGray 8-bit Flate"; else bad "C2 gray verification"; fi
GRAY_SIZE=$(j "$R2" "['size']")

R3=$(ev "(async () => await window.__pdfedit.debugRasterize('bw', 72))()")
B64B=$(j "$R3" "['b64']")
python3 -c "import base64,sys; open('$OUT/bw.pdf','wb').write(base64.b64decode('$B64B'))"
if bun scripts/parse_compress_check.ts "$OUT/bw.pdf" bw 1; then ok "C3 bw mode: DeviceGray 1-bit Flate (Otsu)"; else bad "C3 bw verification"; fi
BW_SIZE=$(j "$R3" "['size']")

[ "$BW_SIZE" -lt "$COLOR_SIZE" ] && ok "C4 bw output smaller than color JPEG ($BW_SIZE < $COLOR_SIZE)" || bad "C4 sizes bw=$BW_SIZE color=$COLOR_SIZE"

# ---- D: Compress modal exposes the color-mode select ----
ev "window.__pdfedit.store.openModal('compress')" >/dev/null
sleep 0.4
SEL=$(ev "(() => { const s=document.querySelector('select[aria-label=\"Image PDF color mode\"]'); return s? s.options.length : 'none'; })()")
[ "$(j "$SEL" "")" = "3" ] && ok "D1 Compress modal: color-mode select with 3 options" || bad "D1 select ($SEL)"
LBL=$(ev "(() => { const s=document.querySelector('select[aria-label=\"Image PDF color mode\"]'); return JSON.stringify(s? s.value : 'none'); })()")
[ "$(j "$LBL" "")" = "color" ] && ok "D2 default mode is full color" || bad "D2 default ($LBL)"
ev "window.__pdfedit.store.closeModal()" >/dev/null

# ---- E: zero page errors ----
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "E1 zero page errors" || bad "E1 page errors present"

rm -rf "$OUT"
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || { echo "E2E: FAILURES"; exit 1; }
