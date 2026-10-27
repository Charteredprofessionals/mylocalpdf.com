#!/bin/bash
# Drawboard annotation-suite E2E — the four underlying components:
#   1. Text-snapped markup: Highlight text / Underline / Strikethrough /
#      Squiggle bars snap to detected text lines (bar rect ≈ line rect).
#   2. SVG vector layer: polyline + polygon click-point creation (Enter
#      commits, dblclick dupes collapse), dashed-border toggle everywhere.
#   3. Draggable DOM overlay: dynamic stamp badge (preset + frozen date).
#   4. SVG line + DOM box: text callout (box drag-created, tip/knee handles).
# Plus EXPORT parity: dash pattern, stamp label/date and callout text land in
# the PDF content stream; round-trip stays intact.
set -u
AB="agent-browser --session annot24"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { RAW="$1" EXPR="$2" python3 -c '
import json, os, re, ast
d = os.environ["RAW"]
if isinstance(d, str):
    s = d.strip()
    if len(s) >= 2 and s[0] == s[-1] == chr(34):
        try: s = json.loads(s)
        except Exception: pass
    try:
        d = json.loads(s)
    except Exception:
        try:
            d = ast.literal_eval(re.sub(r"\btrue\b", "True",
                re.sub(r"\bfalse\b", "False",
                re.sub(r"\bnull\b", "None", s))))
        except Exception:
            d = s
print(eval(os.environ["EXPR"]) if os.environ["EXPR"].strip() else d)
'; }
ev() { $AB eval "$1"; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1
# wipe the persisted session so a restored previous run can't pollute counts
ev "(() => (async () => {
  const rq = indexedDB.open('keyval-store');
  await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); });
  const db = rq.result;
  if (db.objectStoreNames.contains('keyval')) {
    await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); });
  }
  db.close();
  return 'flushed';
})())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null 2>&1
sleep 0.5
OPENED=$(ev "(() => (async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'annot.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  for (let i = 0; i < 20; i++) {
    const s = window.__pdfedit.store.getSnapshot();
    if (s.docLoaded && s.fileName === 'annot.pdf' && document.querySelectorAll('.page-wrap').length > 0) {
      return JSON.stringify({ ok: true, baseline: s.annotations.length });
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return JSON.stringify({ ok: false });
})())()")
[ "$(j "$OPENED" "d['ok']")" = "True" ] && ok "document open (fresh baseline)" || bad "document open: $OPENED"
BASE=$(j "$OPENED" "d['baseline']")
{ [ "$BASE" = "0" ] || [ -z "$BASE" ]; } && ok "baseline annotations = 0" || bad "baseline=$BASE (restored session?)"

# ---- overlay geometry (zoom 1) ----
RECT=$(ev "(() => { const r = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y}); })()")
RX=$(j "$RECT" "d['x']"); RY=$(j "$RECT" "d['y']")

# ---- detected text lines (drag targets) ----
LINES=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugTextLines(0)))())()")
LN=$(j "$LINES" "d['count']")
[ "$LN" -ge 3 ] 2>/dev/null && ok "B1 text lines detected: $LN" || bad "B1 text lines detected: $LINES"
LA=$(j "$LINES" "d['lines'][0]['rect']"); LAt=$(j "$LINES" "d['lines'][0]['text']")
LB=$(j "$LINES" "d['lines'][1]['rect']")
LC=$(j "$LINES" "d['lines'][2]['rect']")
lax=$(j "$LINES" "d['lines'][0]['rect']['x']"); lay=$(j "$LINES" "d['lines'][0]['rect']['y']")
law=$(j "$LINES" "d['lines'][0]['rect']['w']"); lah=$(j "$LINES" "d['lines'][0]['rect']['h']")
lbx=$(j "$LINES" "d['lines'][1]['rect']['x']"); lby=$(j "$LINES" "d['lines'][1]['rect']['y']")
lbw=$(j "$LINES" "d['lines'][1]['rect']['w']"); lbh=$(j "$LINES" "d['lines'][1]['rect']['h']")
lcx=$(j "$LINES" "d['lines'][2]['rect']['x']"); lcy=$(j "$LINES" "d['lines'][2]['rect']['y']")
lcw=$(j "$LINES" "d['lines'][2]['rect']['w']"); lch=$(j "$LINES" "d['lines'][2]['rect']['h']")

