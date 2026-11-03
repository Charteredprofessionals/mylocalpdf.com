#!/bin/bash
# Task 50 E2E — Crop scope in the Edit workflow: drag-crop confirm bar offers
# "This page" (single page) vs "All pages"; only the targeted pages get a crop,
# and the export carries /CropBox on exactly those pages (pypdf round-trip).
set -u
AB="agent-browser --session crop50"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
print(d$2)
" "$1"; }
jb() { python3 -c "import json,sys; print(json.loads(sys.stdin.read()))"; }
ev() { $AB eval "$1"; }
goto_page() { # $1 = page index; single-page viewport renders one .page-wrap
  ev "window.__pdfedit.store.setCurrentPage($1)" >/dev/null
  $AB wait --fn "document.querySelector('.page-wrap[data-page=\"$1\"]')" >/dev/null
  sleep 0.6
}

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null

ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0
ev "window.__pdfedit.store.setSection('edit')" >/dev/null
sleep 0.3

# ---- F1: Crop tool activates from the Edit toolbar ----
ev "(() => { const b = [...document.querySelectorAll('.tool-btn')].find(x => x.textContent.trim().startsWith('Crop') && !x.textContent.includes('margins')); if (!b) return 'no-btn'; b.click(); return 'clicked'; })()" >/dev/null
sleep 0.3
TOOL=$(ev "window.__pdfedit.store.getSnapshot().activeTool" | jb)
[ "$TOOL" = "crop" ] && ok "F1 crop tool active from Edit toolbar" || bad "F1 activeTool=$TOOL"

# ---- helper: drag a rect on page N via real mouse events ----
# Captures the overlay rect + zoom, computes visible drag coords, stores
# geometry in window.__cropGeom for the expected-rect calculation.
drag_on_page() { # $1 = data-page index
  ev "(function(){
    const wrap = document.querySelector('.page-wrap[data-page=\"$1\"]');
    wrap.scrollIntoView({ block: 'center' });
    return 'scrolled';
  })()" >/dev/null
  sleep 0.5
  GEO=$(ev "(function(){
    const layer = document.querySelector('.page-wrap[data-page=\"$1\"] .annotation-layer');
    const r = layer.getBoundingClientRect();
    const zoom = window.__pdfedit.store.getSnapshot().zoom;
    const x1 = Math.round(r.left + r.width * 0.25), y1 = Math.round(Math.min(r.top + r.height * 0.30, window.innerHeight - 260));
    const x2 = Math.round(r.left + r.width * 0.75), y2 = Math.round(Math.min(r.top + r.height * 0.70, window.innerHeight - 60));
    window.__cropGeom = {
      left: r.left, top: r.top, zoom,
      exp: { x: (x1 - r.left) / zoom, y: (y1 - r.top) / zoom, w: (x2 - x1) / zoom, h: (y2 - y1) / zoom },
    };
    return JSON.stringify({ x1, y1, x2, y2 });
  })()")
  X1=$(j "$GEO" ".get('x1')"); Y1=$(j "$GEO" ".get('y1')")
  X2=$(j "$GEO" ".get('x2')"); Y2=$(j "$GEO" ".get('y2')")
  $AB mouse move "$X1" "$Y1" >/dev/null
  $AB mouse down left >/dev/null
  $AB mouse move "$X2" "$Y1" >/dev/null
  sleep 0.1
  $AB mouse move "$X2" "$Y2" >/dev/null
  sleep 0.1
  $AB mouse up left >/dev/null
  sleep 0.4
}

