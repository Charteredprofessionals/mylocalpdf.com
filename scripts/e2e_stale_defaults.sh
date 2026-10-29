#!/bin/bash
# NaN-eraser-ring regression E2E — the persisted-session merge must backfill
# tool defaults added by newer builds. zustand persist's default merge is
# SHALLOW: a `defaults` object written by an older build replaced the initial
# one wholesale, leaving newer numeric fields (eraserSize/eraserBrush)
# `undefined` → `ringSize * zoom = NaN` → React: "`NaN` is an invalid value
# for the `left` css style property" (eraserRingGizmo). Simulates that stale
# blob directly in IndexedDB (also stores a NaN zoom — structured clone
# round-trips it), reloads, and asserts: defaults backfilled, persisted values
# still win, zoom sanitized, and the live eraser ring paints finite styles.
set -u
AB="agent-browser --session staled2"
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

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1

# ---- clean slate: wipe the persisted session, reload ----
$AB eval "(() => (async () => { const rq = indexedDB.open('keyval-store'); await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); }); const db = rq.result; if (db.objectStoreNames.contains('keyval')) { await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); }); } db.close(); return 'flushed'; })())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
sleep 1

echo "=== A: seed a live session (doc + marker default) ==="
SEED=$($AB eval "(() => (async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'stale-defaults.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  window.__pdfedit.store.setDefaults({ drawingColor: '#123456', eraserSize: 12, eraserBrush: 30 });
  await new Promise(r => setTimeout(r, 1000)); // debounced persist write lands
  return JSON.stringify({ seeded: true });
})())()")
[ "$(j "$SEED" "d['seeded']")" = "True" ] && ok "A1 session seeded" || bad "A1 seed: $SEED"

echo "=== B: rewrite the IDB entry as an older build would have left it ==="
STALE=$($AB eval "(() => (async () => {
  const rq = indexedDB.open('keyval-store');
  await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); });
  const db = rq.result;
  if (!db.objectStoreNames.contains('keyval')) { db.close(); return JSON.stringify({ ok: false, why: 'no keyval store' }); }
  const got = await new Promise((res) => { const r = db.transaction('keyval').objectStore('keyval').get('pdfedito-session'); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); });
  if (!got || !got.state) { db.close(); return JSON.stringify({ ok: false, why: 'no session entry' }); }
  const st = got.state;
  const staleDefaults = {};
  for (const k of Object.keys(st.defaults ?? {})) {
    if (k !== 'eraserSize' && k !== 'eraserBrush') staleDefaults[k] = st.defaults[k];
  }
  staleDefaults.drawingColor = '#00aa77'; // a value the old build knew
  st.defaults = staleDefaults;            // newer numeric fields ABSENT
  st.zoom = NaN;                          // structured clone stores NaN verbatim
  await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').put(got, 'pdfedito-session'); tx.oncomplete = () => res(null); tx.onerror = () => res(null); });
  db.close();
  return JSON.stringify({ ok: true, staleKeys: Object.keys(staleDefaults).length });
})())()")
[ "$(j "$STALE" "d['ok']")" = "True" ] && ok "B1 stale blob injected (defaults minus eraserSize/eraserBrush, zoom=NaN)" || bad "B1 inject: $STALE"

echo "=== C: reload → hydration must heal the stale blob ==="
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
STATE=""
for i in $(seq 1 24); do
  STATE=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ doc: s.docLoaded, es: s.defaults.eraserSize, eb: s.defaults.eraserBrush, color: s.defaults.drawingColor, zoom: s.zoom }); })()")
  echo "$STATE" | grep -q '"doc":true' && break
  sleep 0.5
done
[ "$(j "$STATE" "d['es']")" = "16" ] && ok "C1 eraserSize backfilled to initial (16), not undefined" || bad "C1 eraserSize: $STATE"
[ "$(j "$STATE" "d['eb']")" = "24" ] && ok "C2 eraserBrush backfilled to initial (24), not undefined" || bad "C2 eraserBrush: $STATE"
[ "$(j "$STATE" "d['color']")" = "#00aa77" ] && ok "C3 persisted value still wins (drawingColor #00aa77)" || bad "C3 color: $STATE"
[ "$(j "$STATE" "d['zoom']")" = "1" ] && ok "C4 NaN zoom sanitized to 1" || bad "C4 zoom: $STATE"