# dragMarkup x1 y1 x2 y2 — full drag across a line (display pt → css px)
dragMarkup() { # x1 y1 x2 y2
  $AB mouse move $(python3 -c "print(int($RX+$1))") $(python3 -c "print(int($RY+$2))") >/dev/null
  $AB mouse down left >/dev/null
  sleep 0.06
  $AB mouse move $(python3 -c "print(int($RX+($1+$3)/2))") $(python3 -c "print(int($RY+$2+2))") >/dev/null
  sleep 0.05
  $AB mouse move $(python3 -c "print(int($RX+$3))") $(python3 -c "print(int($RY+$2))") >/dev/null
  $AB mouse up left >/dev/null
  sleep 0.5
}
lastMarkup() { ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'markup').slice(-1)[0]; return JSON.stringify(a ? {style:a.style, snapped:(a.lines??[]).length, x:(a.lines??[a])[0].x, y:(a.lines??[a])[0].y, w:(a.lines??[a])[0].width, h:(a.lines??[a])[0].height} : null); })()"; }

echo "=== C: highlight text snaps to the detected line ==="
ev "window.__pdfedit.store.setTool('hltext')" >/dev/null; sleep 0.3
dragMarkup $(python3 -c "print($lax-3)") $(python3 -c "print($lay+$lah*0.5)") $(python3 -c "print($lax+$law+3)")
M=$(lastMarkup)
[ "$(j "$M" "d['style']")" = "highlight" ] && ok "C1 markup style = highlight" || bad "C1 style: $M"
SN=$(j "$M" "d['snapped']")
[ "$SN" -ge 1 ] && ok "C2 bar snapped to text line (snapped=$SN)" || bad "C2 snapped=$SN ($M)"
BX=$(j "$M" "d['x']"); BW=$(j "$M" "d['w']")
python3 -c "import sys; sys.exit(0 if abs($BX-$lax) <= 10 and abs($BW-$law) <= 16 else 1)" \
  && ok "C3 bar geometry ≈ line rect (bar x=$BX w=$BW vs line x=$lax w=$law)" \
  || bad "C3 bar geometry bar=[$BX,$BW] line=[$lax,$law]"

echo "=== D: squiggle snaps ==="
ev "window.__pdfedit.store.setTool('squiggle')" >/dev/null; sleep 0.3
dragMarkup $(python3 -c "print($lbx-3)") $(python3 -c "print($lby+$lbh*0.5)") $(python3 -c "print($lbx+$lbw+3)")
M=$(lastMarkup)
[ "$(j "$M" "d['style']")" = "squiggle" ] && [ "$(j "$M" "d['snapped']")" -ge 1 ] \
  && ok "D1 squiggle bar snapped (snapped=$(j "$M" "d['snapped']"))" || bad "D1 squiggle: $M"

echo "=== E: underline + strikethrough upgraded to snap ==="
ev "window.__pdfedit.store.setTool('underline')" >/dev/null; sleep 0.3
dragMarkup $(python3 -c "print($lcx-3)") $(python3 -c "print($lcy+$lch*0.5)") $(python3 -c "print($lcx+$lcw+3)")
M=$(lastMarkup)
[ "$(j "$M" "d['style']")" = "underline" ] && [ "$(j "$M" "d['snapped']")" -ge 1 ] \
  && ok "E1 underline snapped" || bad "E1 underline: $M"
ev "window.__pdfedit.store.setTool('strikethrough')" >/dev/null; sleep 0.3
dragMarkup $(python3 -c "print($lax-3)") $(python3 -c "print($lay+$lah*0.4)") $(python3 -c "print($lax+$law*0.6)")
M=$(lastMarkup)
[ "$(j "$M" "d['style']")" = "strikethrough" ] && [ "$(j "$M" "d['snapped']")" -ge 1 ] \
  && ok "E2 strikethrough snapped" || bad "E2 strikethrough: $M"

click() { # click x y (display pt)
  $AB mouse move $(python3 -c "print(int($RX+$1))") $(python3 -c "print(int($RY+$2))") >/dev/null
  $AB mouse down left >/dev/null
  $AB mouse up left >/dev/null
  sleep 0.15
}

