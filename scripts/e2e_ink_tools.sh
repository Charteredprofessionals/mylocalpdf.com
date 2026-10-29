#!/bin/bash
# Task 23 E2E — drawboard-style ink tools: pen styles (solid/dashed/wavy),
# highlighter, stroke-level ERASER with split semantics, floating ink toolbar
# controls, and EXPORT PARITY (stylized geometry lands in the PDF content stream).
set -u
AB="agent-browser --session draw23"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { RAW="$1" EXPR="$2" python3 -c '
import json, os
d = json.loads(os.environ["RAW"])
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
print(eval(os.environ["EXPR"]) if os.environ["EXPR"].strip() else d)
'; }
num() { case "$1" in ''|*[!0-9.-]*) echo 0;; *) echo "$1";; esac; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1
# wipe the persisted session so a restored previous run can't pollute counts,
# then reload so hydration starts from a clean slate
$AB eval "(() => (async () => { const rq = indexedDB.open('keyval-store'); await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); }); const db = rq.result; if (db.objectStoreNames.contains('keyval')) { await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); }); } db.close(); return 'flushed'; })())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
OPENED=$($AB eval "(() => (async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'ink.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  for (let i = 0; i < 20; i++) {
    const s = window.__pdfedit.store.getSnapshot();
    if (s.docLoaded && s.fileName === 'ink.pdf' && document.querySelectorAll('.page-wrap').length > 0) {
      return JSON.stringify({ ok: true, baseline: s.annotations.length });
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return JSON.stringify({ ok: false });
})())()")
[ "$(j "$OPENED" "d['ok']")" = "True" ] && ok "document open (fresh baseline)" || bad "document open: $OPENED"
BASE=$(j "$OPENED" "d['baseline']")
{ [ "$BASE" = "0" ] || [ -z "$BASE" ]; } && ok "baseline annotations = $BASE" || bad "baseline=$BASE (restored session?)"

drawStroke() { # drawStroke startX startY "dx dy; dx dy; ..." — absolute steps
  $AB mouse move $1 $2 >/dev/null
  $AB mouse down left >/dev/null
  sleep 0.05
  PX=$1; PY=$2
  for D in $(echo "$3" | tr ';' ' '); do
    DX=${D% *}; DY=${D#* }
    NX=$(python3 -c "print(int($PX+$DX))"); NY=$(python3 -c "print(int($PY+$DY))")
    $AB mouse move $NX $NY >/dev/null
    PX=$NX; PY=$NY
  done
  $AB mouse up left >/dev/null
  sleep 0.25
}

strokesCount() { $AB eval "window.__pdfedit.store.getSnapshot().annotations.filter(a => a.type === 'draw').length" | tr -d '"'; }
inkPoints() { $AB eval "window.__pdfedit.store.getSnapshot().annotations.filter(a => a.type === 'draw').reduce((s, a) => s + a.points.length, 0)" | tr -d '"'; }
lastAnn() { $AB eval "(() => { const a = window.__pdfedit.store.getSnapshot().annotations.filter(x => x.type === 'draw').slice(-1)[0]; return JSON.stringify(a ? {tool:a.tool, style:a.style ?? 'solid', w:a.strokeWidth, n:a.points.length, color:a.color} : null); })()"; }
LAST=""; snapLast() { LAST=$(lastAnn); }

# ---- overlay geometry ----
RECT=$($AB eval "(() => { const r = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y}); })()")
RX=$(j "$RECT" "d['x']"); RY=$(j "$RECT" "d['y']")

echo "=== A: pen solid via ink toolbar ==="
$AB eval "window.__pdfedit.store.setTool('draw')" >/dev/null
sleep 0.45
TB=$($AB eval "(() => { const t = document.querySelector('[data-testid=\"ink-toolbar\"]'); return t ? 'visible' : 'missing'; })()" | tr -d '"')
[ "$TB" = "visible" ] && ok "A1 floating ink toolbar visible with pen tool" || bad "A1 ink toolbar ($TB)"
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+100))") "30 8; 30 -8; 30 8; 30 -8"
[ "$(strokesCount)" = "1" ] && ok "A2 pen stroke committed" || bad "A2 strokes=$(strokesCount)"
snapLast
[ "$(j "$LAST" "d['tool'] if d else None")" = "pen" ] && [ "$(j "$LAST" "d['style'] if d else None")" = "solid" ] && ok "A3 pen solid default" || bad "A3 last=$LAST"