echo "=== D: live eraser ring paints finite styles (the reported crash) ==="
RINGC=$($AB eval "(() => (async () => {
  window.__pdfedit.store.setTool('contenteraser');
  await new Promise(r => setTimeout(r, 150));
  const layer = document.querySelector('.annotation-layer');
  if (!layer) return JSON.stringify({ ok: false, why: 'no overlay' });
  layer.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 280, bubbles: true, pointerId: 1 }));
  await new Promise(r => setTimeout(r, 150));
  const el = document.querySelector('[data-testid=\"eraser-ring\"]');
  if (!el) return JSON.stringify({ ok: false, why: 'ring not rendered' });
  const s = getComputedStyle(el);
  const vals = ['left','top','width','height'].map((k) => parseFloat(s[k]));
  return JSON.stringify({ ok: vals.every(Number.isFinite), w: vals[2] });
})())()")
[ "$(j "$RINGC" "d['ok']")" = "True" ] && ok "D1 content-eraser ring finite (width $(j "$RINGC" "d['w']")px ≈ eraserBrush 24)" || bad "D1 ring: $RINGC"
W="$(j "$RINGC" "d['w']")" python3 -c "import os; v=float(os.environ['W']); exit(0 if abs(v-24)<0.75 else 1)" 2>/dev/null && ok "D2 ring width driven by the backfilled eraserBrush (24)" || bad "D2 width: $(j "$RINGC" "d['w']")"
RINGE=$($AB eval "(() => (async () => {
  window.__pdfedit.store.setTool('eraser');
  await new Promise(r => setTimeout(r, 150));
  const layer = document.querySelector('.annotation-layer');
  layer.dispatchEvent(new PointerEvent('pointermove', { clientX: 320, clientY: 300, bubbles: true, pointerId: 1 }));
  await new Promise(r => setTimeout(r, 150));
  const el = document.querySelector('[data-testid=\"eraser-ring\"]');
  if (!el) return JSON.stringify({ ok: false, why: 'ring not rendered' });
  const s = getComputedStyle(el);
  const vals = ['left','top','width','height'].map((k) => parseFloat(s[k]));
  return JSON.stringify({ ok: vals.every(Number.isFinite), w: vals[2] });
})())()")
[ "$(j "$RINGE" "d['ok']")" = "True" ] && ok "D3 ink-eraser ring finite (width $(j "$RINGE" "d['w']")px ≈ eraserSize 16)" || bad "D3 ring: $RINGE"
W="$(j "$RINGE" "d['w']")" python3 -c "import os; v=float(os.environ['W']); exit(0 if abs(v-16)<0.75 else 1)" 2>/dev/null && ok "D4 ring width driven by the backfilled eraserSize (16)" || bad "D4 width: $(j "$RINGE" "d['w']")"
$AB eval "window.__pdfedit.store.setTool('select')" >/dev/null 2>&1

echo "=== E: hygiene ==="
$AB eval "(() => (async () => { window.__pdfedit.store.setDefaults({ drawingColor: '#123456' }); await new Promise(r => setTimeout(r, 900)); return 'reseeded'; })())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
sleep 1
HEAL=$($AB eval "(() => { const d = window.__pdfedit.store.getSnapshot().defaults; return JSON.stringify({ es: d.eraserSize, eb: d.eraserBrush }); })()")
[ "$(j "$HEAL" "d['es']")" = "16" ] && [ "$(j "$HEAL" "d['eb']")" = "24" ] && ok "E1 healed blob re-persists complete defaults" || bad "E1 heal: $HEAL"
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "E2 zero page errors (no NaN style warnings)" || bad "E2 page errors present"
$AB eval "(() => (async () => { const rq = indexedDB.open('keyval-store'); await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); }); const db = rq.result; if (db.objectStoreNames.contains('keyval')) { await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); }); } db.close(); return 'cleaned'; })())()" >/dev/null 2>&1

$AB close >/dev/null 2>&1
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || echo "E2E: FAILURES"
exit $FAIL
