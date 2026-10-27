#!/bin/bash
# Task 9 E2E — Crop margins submenu (Organize → Crop margins ▾)
set -u
AB="agent-browser --session crop9"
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
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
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

ev "window.__pdfedit.store.setSection('organize')" >/dev/null
sleep 0.3

# ---- open the submenu ----
ev "(() => { const b = [...document.querySelectorAll('.tool-btn')].find(x => x.textContent.includes('Crop margins')); if (!b) return 'no-btn'; b.click(); return 'clicked'; })()" >/dev/null
sleep 0.4
P=$($AB eval "(() => { const p = document.querySelector('.crop-margins'); return JSON.stringify({ open: !!p, inBody: p ? p.closest('.tool-dropdown.portalized') !== null : false, inputs: p ? p.querySelectorAll('input[type=number]').length : 0, scopes: p ? p.querySelectorAll('.cm-scope button').length : 0, apply: p ? !!p.querySelector('.cm-apply') : false }); })()")
[ "$(j "$P" ".get('open',False)")" = "True" ] && ok "submenu panel opens" || bad "panel open ($P)"
[ "$(j "$P" ".get('inBody',False)")" = "True" ] && ok "panel portalized to body (not clipped)" || bad "panel portalization"
[ "$(j "$P" ".get('inputs',0)")" = "4" ] && ok "4 margin inputs (Top/Bottom/Left/Right)" || bad "margin inputs"
[ "$(j "$P" ".get('scopes',0)")" = "3" ] && ok "scope radios All/Odd/Even" || bad "scope radios"
$AB screenshot download/crop-margins-panel.png >/dev/null

# ---- fill margins 40/40/50/50 → preview on page 1 (612x792) ----
ev "(() => {
  const inputs = document.querySelectorAll('.crop-margins input[type=number]');
  const setVal = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setVal(inputs[0], '40'); setVal(inputs[1], '40'); setVal(inputs[2], '50'); setVal(inputs[3], '50');
  return 'filled';
})()" >/dev/null
sleep 0.3
PREV=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ pv: s.cropMarginsPreview, dims: [s.pages[0].width, s.pages[0].height] }); })()")
echo "preview: $PREV"
python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
r = d['pv']['rect']
okk = d['pv']['pageIndex'] == 0 and abs(r['x']-50)<0.01 and abs(r['y']-40)<0.01 and abs(r['width']-512)<0.01 and abs(r['height']-712)<0.01
print('PASS: live on-page preview rect {x:50, y:40, 512x712}' if okk else 'FAIL: preview rect %s' % r)
sys.exit(0 if okk else 1)
" "$PREV" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))
DIM=$($AB eval "(() => { const w = document.querySelector('.page-wrap[data-page=\"0\"]'); return JSON.stringify({ bands: w.querySelectorAll(':scope > div[style*=\"rgba(15,18,25\"').length, dashed: !!w.querySelector(':scope > div[style*=\"dashed\"]') }); })()")
[ "$(j "$DIM" ".get('dashed',False)")" = "True" ] && ok "crop overlay + dashed keep-rect visible on page" || bad "on-page overlay ($DIM)"
$AB screenshot download/crop-margins-preview.png >/dev/null

# ---- apply with scope=odd (pages 1 & 3 of 3) ----
ev "(() => { document.querySelectorAll('.cm-scope button')[1].click(); return 'odd'; })()" >/dev/null
sleep 0.2
ev "(() => { document.querySelector('.cm-apply').click(); return 'applied'; })()" >/dev/null
sleep 0.4
CRP=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ c0: s.pages[0].crop, c1: s.pages[1].crop || null, c2: s.pages[2].crop || null, toast: s.toast?.message, pv: s.cropMarginsPreview, closed: !document.querySelector('.crop-margins') }); })()")
python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
c0, c1, c2, t = d['c0'], d['c1'], d['c2'], d.get('toast','')
okk = (c0 and abs(c0['x']-50)<0.01 and abs(c0['width']-512)<0.01) and c1 is None and (c2 and abs(c2['x']-50)<0.01)
print('PASS: odd-scope crop on pages 1+3, page 2 untouched, toast=%r' % t if okk else 'FAIL: crops %s %s %s' % (c0, c1, c2))
sys.exit(0 if okk else 1)
" "$CRP" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))
[ "$(j "$CRP" ".get('closed',False)")" = "True" ] && ok "panel closes after apply" || bad "panel close"
PV=$(j "$CRP" ".get('pv')")
[ "$PV" = "None" ] && ok "preview cleared after apply" || bad "preview cleared ($PV)"