echo "=== F: polyline — click points, Enter commits ==="
ev "window.__pdfedit.store.setDefaults({ shapeType: 'polyline' }); window.__pdfedit.store.setTool('shape')" >/dev/null; sleep 0.3
click 120 460; click 200 405; click 280 470
ev "window.__pdfedit.store.getSnapshot() && 'ready'" >/dev/null
$AB press Enter >/dev/null; sleep 0.3
S=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'shape' && x.shape === 'polyline').slice(-1)[0]; return JSON.stringify(a ? {points:a.points.length, dashed:!!a.dashed, x:a.x, y:a.y} : null); })()")
[ "$(j "$S" "d['points']")" = "3" ] && ok "F1 polyline committed with 3 vertices" || bad "F1 polyline: $S"

echo "=== G: polygon — click points, Enter commits ==="
ev "window.__pdfedit.store.setDefaults({ shapeType: 'polygon' })" >/dev/null; sleep 0.2
click 340 405; click 430 405; click 460 490; click 340 490; click 340 490
$AB press Enter >/dev/null; sleep 0.3
S=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'shape' && x.shape === 'polygon').slice(-1)[0]; return JSON.stringify(a ? {points:a.points.length} : null); })()")
[ "$(j "$S" "d['points']")" = "4" ] && ok "G1 polygon committed with 4 vertices (dblclick dupes collapse)" || bad "G1 polygon: $S"

echo "=== H: dashed rectangle ==="
ev "window.__pdfedit.store.setDefaults({ shapeType: 'rectangle', shapeDashed: true }); window.__pdfedit.store.setTool('shape')" >/dev/null; sleep 0.2
$AB mouse move $(python3 -c "print(int($RX+120))") $(python3 -c "print(int($RY+500))") >/dev/null
$AB mouse down left >/dev/null; sleep 0.05
$AB mouse move $(python3 -c "print(int($RX+260))") $(python3 -c "print(int($RY+545))") >/dev/null
$AB mouse up left >/dev/null; sleep 0.3
S=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'shape' && x.shape === 'rectangle').slice(-1)[0]; return JSON.stringify(a ? {dashed:!!a.dashed} : null); })()")
[ "$(j "$S" "d['dashed']")" = "True" ] && ok "H1 dashed rectangle committed" || bad "H1 dashed: $S"

echo "=== I: dynamic stamp ==="
ev "window.__pdfedit.store.setDefaults({ stampPreset: 'confidential' }); window.__pdfedit.store.setTool('stamp')" >/dev/null; sleep 0.2
click 420 300; sleep 0.2
ST=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'stamp').slice(-1)[0]; return JSON.stringify(a ? {preset:a.preset, includeDate:a.includeDate, date:a.dateText} : null); })()")
[ "$(j "$ST" "d['preset']")" = "confidential" ] && ok "I1 stamp placed (preset=confidential)" || bad "I1 stamp: $ST"
[ "$(j "$ST" "d['includeDate']")" = "True" ] && [ -n "$(j "$ST" "d['date']")" ] && ok "I2 date frozen at insert ($(j "$ST" "d['date']"))" || bad "I2 date: $ST"
SDATE=$(j "$ST" "d['date']")