# ---- F2: drag on page 2 → pending confirm bar with This page / All pages / Cancel ----
goto_page 1
drag_on_page 1
BAR=$(ev "(() => { const bar = document.querySelector('.crop-confirm'); return JSON.stringify({ shown: !!bar, label: bar?.querySelector('.crop-confirm-label')?.textContent || '', buttons: bar ? [...bar.querySelectorAll('button')].map(b => b.textContent.trim()) : [] }); })()")
[ "$(j "$BAR" ".get('shown',False)")" = "True" ] && ok "F2 confirm bar appears after drag" || bad "F2 confirm bar ($BAR)"
BTNS="$BAR"
echo "$BTNS" | python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
b = d.get('buttons', [])
okk = len(b) == 3 and 'This page' in b and 'All pages' in b and 'Cancel' in b
print('PASS: F2b bar buttons This page / All pages / Cancel' if okk else 'FAIL: F2b buttons %s' % b)
sys.exit(0 if okk else 1)
" "$BTNS" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# ---- F3: "This page" crops ONLY page 2 ----
ev "(() => { const b = [...document.querySelectorAll('.crop-confirm button')].find(x => x.textContent.includes('This page')); b.click(); return 'this-page'; })()" >/dev/null
sleep 0.4
CRP=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ c0: s.pages[0].crop || null, c1: s.pages[1].crop || null, c2: s.pages[2].crop || null, tool: s.activeTool, bar: !!document.querySelector('.crop-confirm') }); })()")
C1=$(j "$CRP" ".get('c1')")
[ "$(j "$CRP" ".get('c0')")" = "None" ] && [ "$(j "$CRP" ".get('c2')")" = "None" ] && [ "$C1" != "None" ] \
  && ok "F3 This page → crop on page 2 only" || bad "F3 crops: $CRP"
[ "$(j "$CRP" ".get('tool')")" = "select" ] && ok "F3b tool snapped back to select" || bad "F3b tool=$(j "$CRP" ".get('tool')")"
[ "$(j "$CRP" ".get('bar',True)")" = "False" ] && ok "F3c confirm bar closed after apply" || bad "F3c bar still open"

# exact rect match vs the dragged geometry (display pts, /zoom)
CRPVAL=$(ev "JSON.stringify({ got: window.__pdfedit.store.getSnapshot().pages[1].crop, exp: window.__cropGeom.exp })")
echo "$CRPVAL" | python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
got, exp = d['got'], d['exp']
okk = got and abs(got['x']-exp['x'])<1.5 and abs(got['y']-exp['y'])<1.5 and abs(got['width']-exp['w'])<1.5 and abs(got['height']-exp['h'])<1.5
print('PASS: F3d crop rect matches dragged geometry (%.1f,%.1f %.1fx%.1f)' % (got['x'], got['y'], got['width'], got['height']) if okk else 'FAIL: F3d got=%s exp=%s' % (got, exp))
sys.exit(0 if okk else 1)
" "$CRPVAL" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# ---- F4: audit row names page 2 ----
AUD=$(ev "JSON.stringify(window.__pdfedit.audit())")
echo "$AUD" | grep -q "crop | page 2" && ok "F4 audit 'crop | page 2'" || bad "F4 audit row missing ($AUD)"

# ---- F5: export carries /CropBox on page 2 ONLY (pypdf round-trip) ----
CX=$(j "$CRP" ".get('c1').get('x')"); CY=$(j "$CRP" ".get('c1').get('y')")
CW=$(j "$CRP" ".get('c1').get('width')"); CH=$(j "$CRP" ".get('c1').get('height')")
EV=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugExportFull()))()")
echo "$EV" > /tmp/task50_export.json
python3 -c "
import json, sys, base64
from pypdf import PdfReader
d = json.loads(open('/tmp/task50_export.json').read())
if isinstance(d, str): d = json.loads(d)
open('/tmp/task50_export.pdf','wb').write(base64.b64decode(d['b64']))
r = PdfReader('/tmp/task50_export.pdf')
def cb(i):
    b = r.pages[i].cropbox
    return [round(float(v),1) for v in (b.left, b.bottom, b.right, b.top)]
c1, c0, c2 = cb(1), cb(0), cb(2)
x, y, w, h = float('$CX'), float('$CY'), float('$CW'), float('$CH')
exp = [round(x,1), round(792-y-h,1), round(x+w,1), round(792-y,1)]
okk = all(abs(a-b) < 1.0 for a,b in zip(c1, exp)) and \
      all(abs(v-m) < 0.5 for v,m in zip(c0, (0,0,612,792))) and \
      all(abs(v-m) < 0.5 for v,m in zip(c2, (0,0,612,792)))
print('PASS: F5 export /CropBox page2=%s matches dragged rect, pages 1+3 full mediabox' % (c1,) if okk else 'FAIL: F5 cropboxes p0=%s p1=%s p2=%s exp=%s' % (c0,c1,c2,exp))
sys.exit(0 if okk else 1)
" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# ---- F6: single undo reverts the single-page crop ----
ev "window.__pdfedit.store.undo()" >/dev/null
sleep 0.3
UN=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ any: s.pages.some(p => p.crop) }); })()")
[ "$(j "$UN" ".get('any',True)")" = "False" ] && ok "F6 undo removes the page-2 crop" || bad "F6 undo ($UN)"

