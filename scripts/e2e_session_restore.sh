#!/bin/bash
# Task 24 E2E — zustand persist middleware: the whole working session (file
# bytes, annotations, tool defaults, protect configs, OCR language) is written
# to IndexedDB on every change (debounced) and RESTORED automatically on the
# next launch — no recovery banner needed.
set -u
AB="agent-browser --session persist24"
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

echo "=== A: seed a working session ==="
SEED=$($AB eval "(() => (async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'persist-test.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  await window.__pdfedit.store.addAnnotation({ type: 'text', pageIndex: 0, x: 100, y: 100, width: 200, height: 30, text: 'persist marker xyzzy', fontSize: 14, fontFamily: 'inter', color: '#ff0000', bold: false, italic: false, align: 'left' });
  window.__pdfedit.store.setDefaults({ drawingColor: '#123456' });
  window.__pdfedit.store.setOcrLanguage('deu');
  window.__pdfedit.store.setWatermark({ text: 'SESSION CHECK', fontSize: 48, color: '#ef4444', opacity: 0.2, rotation: -45 });
  await new Promise(r => setTimeout(r, 1000)); // debounced persist write
  return JSON.stringify({ seeded: true });
})())()")
[ "$(j "$SEED" "d['seeded']")" = "True" ] && ok "A1 session seeded (doc + annotation + defaults + watermark)" || bad "A1 seed: $SEED"
# the persist entry must exist in IndexedDB with the bytes inside
SAVED=$($AB eval "(() => (async () => {
  const rq = indexedDB.open('keyval-store');
  await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); });
  const db = rq.result;
  if (!db.objectStoreNames.contains('keyval')) { db.close(); return JSON.stringify({ has: false }); }
  const g = await new Promise((res) => { const r2 = db.transaction('keyval').objectStore('keyval').get('pdfedito-session'); r2.onsuccess = () => res(r2.result ?? null); r2.onerror = () => res(null); });
  db.close();
  return JSON.stringify({ has: !!g, bytes: g?.state?.fileBytes?.byteLength ?? 0, anns: g?.state?.annotations?.length ?? 0 });
})())()")
[ "$(j "$SAVED" "d['has']")" = "True" ] && [ "$(j "$SAVED" "d['bytes']")" -gt 1000 ] 2>/dev/null && ok "A2 IndexedDB persist entry holds the document bytes ($(j "$SAVED" "d['bytes']")B)" || bad "A2 saved: $SAVED"

echo "=== B: reload → automatic restore (no banner) ==="
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
RESTORED=""
for i in $(seq 1 24); do
  RESTORED=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ doc: s.docLoaded, name: s.fileName, anns: s.annotations.length, marker: s.annotations[0]?.text ?? null, color: s.defaults.drawingColor, lang: s.ocrLanguage, wm: s.watermark?.text ?? null, section: s.activeSection }); })()")
  echo "$RESTORED" | grep -q '"doc":true' && break
  sleep 0.5
done
[ "$(j "$RESTORED" "d['doc']")" = "True" ] && ok "B1 document auto-restored" || bad "B1 $RESTORED"
[ "$(j "$RESTORED" "d['name']")" = "persist-test.pdf" ] && ok "B2 file name restored" || bad "B2 $(echo "$RESTORED" | head -c 100)"
[ "$(j "$RESTORED" "d['marker']")" = "persist marker xyzzy" ] && ok "B3 annotation content restored verbatim" || bad "B3 marker"
[ "$(j "$RESTORED" "d['color']")" = "#123456" ] && ok "B4 tool defaults restored" || bad "B4 color"
[ "$(j "$RESTORED" "d['lang']")" = "deu" ] && ok "B5 OCR language restored" || bad "B5 lang"
[ "$(j "$RESTORED" "d['wm']")" = "SESSION CHECK" ] && ok "B6 watermark config restored" || bad "B6 wm"
[ "$(j "$RESTORED" "d['section']")" = "view" ] && ok "B7 lands in the editor (view section)" || bad "B7 section"
REC=$($AB eval "(() => { const r = window.__pdfedit.store.getSnapshot().recovery; return r ? 'banner' : 'none'; })()" | tr -d '"')
[ "$REC" = "none" ] && ok "B8 no recovery banner (restore is automatic now)" || bad "B8 banner shown"

echo "=== C: edits after restore persist again ==="
$AB eval "window.__pdfedit.store.setDefaults({ drawingColor: '#00aa55' })" >/dev/null
sleep 0.9 # debounce
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
AGAIN=""
for i in $(seq 1 20); do
  AGAIN=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ doc: s.docLoaded, color: s.defaults.drawingColor }); })()")
  echo "$AGAIN" | grep -q '"doc":true' && break
  sleep 0.5
done
[ "$(j "$AGAIN" "d['color']")" = "#00aa55" ] && ok "C1 post-restore edit persisted and reloaded" || bad "C1 $(echo "$AGAIN" | head -c 120)"

echo "=== D: hygiene ==="
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "D1 zero page errors" || bad "D1 page errors present"

$AB close >/dev/null 2>&1
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || echo "E2E: FAILURES"
exit $FAIL
