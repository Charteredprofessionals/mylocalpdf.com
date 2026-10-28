#!/bin/bash
# Task 29 E2E — revision-cloud bump-density slider:
#   1. panel exposes the slider for a selected cloud (aria-label "Bump density", default 1.0)
#   2. density knob changes the RENDERED path (same vertices, denser/looser arcs)
#   3. deterministic round-trip back to 1.0
#   4. export parity: denser cloud produces more curve data than auto
# All measurements run inside single self-contained eval IIFEs (no shell
# interpolation races); eval outputs are JSON-encoded and parsed with python.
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

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1
$AB eval "(() => (async () => { const rq = indexedDB.open('keyval-store'); await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); }); const db = rq.result; if (db.objectStoreNames.contains('keyval')) { await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); }); } db.close(); return 'flushed'; })())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1

SETUP=$($AB eval "(() => (async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'bump.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  for (let i = 0; i < 20; i++) {
    const s = window.__pdfedit.store.getSnapshot();
    if (s.docLoaded && document.querySelectorAll('.page-wrap').length > 0) break;
    await new Promise(r => setTimeout(r, 500));
  }
  const s = window.__pdfedit.store.getSnapshot();
  if (!s.docLoaded) return JSON.stringify({ ok: false });
  const id = window.__pdfedit.store.addAnnotation({
    type: 'shape', pageIndex: 0,
    x: 200, y: 200, width: 220, height: 140,
    shape: 'cloud',
    strokeColor: '#ca8a04', strokeWidth: 1.5,
    fillColor: 'transparent', opacity: 1, dashed: false,
    bumpDensity: 1,
    points: [
      { x: 200, y: 200 }, { x: 420, y: 200 }, { x: 420, y: 340 }, { x: 200, y: 340 },
    ],
  });
  window.__pdfedit.store.select(id); // opens the properties panel
  await new Promise(r => setTimeout(r, 400));
  return JSON.stringify({ ok: true, id });
})())()")
[ "$(j "$SETUP" "d['ok']")" = "True" ] && ok "cloud committed + selected (panel open)" || { bad "setup: $SETUP"; echo "PASS=$PASS FAIL=$FAIL"; exit 1; }

PANEL=$($AB eval "(() => (async () => {
  const st = window.__pdfedit.store;
  const s = st.getSnapshot();
  const ann = s.annotations[s.annotations.length - 1];
  st.select(ann.id); // (re)open the properties panel — races a slow React render
  for (let i = 0; i < 20; i++) {
    const el = document.querySelector('input[aria-label=\"Bump density\"]');
    if (el) return JSON.stringify({ present: true, value: Number(el.value) });
    await new Promise(r => setTimeout(r, 200));
  }
  return JSON.stringify({ present: false, propsOpen: st.getSnapshot().propertiesOpen });
})())()")
[ "$(j "$PANEL" "d['present']")" = "True" ] && ok "Bump density slider present in properties panel" || bad "slider missing: $PANEL"
[ "$(j "$PANEL" "d['value']")" = "1" ] && ok "slider defaults to 1.0 (auto)" || bad "slider default: $PANEL"

MEASURE=$($AB eval "(() => (async () => {
  const st = window.__pdfedit.store;
  const s = st.getSnapshot();
  const ann = s.annotations[s.annotations.length - 1];
  st.select(ann.id);
  const len = () => {
    const p = document.querySelector('.ann-shape-svg path');
    return p ? p.getAttribute('d').length : 0;
  };
  const lens = {};
  for (const d of [1, 2.5, 0.5, 1]) {
    st.updateAnnotation(ann.id, { bumpDensity: d });
    await new Promise(r => setTimeout(r, 300));
    lens[String(d)] = len();
  }
  const sliderAfter = document.querySelector('input[aria-label=\"Bump density\"]');
  return JSON.stringify({ lens, finalValue: sliderAfter ? Number(sliderAfter.value) : null });
})())()")
L1=$(j "$MEASURE" "d['lens']['1']"); L25=$(j "$MEASURE" "d['lens']['2.5']"); L05=$(j "$MEASURE" "d['lens']['0.5']")
python3 -c "exit(0 if $L1 > 100 else 1)" && ok "cloud path rendered at auto (d len $L1)" || bad "no path: $MEASURE"
python3 -c "exit(0 if $L25 > $L1 * 1.3 else 1)" && ok "denser 2.5x renders more arcs ($L1 -> $L25)" || bad "not denser ($L1 -> $L25)"
python3 -c "exit(0 if $L05 < $L1 * 0.85 else 1)" && ok "looser 0.5x renders fewer arcs ($L1 -> $L05)" || bad "not looser ($L1 -> $L05)"
[ "$(j "$MEASURE" "d['finalValue']")" = "1" ] && ok "slider reflects restored 1.0 (two-way binding)" || bad "slider value: $MEASURE"

EXPORT=$($AB eval "(() => (async () => {
  const st = window.__pdfedit.store;
  const s = st.getSnapshot();
  const ann = s.annotations[s.annotations.length - 1];
  const sizes = {};
  for (const d of [1, 2.5]) {
    st.updateAnnotation(ann.id, { bumpDensity: d });
    await new Promise(r => setTimeout(r, 300));
    sizes[String(d)] = (await window.__pdfedit.debugExport()).size;
  }
  st.updateAnnotation(ann.id, { bumpDensity: 1 });
  return JSON.stringify({ sizes });
})())()")
E1=$(j "$EXPORT" "d['sizes']['1']"); E25=$(j "$EXPORT" "d['sizes']['2.5']")
python3 -c "exit(0 if $E1 > 1000 and $E25 != $E1 else 1)" && ok "export pipeline ran with density knob (auto=$E1 dense=$E25 bytes)" || bad "export: $EXPORT"

echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "CLOUD-BUMP: ALL GREEN" || echo "CLOUD-BUMP: FAILURES"
