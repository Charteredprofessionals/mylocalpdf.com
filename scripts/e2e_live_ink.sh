#!/bin/bash
# Task 8 E2E — live freehand ink preview (pen / highlight)
# Verifies: mid-drag ink renders progressively, press shows dot, commit is
# seamless (geometry identical), highlight styling, release-point tail capture,
# no regressions in shape/whiteout live previews.
set -u
AB="agent-browser --session draw8"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
print(d$2)
" "$1"; }
num() { case "$1" in ''|*[!0-9.-]*) echo 0;; *) echo "$1";; esac; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null

# ---- open a PDF through the dev debug hook (real openFile pipeline) ----
$AB eval "(async () => {
  const res = await fetch('/test-doc.pdf');
  const buf = await res.arrayBuffer();
  const file = new File([buf], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.2
NP=$($AB eval "document.querySelectorAll('.page-wrap').length" | tr -d '\"')
[ "${NP:-0}" -ge 1 ] && ok "PDF open ($NP page(s))" || bad "PDF open"

# ---- go to Annotate section, pick Pen (store path = same wiring as button) ----
$AB find role button click --name "Annotate" >/dev/null
sleep 0.3
$AB eval "window.__pdfedit.store.setTool('draw')" >/dev/null
sleep 0.2
TOOL=$($AB eval "window.__pdfedit.store.getSnapshot().activeTool" | tr -d '\"')
[ "$TOOL" = "draw" ] && ok "Pen tool active" || bad "Pen tool active (got: $TOOL)"
CT=$($AB eval "document.querySelector('.annotation-layer')?.className || 'none'")
echo "$CT" | grep -q "tool-active" && ok "overlay has tool-active class (touch-action:none)" || bad "overlay tool-active class (got: $CT)"

# ---- overlay geometry ----
RECT=$($AB eval "(() => { const r = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height}); })()")
RX=$(num "$(j "$RECT" "['x']")"); RY=$(num "$(j "$RECT" "['y']")")
echo "overlay rect: $RECT (x=$RX y=$RY)"
[ "$RX" -gt 0 ] 2>/dev/null || { echo 'FATAL: overlay rect not resolved'; exit 1; }

# ================= PEN: live ink while dragging =================
SX=$(python3 -c "print(int($RX+120))"); SY=$(python3 -c "print(int($RY+140))")
$AB mouse move $SX $SY >/dev/null
$AB mouse down left >/dev/null
sleep 0.1
DOT=$($AB eval "(() => { const c = document.querySelector('.annotation-layer .ann svg circle'); return c ? 'circle' : 'none'; })()" | tr -d '"')
[ "$DOT" = "circle" ] && ok "press shows instant ink dot" || bad "press dot (got: $DOT)"

# zigzag moves
PX=$SX; PY=$SY
for D in "40 30" "40 -30" "40 30" "40 -30" "40 20"; do
  DX=${D% *}; DY=${D#* }
  NX=$(python3 -c "print(int($PX+$DX))"); NY=$(python3 -c "print(int($PY+$DY))")
  $AB mouse move $NX $NY >/dev/null
  PX=$NX; PY=$NY
done
sleep 0.15
PREV=$($AB eval "(() => {
  const z = document.querySelector('.annotation-layer .ann[style*=\"z-index: 999\"]');
  if (!z) return JSON.stringify({p:'none'});
  const pl = z.querySelector('polyline');
  return JSON.stringify({ p: 'polyline', n: pl ? pl.getAttribute('points').split(' ').length : 0,
    pts: pl ? pl.getAttribute('points') : '', left: z.style.left, top: z.style.top,
    sw: pl ? pl.getAttribute('stroke-width') : '', op: pl ? pl.getAttribute('stroke-opacity') : '' });
})()")
echo "pen preview: $PREV"
[ "$(j "$PREV" "['p']")" = "polyline" ] && ok "MID-DRAG: live ink polyline rendered" || bad "MID-DRAG ink (got: $PREV)"
NPts=$(j "$PREV" "['n']")
[ "${NPts:-0}" -ge 5 ] && ok "ink grows with pointer moves ($NPts points)" || bad "ink growth ($NPts points)"
$AB screenshot download/pen-live-preview.png >/dev/null && ok "screenshot pen-live-preview.png"

# commit must be seamless: same geometry, preview element gone
$AB mouse up left >/dev/null
sleep 0.2
COMM=$($AB eval "(() => {
  const z = document.querySelector('.annotation-layer .ann[style*=\"z-index: 999\"]');
  const pl = document.querySelector('.annotation-layer .ann svg polyline');
  const anns = window.__pdfedit.store.getSnapshot().annotations;
  return JSON.stringify({ previewGone: !z, committed: pl ? pl.getAttribute('points') : '',
    left: pl ? pl.closest('.ann').style.left : '', n: anns.length, type: anns[0]?.type });
})()")
[ "$(j "$COMM" "['previewGone']")" = "True" ] && ok "preview removed after release" || bad "preview removed"
[ "$(j "$COMM" "['type']")" = "draw" ] && ok "stroke committed to store" || bad "stroke committed"
PP=$(j "$PREV" "['pts']"); CP=$(j "$COMM" "['committed']")
python3 -c "
import sys
pp = sys.argv[1].split(); cp = sys.argv[2].split()
ok = len(pp) == len(cp) and len(pp) > 0 and all(
    abs(float(a.split(',')[0]) - float(b.split(',')[0])) < 0.6 and
    abs(float(a.split(',')[1]) - float(b.split(',')[1])) < 0.6 for a, b in zip(pp, cp))