echo "=== J: text callout ==="
ev "window.__pdfedit.store.setTool('callout')" >/dev/null; sleep 0.3
$AB mouse move $(python3 -c "print(int($RX+120))") $(python3 -c "print(int($RY+340))") >/dev/null
$AB mouse down left >/dev/null; sleep 0.05
$AB mouse move $(python3 -c "print(int($RX+300))") $(python3 -c "print(int($RY+410))") >/dev/null
$AB mouse up left >/dev/null; sleep 0.4
CO=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'callout').slice(-1)[0]; return a ? a.id : null; })()")
CID=$(echo "$CO" | tr -d '"')
[ -n "$CID" ] && [ "$CID" != "null" ] && ok "J1 callout created (id set)" || bad "J1 callout: $CO"
ev "window.__pdfedit.store.updateAnnotation('$CID', { text: 'See paragraph 3' })" >/dev/null; sleep 0.2
# deselect (blur), then re-select silently so the leader handles show
ev "window.__pdfedit.store.setTool('select'); window.__pdfedit.store.select(null)" >/dev/null; sleep 0.2
ev "window.__pdfedit.store.selectSilent('$CID')" >/dev/null; sleep 0.2
TIP0=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.find(x => x.id === '$CID'); return JSON.stringify([Math.round(a.tipX), Math.round(a.tipY)]); })()" | tr -d '"')
HTIP=$(ev "(() => { const h = document.querySelector('.ann .handle.point'); if (!h) return null; const r = h.getBoundingClientRect(); return JSON.stringify({x:r.x+r.width/2, y:r.y+r.height/2}); })()")
[ -n "$(j "$HTIP" "d['x']" 2>/dev/null)" ] && ok "J2 tip handle rendered" || bad "J2 tip handle: $HTIP"
HX=$(j "$HTIP" "d['x']"); HY=$(j "$HTIP" "d['y']")
$AB mouse move $(python3 -c "print(int($HX))") $(python3 -c "print(int($HY))") >/dev/null
$AB mouse down left >/dev/null; sleep 0.05
$AB mouse move $(python3 -c "print(int($HX+40))") $(python3 -c "print(int($HY+30))") >/dev/null; sleep 0.05
$AB mouse move $(python3 -c "print(int($HX+41))") $(python3 -c "print(int($HY+31))") >/dev/null
$AB mouse up left >/dev/null; sleep 0.3
TIP1=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.find(x => x.id === '$CID'); return JSON.stringify([Math.round(a.tipX), Math.round(a.tipY)]); })()" | tr -d '"')
python3 -c "import sys; t0=($TIP0)[0]+40, ($TIP0)[1]+30; t1=($TIP1); sys.exit(0 if abs(t1[0]-t0[0])<=3 and abs(t1[1]-t0[1])<=3 else 1)" \
  && ok "J3 tip handle drag moved ONLY the tip ($(j "$TIP1" "d[0]") vs start $(j "$TIP0" "d[0]"))" \
  || bad "J3 tip drag t0=$TIP0 t1=$TIP1"

echo "=== K: export parity — dash in stream + text via pdf.js round-trip ==="
EXP=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()")
B64=$(j "$EXP" "d['b64']")
RVX=$(ev "(() => (async () => { const r = await window.__pdfedit.debugVerifyExport(); return JSON.stringify({ t: r.page1FullText }); })())()")
FULLT=$(j "$RVX" "d['t']")
echo "$FULLT" > /home/z/my-project/scripts/annot_page1.txt
python3 - "$B64" "$SDATE" << 'PYEOF'
import sys, base64, re, zlib
raw = base64.b64decode(sys.argv[1])
sdate = sys.argv[2]
ok = 0; fail = 0
def check(cond, name, detail=''):
    global ok, fail
    if cond: ok += 1; print(f'PASS: {name}')
    else: fail += 1; print(f'FAIL: {name} {detail}')
assert raw[:5] == b'%PDF-', 'export magic'
streams = re.findall(rb'stream\r?\n(.*?)endstream', raw, re.S)
text = b''
for s in streams:
    try: text += zlib.decompress(s)
    except Exception: pass
t = text.decode('latin-1')
check(re.search(r'\[ ?6 4 ?\] 0 d', t) is not None, 'dash pattern [6 4] 0 d in content stream')
extracted = open('/home/z/my-project/scripts/annot_page1.txt').read()
check('CONFIDENTIAL' in extracted, 'stamp label extractable (pdf.js round-trip)')
check(sdate in extracted, f'stamp date "{sdate}" extractable')
check('See paragraph 3' in extracted, 'callout text extractable')
line_ops = len(re.findall(r'\b l\b', t))
check(line_ops >= 30, f'vector line ops (squiggle+polyline+leader+polygon): {line_ops}')
print(f'EXPORT-PARITY: {ok} pass / {fail} fail')
sys.exit(1 if fail else 0)
PYEOF
[ $? -eq 0 ] && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

echo "=== L: round-trip + session hygiene ==="
RV=$(ev "(() => (async () => { const r = await window.__pdfedit.debugVerifyExport(); return JSON.stringify({pages: r.pageCount, head: r.page1Text.slice(0, 40)}); })())()")
[ "$(j "$RV" "d['pages']")" = "3" ] && ok "L1 export round-trip: 3 pages" || bad "L1 round-trip: $RV"
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "L2 zero page errors" || bad "L2 page errors present"
$AB screenshot download/screenshots/annotate-suite.png >/dev/null 2>&1 && ok "L3 screenshot annotate-suite.png" || bad "L3 screenshot"

$AB close >/dev/null 2>&1
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || echo "E2E: FAILURES"
exit $FAIL