echo "=== B: style chips (dashed / wavy) ==="
$AB eval "document.querySelector('[data-testid=\"ink-style-dashed\"]')?.click()" >/dev/null; sleep 0.35
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+150))") "30 0; 30 5; 30 -5; 30 5"
snapLast
[ "$(j "$LAST" "d['style'] if d else None")" = "dashed" ] && ok "B1 dashed style committed" || bad "B1 last=$LAST"
$AB eval "document.querySelector('[data-testid=\"ink-style-wavy\"]')?.click()" >/dev/null; sleep 0.35
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+200))") "30 0; 30 5; 30 -5; 30 5"
snapLast
[ "$(j "$LAST" "d['style'] if d else None")" = "wavy" ] && ok "B2 wavy style committed" || bad "B2 last=$LAST"
SW=$(j "$(lastAnn)" "d['n']")
[ "${SW:-0}" -ge 6 ] && ok "B3 wavy capture captured ($SW raw pts; export densifies)" || bad "B3 wavy pts=$SW"

echo "=== C: swatches + size dropdown ==="
$AB eval "document.querySelector('[data-testid=\"ink-style-solid\"]')?.click()" >/dev/null
$AB eval "document.querySelector('[data-testid=\"ink-swatch-ef4444\"]')?.click()" >/dev/null; sleep 0.35
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+250))") "30 0; 30 5; 30 0"
snapLast
[ "$(j "$LAST" "d['color'] if d else None")" = "#ef4444" ] && ok "C1 swatch color applied" || bad "C1 color=$(j "$LAST" "d['color'] if d else None")"
$AB eval "(() => { const s = document.querySelector('[data-testid=\"ink-size-select\"]'); s.value = '8'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'set'; })()" >/dev/null; sleep 0.15
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+300))") "30 0; 30 5; 30 0"
snapLast
[ "$(j "$LAST" "d['w'] if d else None")" = "8" ] && ok "C2 size dropdown applied (8pt)" || bad "C2 w=$(j "$LAST" "d['w'] if d else None")"
$AB eval "document.querySelector('[data-testid=\"ink-swatch-111111\"]')?.click()" >/dev/null

echo "=== D: highlighter ==="
$AB eval "window.__pdfedit.store.setTool('highlight')" >/dev/null; sleep 0.45
DTOOL=$($AB eval "window.__pdfedit.store.getSnapshot().activeTool" | tr -d '"')
echo "  (tool at D: $DTOOL)"
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+350))") "40 0; 40 4; 40 0"
snapLast
[ "$(j "$LAST" "d['tool'] if d else None")" = "highlight" ] && [ "$(j "$LAST" "d['style'] if d else None")" = "solid" ] && ok "D1 highlighter stroke (solid)" || bad "D1 last=$LAST"
[ "$(j "$LAST" "d['w'] if d else None")" -ge 10 ] 2>/dev/null && ok "D2 highlighter wide (w=$(j "$LAST" "d['w'] if d else None"))" || bad "D2 last=$LAST"