# ---- F7: "All pages" crops every page (regression) ----
ev "window.__pdfedit.store.setTool('crop')" >/dev/null
sleep 0.2
goto_page 1
drag_on_page 1
ev "(() => { const b = [...document.querySelectorAll('.crop-confirm button')].find(x => x.textContent.includes('All pages')); b.click(); return 'all-pages'; })()" >/dev/null
sleep 0.4
ALL=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ n: s.pages.filter(p => p.crop).length, c0: s.pages[0].crop, c2: s.pages[2].crop }); })()")
[ "$(j "$ALL" ".get('n')")" = "3" ] && ok "F7 All pages → all 3 pages cropped" || bad "F7 crop count=$(j "$ALL" ".get('n')")"
echo "$ALL" | python3 -c "
import json,sys
d = json.loads(sys.stdin.read())
if isinstance(d, str): d = json.loads(d)
c0, c2 = d['c0'], d['c2']
okk = c0 and c2 and abs(c0['x']-c2['x'])<0.5 and abs(c0['width']-c2['width'])<0.5
print('PASS: F7b same rect on first + last page' if okk else 'FAIL: F7b %s vs %s' % (c0, c2))
sys.exit(0 if okk else 1)
" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))
AUD2=$(ev "JSON.stringify(window.__pdfedit.audit())")
echo "$AUD2" | grep -q "crop-all | 3 pages" && ok "F7c audit 'crop-all | 3 pages'" || bad "F7c audit row missing"

# ---- F8: export — all three pages carry the same /CropBox ----
EV2=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugExportFull()))()")
echo "$EV2" > /tmp/task50_export2.json
python3 -c "
import json, sys, base64
from pypdf import PdfReader
d = json.loads(open('/tmp/task50_export2.json').read())
if isinstance(d, str): d = json.loads(d)
open('/tmp/task50_export2.pdf','wb').write(base64.b64decode(d['b64']))
r = PdfReader('/tmp/task50_export2.pdf')
def cb(i):
    b = r.pages[i].cropbox
    return [round(float(v),1) for v in (b.left, b.bottom, b.right, b.top)]
c0, c1, c2 = cb(0), cb(1), cb(2)
okk = all(abs(a-b) < 0.5 for a,b in zip(c0,c1)) and all(abs(a-b) < 0.5 for a,b in zip(c1,c2)) and c0[2]-c0[0] > 50
print('PASS: F8 all pages carry the same /CropBox %s' % (c0,) if okk else 'FAIL: F8 %s %s %s' % (c0,c1,c2))
sys.exit(0 if okk else 1)
" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# ---- F9: Escape cancels the pending crop ----
ev "window.__pdfedit.store.undo()" >/dev/null
sleep 0.3
ev "window.__pdfedit.store.setTool('crop')" >/dev/null
sleep 0.2
goto_page 0
drag_on_page 0
F9A=$(ev "JSON.stringify({bar: !!document.querySelector('.crop-confirm')})")
[ "$(j "$F9A" ".get('bar',False)")" = "True" ] && ok "F9a bar re-appears on page 1 drag" || bad "F9a bar missing ($F9A)"
ev "(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'esc'; })()" >/dev/null
sleep 0.3
ESC=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ bar: !!document.querySelector('.crop-confirm'), any: s.pages.some(p => p.crop) }); })()")
[ "$(j "$ESC" ".get('bar',True)")" = "False" ] && [ "$(j "$ESC" ".get('any',True)")" = "False" ] \
  && ok "F9 Escape cancels — bar gone, no crop applied" || bad "F9 escape state ($ESC)"

# ---- F10: clean console / errors / dev.log ----
ERRS=$($AB errors 2>/dev/null | tail -n +2 | grep -c . || true)
[ "${ERRS:-0}" -eq 0 ] && ok "F10 0 page errors" || bad "F10 $ERRS page errors"
CON=$($AB console 2>/dev/null | grep -iE "error|warn" | grep -vc "DevTools" || true)
[ "${CON:-0}" -eq 0 ] && ok "F10b 0 console errors/warnings" || bad "F10b $CON console issues"
tail -20 /home/z/my-project/dev.log | grep -iE "error|fail" >/dev/null 2>&1 && bad "F10c dev.log errors" || ok "F10c dev.log clean"

$AB close >/dev/null 2>&1
echo ""
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