print('PASS: commit seamless, geometry identical' if ok else 'FAIL: commit jump')
sys.exit(0 if ok else 1)
" "$PP" "$CP" && PASS=$((PASS+1)) || { echo 'FAIL: commit jump'; FAIL=$((FAIL+1)); }

# ================= HIGHLIGHT: translucent live ink =================
$AB find role button click --name "Highlight" >/dev/null
sleep 0.3
HX=$(python3 -c "print(int($RX+150))"); HY=$(python3 -c "print(int($RY+300))")
$AB mouse move $HX $HY >/dev/null
$AB mouse down left >/dev/null
for D in "45 5" "45 -5" "45 5"; do
  DX=${D% *}; DY=${D#* }
  HX=$(python3 -c "print(int($HX+$DX))"); HY=$(python3 -c "print(int($HY+$DY))")
  $AB mouse move $HX $HY >/dev/null
done
sleep 0.15
HLP=$($AB eval "(() => {
  const z = document.querySelector('.annotation-layer .ann[style*=\"z-index: 999\"]');
  const pl = z?.querySelector('polyline');
  const svg = z?.querySelector('svg');
  return JSON.stringify({ op: pl?.getAttribute('stroke-opacity'), blend: svg ? getComputedStyle(svg).mixBlendMode : 'none',
    n: pl ? pl.getAttribute('points').split(' ').length : 0 });
})()")
echo "highlight preview: $HLP"
[ "$(j "$HLP" "['op']")" = "0.4" ] && ok "highlight live ink at 0.4 opacity" || bad "highlight opacity"
[ "$(j "$HLP" "['blend']")" = "multiply" ] && ok "highlight blend mode multiply" || bad "highlight blend"
$AB screenshot download/highlight-live-preview.png >/dev/null
$AB mouse up left >/dev/null
sleep 0.2
HC=$($AB eval "(() => { const a = window.__pdfedit.store.getSnapshot().annotations; return JSON.stringify({ n: a.length, tool: a[a.length-1]?.tool }); })()")
[ "$(j "$HC" "['tool']")" = "highlight" ] && ok "highlight stroke committed" || bad "highlight committed"

# ================= TAIL: release point captured (synthetic, skips final move) ===
$AB find role button click --name "Pen" >/dev/null; sleep 0.2
BEFORE=$($AB eval "window.__pdfedit.store.getSnapshot().annotations.length" | tr -d '\"')
$AB eval "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const opts = (x, y) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: x, clientY: y });
  layer.dispatchEvent(new PointerEvent('pointerdown', opts(r.left + 40, r.top + 400)));
  layer.dispatchEvent(new PointerEvent('pointermove', opts(r.left + 90, r.top + 430)));
  // release 60px past the last move — pointerup handler must capture the tail
  layer.dispatchEvent(new PointerEvent('pointerup',   opts(r.left + 150, r.top + 450)));
  return 'sent';
})()" >/dev/null
sleep 0.2
AFTER=$($AB eval "(() => { const a = window.__pdfedit.store.getSnapshot().annotations; const d = a[a.length-1]; return JSON.stringify({ n: a.length, last: d?.points?.[d.points.length-1] }); })()")
echo "tail: $AFTER"
python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
p = d['last']
ok = d['n'] == int(sys.argv[2]) + 1 and abs(p['x'] - 150) < 1.5 and abs(p['y'] - 450) < 1.5
print('PASS: tail flush keeps release point' if ok else 'FAIL: tail point wrong: %s (n=%s)' % (p, d['n']))
sys.exit(0 if ok else 1)
" "$AFTER" "$BEFORE" && PASS=$((PASS+1)) || { echo 'FAIL: tail flush'; FAIL=$((FAIL+1)); }

# ================= REGRESSION: whiteout live preview still works ========
$AB find text "Whiteout" click >/dev/null 2>&1 || $AB eval "window.__pdfedit.store.setTool('whiteout')" >/dev/null
sleep 0.2
$AB eval "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const opts = (x, y) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: x, clientY: y });
  layer.dispatchEvent(new PointerEvent('pointerdown', opts(r.left + 60, r.top + 480)));
  layer.dispatchEvent(new PointerEvent('pointermove', opts(r.left + 200, r.top + 540)));
  return 'sent';
})()" >/dev/null
sleep 0.15
WO=$($AB eval "(() => { const z = document.querySelector('.annotation-layer .ann[style*=\"z-index: 999\"]'); return JSON.stringify({ w: !!z?.querySelector('.ann-whiteout') }); })()")
[ "$(j "$WO" "['w']")" = "True" ] && ok "whiteout live preview intact" || bad "whiteout preview"
$AB eval "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  layer.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 9, clientX: r.left + 200, clientY: r.top + 540 }));
  return 'sent';
})()" >/dev/null

# ================= housekeeping =================
ERRS=$($AB errors 2>/dev/null | tail -n +2 | grep -c . || true)
[ "${ERRS:-0}" -eq 0 ] && ok "0 page errors" || bad "$ERRS page errors"
CON=$($AB console 2>/dev/null | grep -iE "error|warn" | grep -vc "DevTools" || true)
[ "${CON:-0}" -eq 0 ] && ok "0 console errors/warnings" || bad "$CON console issues"

$AB screenshot --full download/draw-tools-final.png >/dev/null
echo ""
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