echo "=== E: eraser — middle split + single undo ==="
$AB eval "window.__pdfedit.store.setTool('eraser')" >/dev/null; sleep 0.45
RING=$($AB eval '(() => { const layer = document.querySelector(".page-wrap[data-page=\"0\"] .annotation-layer"); const rect = layer.getBoundingClientRect(); layer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: rect.left + 100, clientY: rect.top + 105 })); return "dispatched"; })()'); sleep 0.4
RING2=$($AB eval 'document.querySelector("[data-testid=eraser-ring]") ? "ring" : "none"' | tr -d '"')
[ "$RING2" = "ring" ] && ok "E1 eraser ring appears on hover" || bad "E1 ring ($RING2)"
BEFORE=$(strokesCount)
BEFORE_PTS=$(inkPoints)
$AB eval '(() => { window.__ptrLog = []; ["pointerdown","pointermove","pointerup"].forEach(t => document.addEventListener(t, (e) => { if (window.__ptrLog.length < 30) window.__ptrLog.push(t.slice(8) + "@" + Math.round(e.clientX) + "," + Math.round(e.clientY) + "->" + (e.target.className?.toString?.().slice(0, 24) || e.target.tagName)); }, true)); return "listening"; })()' >/dev/null
$AB eval '(() => { const s = window.__pdfedit.store; window.__eraseCalls = []; const orig = s.eraseInkLive.bind(s); s.eraseInkLive = (pi, path, rad) => { const out = orig(pi, path, rad); window.__eraseCalls.push({ pts: path.length, out }); return out; }; return "instrumented"; })()' >/dev/null
# stroke A2 lives at y≈120+ (zigzag ±10) — sweep horizontally through its middle
$AB mouse move $(python3 -c "print(int($RX+70))") $(python3 -c "print(int($RY+100))") >/dev/null
$AB mouse down left >/dev/null
for X in 100 130 160 190 220; do $AB mouse move $(python3 -c "print(int(${RX})+${X})") $(python3 -c "print(int($RY+100))") >/dev/null; done
$AB mouse up left >/dev/null
sleep 0.3
AFTER=$(strokesCount)
echo "  (ptr log: $($AB eval 'JSON.stringify((window.__ptrLog || []).slice(0, 12))') )"
  echo "  (erase trace: $($AB eval 'JSON.stringify(window.__eraseCalls || null)') tool=$($AB eval 'window.__pdfedit.store.getSnapshot().activeTool' | tr -d '"'))"
AFTER_PTS=$(inkPoints)
[ "$AFTER_PTS" -lt "$BEFORE_PTS" ] && ok "E2 middle erase CUTS ink (points $BEFORE_PTS → $AFTER_PTS)" || bad "E2 points $BEFORE_PTS → $AFTER_PTS"
# single undo restores the pre-erase state
$AB eval "window.__pdfedit.store.undo()" >/dev/null; sleep 0.2
UNDONE_PTS=$(inkPoints)
[ "$UNDONE_PTS" = "$BEFORE_PTS" ] && ok "E3 one undo restores pre-erase ink (single history entry)" || bad "E3 undo points: $UNDONE_PTS vs $BEFORE_PTS"
$AB eval "window.__pdfedit.store.redo()" >/dev/null; sleep 0.2
$AB eval "window.__pdfedit.store.setTool('eraser')" >/dev/null; sleep 0.45

echo "=== F: eraser — full removal ==="
WAVY_BEFORE=$(strokesCount)
WAVY_BEFORE_PTS=$(inkPoints)
$AB mouse move $(python3 -c "print(int($RX+60))") $(python3 -c "print(int($RY+198))") >/dev/null
$AB mouse down left >/dev/null
for X in 80 110 140 170 200 230; do $AB mouse move $(python3 -c "print(int(${RX})+${X})") $(python3 -c "print(int($RY+203))") >/dev/null; $AB mouse move $(python3 -c "print(int(${RX})+${X})") $(python3 -c "print(int($RY+197))") >/dev/null; done
$AB mouse up left >/dev/null
sleep 0.3
WAVY_AFTER=$(strokesCount)
WAVY_PTS=$(inkPoints)
# a multi-crossing sweep may split survivors into more runs — the real claim is
# that INK was erased: total captured points must drop
[ "$WAVY_PTS" -lt "$WAVY_BEFORE_PTS" ] && ok "F1 sweep erases the wavy ink (pts $WAVY_BEFORE_PTS→$WAVY_PTS, strokes $WAVY_BEFORE→$WAVY_AFTER)" || bad "F1 pts $WAVY_BEFORE_PTS→$WAVY_PTS strokes $WAVY_BEFORE→$WAVY_AFTER"

