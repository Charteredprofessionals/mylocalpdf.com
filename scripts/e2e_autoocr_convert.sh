#!/bin/bash
# Task 25 E2E — auto-OCR before conversion: a textless (scanned) PDF is
# OCR-recognized automatically when converting to DOCX/EPUB, the pre-pass is
# VISIBLE (audit + toast path), and the chosen OCR language persists.
set -u
AB="agent-browser --session autoocr"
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
$AB set viewport 1400 900 >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1
# fresh session (no persisted restore) + bundled eng for a fully offline run
$AB eval "(() => (async () => { const rq = indexedDB.open('keyval-store'); await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); }); const db = rq.result; if (db.objectStoreNames.contains('keyval')) { await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); }); } db.close(); return 'flushed'; })())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
OPENED=$($AB eval "(() => (async () => {
  const res = await fetch('/degraded-scan.pdf');
  const file = new File([await res.arrayBuffer()], 'scan.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  for (let i = 0; i < 20; i++) { if (window.__pdfedit.store.getSnapshot().docLoaded) break; await new Promise(r => setTimeout(r, 500)); }
  return JSON.stringify({ ok: window.__pdfedit.store.getSnapshot().docLoaded });
})())()")
[ "$(j "$OPENED" "d['ok']")" = "True" ] && ok "scan fixture opened" || bad "open: $OPENED"

echo "=== A: the fixture is genuinely textless ==="
PT=$($AB eval "(() => (async () => { const r = await window.__pdfedit.debugPageText(); return JSON.stringify({ len: r.text.length }); })())()")
[ "$(j "$PT" "d['len']")" = "0" ] && ok "A1 page-1 text layer is empty (scanned)" || bad "A1 $(echo "$PT" | head -c 120)"

echo "=== B: OCR language selection persists (drives conversions) ==="
$AB eval "window.__pdfedit.store.setOcrLanguage('deu')" >/dev/null
sleep 0.8 # persist debounce (350ms) must flush before the reload
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
sleep 1.5
LANGV=$($AB eval "window.__pdfedit.store.getSnapshot().ocrLanguage" | tr -d '"')
[ "$LANGV" = "deu" ] && ok "B1 ocrLanguage persisted across reload (deu)" || bad "B1 lang=$LANGV"
# re-open the scan fixture for the conversion sections
$AB eval "(() => (async () => {
  const res = await fetch('/degraded-scan.pdf');
  const file = new File([await res.arrayBuffer()], 'scan.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  for (let i = 0; i < 20; i++) { if (window.__pdfedit.store.getSnapshot().docLoaded) break; await new Promise(r => setTimeout(r, 500)); }
  return 'ok';
})())()" >/dev/null 2>&1
sleep 1
$AB eval "window.__pdfedit.store.setOcrLanguage('eng')" >/dev/null; sleep 0.8

echo "=== C: DOCX conversion auto-OCRs the scanned pages ==="
DOCX=$($AB eval "(() => (async () => JSON.stringify(await window.__pdfedit.debugConvertDocx()))())()")
DERR=$(j "$DOCX" "d.get('error','')")
DLEN=$(j "$DOCX" "d.get('textLen',0)")
DPRE=$(j "$DOCX" "d.get('preview','')")
[ -z "$DERR" ] && [ "$DLEN" -gt 200 ] 2>/dev/null && ok "C1 DOCX from scan carries OCRed text ($DLEN chars)" || { bad "C1 err=$DERR len=$DLEN"; echo "RAW: $(echo "$DOCX" | head -c 200)"; }
echo "$DPRE" | grep -qi "quick brown fox" && ok "C2 recognized prose present ('quick brown fox')" || bad "C2 preview: $(echo "$DPRE" | head -c 120)"
echo "$DPRE" | grep -q "48291" && ok "C3 recognized digits present ('48291')" || bad "C3 no digits in preview"

echo "=== D: EPUB conversion auto-OCRs the scanned pages ==="
EPUB=$($AB eval "(() => (async () => JSON.stringify(await window.__pdfedit.debugConvertEpub()))())()")
EERR=$(j "$EPUB" "d.get('error','')")
ELEN=$(j "$EPUB" "d.get('textLen',0)")
EPRE=$(j "$EPUB" "d.get('preview','')")
[ -z "$EERR" ] && [ "$ELEN" -gt 200 ] 2>/dev/null && ok "D1 EPUB from scan carries OCRed text ($ELEN chars)" || { bad "D1 err=$EERR len=$ELEN"; echo "RAW: $(echo "$EPUB" | head -c 200)"; }
echo "$EPRE" | grep -qi "quick brown fox" && ok "D2 recognized prose present in chapters" || bad "D2 preview: $(echo "$EPRE" | head -c 120)"

echo "=== E: real UI path — pre-pass is visible (audit) + zero errors ==="
# open the Export menu and click Word document (.docx) — exercises the
# countTextlessPages pre-pass + toast + audit entry
$AB eval "window.__pdfedit.store.setSection('export')" >/dev/null; sleep 0.4
# open the Convert dropdown, then click the Word entry
$AB eval "(() => { const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith('Convert')); btn?.click(); return btn ? 'menu-open' : 'no-menu'; })()" >/dev/null; sleep 0.4
$AB eval "(() => { const btn = [...document.querySelectorAll('button')].find(b => /Word document \(.docx\)/.test(b.textContent ?? '')); btn?.click(); return btn ? 'clicked' : 'missing'; })()" >/dev/null
# conversion with OCR takes a while — wait for the audit entry
AUD=""
for i in 1 2 3 4 5 6 7 8; do
  sleep 4
  AUD=$($AB eval "JSON.stringify(window.__pdfedit.audit().filter(a => a.includes('convert-autocr')).join(' | '))")
  echo "$AUD" | grep -q "textless" && break
done
echo "$AUD" | grep -q "convert-autocr" && ok "E1 pre-pass audited: $(echo "$AUD" | grep -o 'convert-autocr[^"]*')" || bad "E1 no convert-autocr audit entry: $(echo "$AUD" | head -c 160)"
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "E2 zero page errors" || bad "E2 page errors present"

$AB close >/dev/null 2>&1
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || echo "E2E: FAILURES"
exit $FAIL