# ---- export carries the crop: pdf.js round-trip (page.view = cropbox-intersected viewport) ----
# crop {x:50,y:40,512x712} on 612x792 rot-0 page -> user-space cropbox [50,40,562,752]
EXP=$($AB eval "(async () => { const r = await window.__pdfedit.debugVerifyExport(); return JSON.stringify({ size: r.size, view: r.page1View }); })()")
echo "export: $EXP"
python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
v = d['view']
okk = len(v) == 4 and all(abs(a-b) < 0.5 for a, b in zip(v, [50, 40, 562, 752]))
print('PASS: exported /CropBox verified via pdf.js round-trip %s (%d bytes)' % (v, d['size']) if okk else 'FAIL: cropbox view %s (want [50,40,562,752])' % v)
sys.exit(0 if okk else 1)
" "$EXP" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# ---- undo removes crops in one step ----
ev "window.__pdfedit.store.undo()" >/dev/null
sleep 0.2
UN=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ any: s.pages.some(p => p.crop) }); })()")
[ "$(j "$UN" ".get('any',True)")" = "False" ] && ok "single undo reverts whole batch" || bad "undo ($UN)"

# ---- even scope on a 2-page scope check + validation warning ----
ev "(() => { const b = [...document.querySelectorAll('.tool-btn')].find(x => x.textContent.includes('Crop margins')); b.click(); return 'open'; })()" >/dev/null
sleep 0.3
ev "(() => {
  const inputs = document.querySelectorAll('.crop-margins input[type=number]');
  const setVal = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setVal(inputs[0], '30'); setVal(inputs[1], '30'); setVal(inputs[2], '30'); setVal(inputs[3], '30');
  return 'filled';
})()" >/dev/null
ev "(() => { document.querySelectorAll('.cm-scope button')[2].click(); return 'even'; })()" >/dev/null
sleep 0.2
ev "(() => { document.querySelector('.cm-apply').click(); return 'applied'; })()" >/dev/null
sleep 0.3
EVN=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ c0: !!s.pages[0].crop, c1: s.pages[1].crop, c2: !!s.pages[2].crop, toast: s.toast?.message }); })()")
python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
okk = d['c0'] is False and d['c2'] is False and d['c1'] and abs(d['c1']['x']-30)<0.01
print('PASS: even-scope crop only on page 2, toast=%r' % d.get('toast','') if okk else 'FAIL: %s' % d)
sys.exit(0 if okk else 1)
" "$EVN" && PASS=$((PASS+1)) || FAIL=$((FAIL+1))

# ---- extreme margins → clamped, warning, disabled apply ----
ev "(() => { const b = [...document.querySelectorAll('.tool-btn')].find(x => x.textContent.includes('Crop margins')); b.click(); return 'open'; })()" >/dev/null
sleep 0.3
ev "(() => {
  const inputs = document.querySelectorAll('.crop-margins input[type=number]');
  const setVal = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setVal(inputs[2], '595'); setVal(inputs[3], '595');
  return 'filled';
})()" >/dev/null
sleep 0.3
WRN=$($AB eval "(() => { const p = document.querySelector('.crop-margins'); return JSON.stringify({ warn: !!p.querySelector('.cm-warn'), disabled: p.querySelector('.cm-apply').disabled, meta: p.querySelector('.cm-meta').textContent }); })()")
[ "$(j "$WRN" ".get('warn',False)")" = "True" ] && ok "extreme margins show warning" || bad "warning ($WRN)"
[ "$(j "$WRN" ".get('disabled',False)")" = "True" ] && ok "apply disabled for degenerate crop" || bad "apply disabled state"
ev "(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'esc'; })()" >/dev/null
sleep 0.2
ESC=$($AB eval "(() => JSON.stringify({ closed: !document.querySelector('.crop-margins') }))()")
[ "$(j "$ESC" ".get('closed',False)")" = "True" ] && ok "Escape closes submenu" || bad "Escape close"

ERRS=$($AB errors 2>/dev/null | tail -n +2 | grep -c . || true)
[ "${ERRS:-0}" -eq 0 ] && ok "0 page errors" || bad "$ERRS page errors"
CON=$($AB console 2>/dev/null | grep -iE "error|warn" | grep -vc "DevTools" || true)
[ "${CON:-0}" -eq 0 ] && ok "0 console errors/warnings" || bad "$CON console issues"
tail -5 /home/z/my-project/dev.log | grep -iE "error|fail" && bad "dev.log errors" || ok "dev.log clean"

echo ""
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