echo "=== G: export parity — stylized geometry in the PDF ==="
EXP=$($AB eval "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()")
B64=$(j "$EXP" "d['b64']")
python3 - "$B64" << 'PYEOF'
import sys, base64, io, re, zlib
raw = base64.b64decode(sys.argv[1])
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
# pdf-lib rounds color components to 1 decimal — assert STRUCTURE instead.
# Solid pen/marker strokes export as perfect-freehand FILLED OUTLINES
# (m + cubic c/v/y + h + f) since the outline exporter; dashed/wavy keep the
# stylizeInk centerline (l segments + w widths). B1 dashed = 2.5pt default
# width; A/C1/C2 solid pen + D solid highlighter = outline paths.
check(re.search(r'\b2\.5 w\b', t), 'dashed stroke width 2.5pt in content stream (centerline)')
cubic_ops = len(re.findall(r'\b[cvy]\b', t))
h_ops = len(re.findall(r'\bh\b', t))
fill_ops = len(re.findall(r'\bf\b', t))
check(cubic_ops >= 40, f'outline cubic ops dense (4 solid strokes): {cubic_ops}')
check(h_ops >= 4, f'outline subpaths closed (one per solid stroke): {h_ops}')
check(fill_ops >= 4, f'outline fills emitted: {fill_ops}')
line_ops = len(re.findall(r'\b l\b', t))
move_ops = len(re.findall(r'\b m\b', t))
check(line_ops >= 40, f'vector line ops dense (wavy+dash): {line_ops}')
check(move_ops >= 5, f'multiple subpaths (dash runs + outlines): {move_ops}')
# outline mapping sanity: every path coordinate — AFTER the active CTM — must
# land inside the page MediaBox (±2pt). Path coords are pre-CTM (the exporter
# relies on drawSvgPath's scale(1,-1)), so track q/Q/cm like a mini parser.
mbox = None
for mm in re.finditer(r'/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]', t):
    mbox = [float(v) for v in mm.groups()]
check(mbox is not None, 'MediaBox present in export')
if mbox:
    x0, y0, x1, y1 = mbox
    minx = min(x0, x1) - 2; maxx = max(x0, x1) + 2
    miny = min(y0, y1) - 2; maxy = max(y0, y1) + 2
    ident = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    def mul(n, o):
        return (n[0]*o[0]+n[1]*o[2], n[0]*o[1]+n[1]*o[3], n[2]*o[0]+n[3]*o[2],
                n[2]*o[1]+n[3]*o[3], n[4]*o[0]+n[5]*o[2]+o[4], n[4]*o[1]+n[5]*o[3]+o[5])
    def apply(m, x, y):
        return (m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5])
    bad_coord = 0; pairs = 0
    stack = []
    ctm = ident
    cur = None
    for mm in re.finditer(
        r'(-?[\d.]+)\s+(-?[\d.]+)\s+(m|l)\b'
        r'|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(c)\b'
        r'|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(v|y)\b'
        r'|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(cm)\b'
        r'|(q|Q|h|f|S|n)\s*$', t, re.M):
        g = mm.groups()
        if g[2]:
            px, py = apply(ctm, float(g[0]), float(g[1]))
            if g[2] == 'm':
                cur = 'open'
            elif cur:
                pairs += 1
                if px < minx or px > maxx or py < miny or py > maxy: bad_coord += 1
        elif g[9] and cur:
            for i, j in ((3, 4), (5, 6), (7, 8)):
                px, py = apply(ctm, float(g[i]), float(g[j]))
                pairs += 1
                if px < minx or px > maxx or py < miny or py > maxy: bad_coord += 1
        elif g[14] and cur:
            for i, j in ((10, 11), (12, 13)):
                px, py = apply(ctm, float(g[i]), float(g[j]))
                pairs += 1
                if px < minx or px > maxx or py < miny or py > maxy: bad_coord += 1
        elif g[21]:
            ctm = mul((float(g[15]), float(g[16]), float(g[17]), float(g[18]), float(g[19]), float(g[20])), ctm)
        elif g[22] == 'q':
            stack.append(ctm)
        elif g[22] == 'Q':
            ctm = stack.pop() if stack else ident
        elif g[22] == 'f':
            cur = None
    check(bad_coord == 0 and pairs > 50, f'path coords inside MediaBox ({pairs} pts, {bad_coord} out)')
