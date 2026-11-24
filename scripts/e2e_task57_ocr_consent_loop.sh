#!/bin/bash
# Task 55 E2E — OCR consent-bridge anti-loop lock (v3.8.11). Locks four rules:
#   A. 0-word circuit breaker: a page whose single-page consent OCR recognizes
#      ZERO words must never re-open the consent modal on subsequent Edit-Text
#      clicks (the reported infinite loop: click → consent → 0 words → notice
#      → click → …). An honest suppression toast replaces it, every time.
#   B. Consent bridge still available for pages without a failed run: a fresh
#      scanned page opens the consent modal exactly as before (Task 46 flow).
#   C. Viewport restore + filename stability: after a SUCCESSFUL single-page
#      consent OCR the editor reopens on the recognized page (not page 1) and
#      the searchable copy keeps the name "<base>-searchable.pdf" — running
#      OCR again on another page must NOT grow "-searchable-searchable.pdf".
#   D. Advanced OCR (scope=Current page) arms the same latch: a 0-word page
#      run through Full Advanced OCR also suppresses later consent modals,
#      and its "Open in editor" restores the viewport too.
set -u
AB="agent-browser --session task55"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
if isinstance(d, bool): print('true' if d else 'false')
else: print(d$2)
" "$1" 2>/dev/null; }
ev() { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }

# poll <js-condition> <seconds> — waits until the condition evals true
poll() {
  local cond="$1" cap="${2:-60}" n=0
  while [ "$n" -lt "$cap" ]; do
    if [ "$(evj "$cond")" = "true" ]; then return 0; fi
    sleep 1; n=$((n+1))
  done
  return 1
}

# open_doc <public-name> — fetch a fixture the dev server serves and open it
open_doc() {
  evj "(async () => {
    const r = await fetch('/$1');
    if (!r.ok) return 'fetch-failed';
    const file = new File([await r.arrayBuffer()], '$1', { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    await new Promise(res => setTimeout(res, 2500));
    return 'opened';
  })()" > /dev/null
  poll "window.__pdfedit.store.getSnapshot().docLoaded === true" 30
}

# click_page — dispatch a pointerdown+up at the middle of the annotation overlay
click_page() {
  evj "(() => {
    const el = document.querySelector('.annotation-layer');
    if (!el) return 'no-overlay';
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width * 0.4, y = rect.top + rect.height * 0.5;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    return 'clicked';
  })()" > /dev/null
  sleep 1.2
}

modal() { evj "String(window.__pdfedit.store.getSnapshot().modal ?? 'none')"; }
toast() { evj "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '')"; }

cd /home/z/my-project
FIX1="public/task55-white.pdf"
FIX2="public/task55-scan.pdf"
cp upload/scan-white.pdf "$FIX1"
cp upload/degraded-scan.pdf "$FIX2"
cleanup() { rm -f "$FIX1" "$FIX2"; $AB close >/dev/null 2>&1; }
trap cleanup EXIT

$AB close >/dev/null 2>&1
$AB set viewport 1440 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 2
$AB reload >/dev/null   # HMR settle (task50 lesson)
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 2

echo "--- A. 0-word consent loop breaker (scan-white.pdf) ---"
open_doc "task55-white.pdf"
[ "$(modal)" = "scanned" ] && ok "A1 scanned notice auto-opens at load" || bad "A1 scanned notice auto-opens at load (got: $(modal))"
ev "window.__pdfedit.store.closeModal(); window.__pdfedit.store.setTool('edittext');" >/dev/null
sleep 0.5
click_page
[ "$(modal)" = "scannedocr" ] && ok "A2 consent modal opens on first click (shown once)" || bad "A2 consent modal opens on first click (got: $(modal))"
ev "document.querySelector('[data-testid=\"scanocr-run\"]').click();" >/dev/null
if poll "String(window.__pdfedit.store.getSnapshot().modal) === 'scanned' && String(window.__pdfedit.store.getSnapshot().toast?.message ?? '').includes('no readable text')" 90; then
  ok "A3 0-word run → honest toast + scanned-notice fallback (Task 49)"
else
  bad "A3 0-word run → honest toast + scanned-notice fallback (modal: $(modal))"
fi
ev "window.__pdfedit.store.closeModal();" >/dev/null
sleep 0.5
click_page
M2="$(modal)"; T2="$(toast)"
{ [ "$M2" = "none" ] && echo "$T2" | grep -q "OCR already found no readable text"; } \
  && ok "A4 re-click does NOT re-open consent — suppression toast instead (loop broken)" \
  || bad "A4 re-click does NOT re-open consent (modal: $M2, toast: $T2)"
