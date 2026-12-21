#!/bin/bash
# Task 21 E2E — TRUE redaction: Redact boxes destroy content on export,
# Whiteout boxes stay cover-only; boxes remain movable/resizable.
set -u
# AB_SESSION env override — a wedged daemon for a given session name must not
# wedge the suite (rename and rerun; observed once in this sandbox).
AB="${AB_SESSION:-agent-browser --session redact21}"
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
# Task 90 harness hardening: a leftover autosave from ANY earlier session
# auto-restores on load and would poison the baseline extraction. Clear the
# recovery stores BEFORE opening the fixture (same discipline as the newer
# suites — verify_open_pipeline, e2e_task90).
ev "(async () => {
  ['keyval-store','pdfedito'].forEach(n => { try { indexedDB.deleteDatabase(n); } catch(e) {} });
  try { localStorage.clear(); } catch(e) {}
  return 'clean';
})()" >/dev/null
sleep 1
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" --timeout 30000 >/dev/null

ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# ---- sanity: page-1 text extraction baseline ----
BT=$(ev "(async () => await window.__pdfedit.debugPageText())()")
echo "baseline: $BT" | head -c 220; echo
echo "$BT" | grep -q "SSN 123-45-6789" && ok "baseline: SSN text extractable before redaction" || bad "baseline extraction"

# ---- UI wiring: Redact tool drag creates annotation with redact:true ----
ev "window.__pdfedit.store.setTool('redact')" >/dev/null
sleep 0.2
ev "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const opts = (x, y) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: x, clientY: y });
  layer.dispatchEvent(new PointerEvent('pointerdown', opts(r.left + 300, r.top + 500)));
  layer.dispatchEvent(new PointerEvent('pointermove', opts(r.left + 380, r.top + 530)));
  layer.dispatchEvent(new PointerEvent('pointerup',   opts(r.left + 380, r.top + 530)));
  return 'drawn';
})()" >/dev/null
sleep 0.3
UI=$(ev "(() => { const a = window.__pdfedit.store.getSnapshot().annotations; const last = a[a.length-1]; return JSON.stringify({ n: a.length, type: last?.type, redact: last?.redact === true, fill: last?.fill }); })()")
echo "ui box: $UI"
[ "$(j "$UI" "['redact']")" = "True" ] && ok "UI Redact box carries redact:true" || bad "UI redact flag ($UI)"
[ "$(j "$UI" "['fill']")" = "#000000" ] && ok "UI Redact box default fill black" || bad "UI redact fill ($UI)"
# remove the wiring box again (keep export state deterministic)
ev "(() => { const s = window.__pdfedit.store.getSnapshot(); const last = s.annotations[s.annotations.length-1]; s.annotations.length && window.__pdfedit.store.deleteAnnotation(last.id); return 'removed'; })()" >/dev/null

# ---- precise boxes over known text (display space, rot 0, zoom 1) ----
# Redact (true): "SSN 123-45-6789" — line baseline user y=600 → display y 192
ev "window.__pdfedit.store.addAnnotation({ type: 'whiteout', pageIndex: 0, x: 126, y: 182, width: 98, height: 14, fill: '#000000', redact: true })" >/dev/null
# Whiteout (cover-only): the word "embedded" — line baseline 620 → display 172
ev "window.__pdfedit.store.addAnnotation({ type: 'whiteout', pageIndex: 0, x: 130, y: 162, width: 59, height: 14, fill: '#ffffff', redact: false })" >/dev/null
sleep 0.2

# ---- move/resize regression on the redact box (cover tool active, direct manipulation) ----
ev "window.__pdfedit.store.setTool('redact')" >/dev/null
sleep 0.1
MV=$(ev "(() => {
  const s = window.__pdfedit.store.getSnapshot();
  const box = s.annotations.find(a => a.type === 'whiteout' && a.redact);
  if (!box) return 'no-box';
  window.__pdfedit.store.selectSilent(box.id);
  return JSON.stringify({ id: box.id, x: box.x, y: box.y });
})()")
BOXID=$(j "$MV" "['id']")
ev "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const opts = (x, y) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: x, clientY: y });
  // drag the box body (box at 126..224 x 182..196 display, zoom 1) — grab center
  layer.dispatchEvent(new PointerEvent('pointerdown', opts(r.left + 175, r.top + 189)));
  layer.dispatchEvent(new PointerEvent('pointermove', opts(r.left + 205, r.top + 219)));
  layer.dispatchEvent(new PointerEvent('pointerup',   opts(r.left + 205, r.top + 219)));
  return 'moved';
})()" >/dev/null
sleep 0.3
MA=$(ev "(() => { const b = window.__pdfedit.store.getSnapshot().annotations.find(a => a.id === '$BOXID'); return JSON.stringify({ x: b?.x, y: b?.y, w: b?.width, h: b?.height }); })()")
echo "after move: $MA"
python3 - << PYEOF
import json
ma = json.loads('''$MA''')
ok_move = abs(ma['x'] - 156) < 2 and abs(ma['y'] - 212) < 2 and abs(ma['w'] - 98) < 2 and abs(ma['h'] - 14) < 2
print('PASS: redact box moved +30/+30, size unchanged' if ok_move else f"FAIL: move/resize regression ({ma})")
PYEOF
# move it back for the export check
ev "window.__pdfedit.store.updateAnnotation('$BOXID', { x: 126, y: 182 })" >/dev/null

# ---- the core check: export → needle must be GONE from page 1, whiteout-covered text STAYS ----
# (the SSN line repeats on pages 2-3 which are NOT redacted — surgical scoping)
RV=$(ev "(async () => await window.__pdfedit.debugRedactVerify('SSN 123-45-6789'))()")
echo "redact verify: $(echo "$RV" | head -c 400)"
P1=$(j "$RV" "['page1Text']")
echo "$P1" | grep -q "SSN 123-45-6789" && bad "needle still on page 1 ($P1)" || ok "TRUE REDACTION: 'SSN 123-45-6789' GONE from exported page-1 text"
echo "$P1" | grep -q "Sensitive: (use whiteout to redact)" && ok "surrounding line fragments survive at exact positions" || bad "line damaged ($P1)"
ALL=$(echo "$RV" | python3 -c "import json,sys; d=json.loads(sys.stdin.read()); print((d.get('page1Text','') + ' MARKER ').count('SSN'))")
GK=$(j "$RV" "['redactStats']['glyphsKilled']")
[ "$GK" -ge 10 ] 2>/dev/null && ok "redactStats.glyphsKilled = $GK (page 1 only)" || bad "glyphsKilled ($GK)"
echo "$P1" | grep -q "embedded and extractable" && ok "whiteout cover-only: 'embedded...' still extractable" || bad "whiteout over-deleted ($P1)"
echo "$P1" | grep -q "Lorem ipsum" && ok "control text survives" || bad "control text lost"
echo "$P1" | grep -q "Page 1 of 3" && ok "untouched line intact" || bad "page text damaged"

# ---- round-trip sanity (page count + view) ----
VE=$(ev "(async () => await window.__pdfedit.debugVerifyExport())()")
echo "verify export: $(echo "$VE" | head -c 200)"
[ "$(j "$VE" "['pageCount']")" = "3" ] && ok "round-trip: 3 pages" || bad "page count ($VE)"

$AB screenshot download/screenshots/true-redaction.png >/dev/null
$AB close >/dev/null 2>&1
echo "-----------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && echo "E2E REDACTION: ALL PASS" || echo "E2E REDACTION: FAILURES"
exit $([ "$FAIL" -eq 0 ] && echo 0 || echo 1)