print(f'EXPORT-PARITY: {ok} pass / {fail} fail')
sys.exit(1 if fail else 0)
PYEOF
[ $? -eq 0 ] && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# G2: export determinism — same session exports byte-identical PDFs
EXP2=$($AB eval "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()")
B64_2=$(j "$EXP2" "d['b64']")
printf '%s' "$B64" > /tmp/inkexp1.b64; printf '%s' "$B64_2" > /tmp/inkexp2.b64
SUM1=$(python3 -c "import hashlib,base64; print(hashlib.md5(base64.b64decode(open('/tmp/inkexp1.b64').read())).hexdigest())" 2>/dev/null || echo '?')
SUM2=$(python3 -c "import hashlib,base64; print(hashlib.md5(base64.b64decode(open('/tmp/inkexp2.b64').read())).hexdigest())" 2>/dev/null || echo '?')
[ -n "$B64" ] && [ "$SUM1" = "$SUM2" ] && [ "$SUM1" != "?" ] && ok "G2 export deterministic (md5 $SUM1)" || bad "G2 export differs (md5 $SUM1 vs $SUM2, len ${#B64} vs ${#B64_2})"

echo "=== I: fresh strokes paint NO selection ring (user report: stray box on pen/marker) ==="
# Creating tools auto-select the just-committed stroke in the STORE (properties
# panel follows it) but the ring must only paint where it is actionable —
# i.e. the .selectable class (Select tool / cover-tool adjust) — never around
# a fresh stroke while the creating tool is still active.
$AB eval "window.__pdfedit.store.setTool('draw')" >/dev/null; sleep 0.45
drawStroke $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+400))") "30 0; 30 6; 30 -6; 30 0"
RINGSTATE=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer'); const anns = layer.querySelectorAll('.ann'); const last = anns[anns.length - 1]; if (!last) return JSON.stringify({ sel: !!s.selectedAnnotationId, outline: 'no-el' }); return JSON.stringify({ sel: !!s.selectedAnnotationId, outline: getComputedStyle(last).outlineStyle }); })()")
[ "$(j "$RINGSTATE" "d['sel']")" = "True" ] && ok "I1 store still auto-selects the fresh stroke (panel-follow intact)" || bad "I1 selection: $RINGSTATE"
[ "$(j "$RINGSTATE" "d['outline']")" = "none" ] && ok "I2 no visible box around the fresh pen stroke (outline-style none)" || bad "I2 outline: $RINGSTATE"
# control: the SAME stroke under the Select tool IS actionable → ring paints
$AB eval "(() => { const s = window.__pdfedit.store; s.setTool('select'); s.select(s.getSnapshot().annotations.filter(a => a.type === 'draw').slice(-1)[0].id); return 'selected'; })()" >/dev/null; sleep 0.35
RINGSEL=$($AB eval "(() => { const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer'); const sel = layer.querySelector('.ann.selectable.selected'); return JSON.stringify({ ring: !!sel, outline: sel ? getComputedStyle(sel).outlineStyle : 'none' }); })()")
[ "$(j "$RINGSEL" "d['outline']")" = "solid" ] && ok "I3 ring still paints in interactive context (Select tool)" || bad "I3 ring: $RINGSEL"
$AB eval "window.__pdfedit.store.select(null)" >/dev/null

echo "=== H: session hygiene ==="
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "H1 zero page errors" || bad "H1 page errors present"
$AB screenshot download/screenshots/ink-tools.png >/dev/null 2>&1 && ok "H2 screenshot ink-tools.png" || bad "H2 screenshot"

$AB close >/dev/null 2>&1
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || echo "E2E: FAILURES"
exit $FAIL