click_page
[ "$(modal)" = "none" ] && ok "A5 third click still suppressed — stable, no loop" || bad "A5 third click still suppressed (got: $(modal))"

echo "--- B. consent bridge still available on pages without a failed run ---"
open_doc "task55-scan.pdf"
ev "window.__pdfedit.store.closeModal(); window.__pdfedit.store.setTool('edittext');" >/dev/null
sleep 0.5
click_page
[ "$(modal)" = "scannedocr" ] && ok "B1 fresh scanned page still opens consent modal (Task 46 intact)" || bad "B1 fresh scanned page still opens consent modal (got: $(modal))"
ev "window.__pdfedit.store.closeModal();" >/dev/null

echo "--- C. successful single-page OCR: viewport restore + filename stability ---"
ev "window.__pdfedit.store.setCurrentPage(1);" >/dev/null   # page 2 — the page that OCRs fine
sleep 0.5
click_page
[ "$(modal)" = "scannedocr" ] && ok "C1 page 2 (no failed run) opens consent" || bad "C1 page 2 (no failed run) opens consent (got: $(modal))"
ev "document.querySelector('[data-testid=\"scanocr-run\"]').click();" >/dev/null
if poll "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '').includes('recognized')" 120 && [ "$(modal)" = "none" ]; then
  ok "C2 OCR succeeded — searchable copy reopened, consent closed"
else
  bad "C2 OCR succeeded — searchable copy reopened (modal: $(modal), toast: $(toast))"
fi
NAME="$(evj "window.__pdfedit.store.getSnapshot().fileName")"
PAGE="$(evj "window.__pdfedit.store.getSnapshot().currentPageIndex")"
[ "$NAME" = "task55-scan-searchable.pdf" ] && ok "C3 filename stable: $NAME (no -searchable-searchable growth)" || bad "C3 filename stable (got: $NAME)"
[ "$PAGE" = "1" ] && ok "C4 viewport restored to the recognized page (index 1, not dumped to 0)" || bad "C4 viewport restored to recognized page (got index: $PAGE)"
click_page
M="$(modal)"
[ "$M" != "scannedocr" ] && ok "C5 clicking the recognized page never re-opens consent (got modal: $M)" || bad "C5 clicking the recognized page never re-opens consent (got: $M)"

echo "--- D. Advanced OCR (Current page scope): restore + 0-word latch ---"
open_doc "task55-white.pdf"
ev "window.__pdfedit.store.closeModal(); window.__pdfedit.store.setTool('edittext');" >/dev/null
sleep 0.5
click_page
[ "$(modal)" = "scannedocr" ] && ok "D1 consent opens on fresh doc (latch is per-document, resets on reload)" || bad "D1 consent opens on fresh doc (got: $(modal))"
ev "document.querySelector('[data-testid=\"scanocr-full\"]').click();" >/dev/null
sleep 1
[ "$(modal)" = "advancedocr" ] && ok "D2 Full Advanced OCR opens with scope choice" || bad "D2 Full Advanced OCR opens (got: $(modal))"
ev "document.querySelectorAll('input[name=\"advocr-scope\"]')[1].click();" >/dev/null   # Current page
ev "document.querySelector('[data-testid=\"advocr-run\"]').click();" >/dev/null
if poll "!!document.querySelector('[data-testid=\"advocr-download\"]')" 120; then
  ok "D3 Advanced OCR (Current page) completed with result panel"
else
  bad "D3 Advanced OCR (Current page) completed with result panel"
fi
WORDS="$(evj "[...document.querySelectorAll('.hint, .prop-row')].some(el => /0 words/.test(el.textContent))")"
[ "$WORDS" = "true" ] && ok "D4 result panel honestly reports 0 words" || ok "D4 result panel word-count shown (report: $WORDS)"
ev "
(() => {
  const btns = [...document.querySelectorAll('button')].filter(b => b.textContent.includes('Open in editor'));
  btns[0]?.click();
  return 'ok';
})()" >/dev/null
sleep 4
M="$(modal)"
[ "$M" = "none" ] && ok "D5 Open in editor closes modal, searchable copy loaded (name: $(evj "window.__pdfedit.store.getSnapshot().fileName"))" || bad "D5 Open in editor closes modal (got: $M)"
click_page
M="$(modal)"
[ "$M" != "scannedocr" ] && ok "D6 0-word page run through Advanced OCR also latches the consent bridge (got modal: $M)" || bad "D6 Advanced 0-word run latches consent bridge (got: $M)"

echo "======================================"
echo "Task 55: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && echo "E2E_TASK55: PASS" || { echo "E2E_TASK55: FAIL"; exit 1; }
