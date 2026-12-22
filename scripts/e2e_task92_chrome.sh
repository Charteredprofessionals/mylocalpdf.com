#!/bin/bash
# Task 92 E2E — more-canvas UI: interactive status bar (page nav + zoom + fit),
# floating page-ops pill, collapsible tool row, immersive chrome-hide.
# Locks: Task 28 (.page-bar rotate buttons), status-bar presence, pref persistence.
set -u
AB="agent-browser --session task92"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
lines = [l for l in sys.argv[1].strip().splitlines() if l.strip()]
raw = lines[-1] if lines else ''
try:
    d = json.loads(raw)
except Exception:
    d = raw
if isinstance(d, str):
    try:
        d = json.loads(d)
    except Exception:
        pass
print(d)
" "$1"; }
ev() { $AB eval "$1"; }

cd /home/z/my-project
OUT=$(mktemp -d)
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

ev "(async () => {
  const res = await fetch('/qa-mixed-scan.pdf');
  const file = new File([await res.arrayBuffer()], 'qa-mixed-scan.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0
# qa-mixed-scan is a SCANNED doc — the load-time scanned notice modal opens
# and, per U-04, an open modal owns every keyboard shortcut. Close it so the
# Escape/H keyboard checks below exercise the real handlers.
ev "window.__pdfedit.store.closeModal()" >/dev/null
sleep 0.2

# ---- A: status bar is the canonical nav/zoom home ----
ZB=$(ev "(() => { const b=document.querySelector('.status-bar button[aria-label=\"Zoom in\"]'); return !!b; })()")
[ "$(j "$ZB" "")" = "True" ] && ok "A1 status bar has Zoom in" || bad "A1 status-bar zoom-in missing"
JP=$(ev "(() => { const i=document.querySelector('.status-bar .page-input'); return !!i; })()")
[ "$(j "$JP" "")" = "True" ] && ok "A2 status bar has page jump input" || bad "A2 page-input not in status bar"
PB_ROT=$(ev "(() => { const b=document.querySelector('.page-bar button[aria-label=\"Rotate clockwise\"]'); return !!b; })()")
[ "$(j "$PB_ROT" "")" = "True" ] && ok "A3 page-bar pill keeps Rotate CW (Task 28 lock)" || bad "A3 page-bar rotate missing"
PBROT_ORG=$(ev "(() => !!document.querySelector('.page-bar button[aria-label=\"Rotate counterclockwise\"]'))()")
[ "$(j "$PBROT_ORG" "")" = "True" ] && ok "A4 page-bar pill keeps Rotate CCW" || bad "A4 page-bar rotate ccw missing"
FLOAT=$(ev "(() => { const f=document.querySelector('.page-bar-float'); const b=document.querySelector('.page-bar'); return !!(f && b && f.contains(b)); })()")
[ "$(j "$FLOAT" "")" = "True" ] && ok "A5 page pill floats inside zero-height wrapper" || bad "A5 float wrapper missing"
Z0R=$(ev "(() => window.__pdfedit.store.getSnapshot().zoom)()")
Z0=$(j "$Z0R" "")
ev "document.querySelector('.status-bar button[aria-label=\"Zoom in\"]').click()" >/dev/null
sleep 0.4
Z1R=$(ev "(() => window.__pdfedit.store.getSnapshot().zoom)()")
Z1=$(j "$Z1R" "")
ZTR=$(ev "(() => document.querySelector('.status-bar .zoom-value').textContent.trim())()")
ZT=$(j "$ZTR" "")
[ "$Z0" = "1" ] && [ "$Z1" = "1.2" ] && [ "$ZT" = "120%" ] && ok "A6 zoom-in click works (1 -> 1.2, shows $ZT)" || bad "A6 zoom click ($Z0 -> $Z1, $ZT)"
ev "document.querySelector('.status-bar button[aria-label=\"Next page\"]').click()" >/dev/null
sleep 0.5
PGR=$(ev "(() => window.__pdfedit.store.getSnapshot().currentPageIndex)()")
PG=$(j "$PGR" "")
[ "$PG" = "1" ] && ok "A7 next-page click jumps to page 2" || bad "A7 page jump (idx $PG)"

# ---- B: collapsible tool row (persisted) ----
ev "window.__pdfedit.store.setSection('view')" >/dev/null
sleep 0.2
ev "document.querySelector('[data-testid=\"toggle-toolbars\"]').click()" >/dev/null
sleep 0.2
COLL=$(ev "(() => { const m=document.querySelector('.main-column'); const t=document.querySelector('div[aria-label=\"View tools\"]'); return m.classList.contains('toolbars-collapsed') && (t === null || t.offsetParent === null); })()")
[ "$(j "$COLL" "")" = "True" ] && ok "B1 chevron collapses the tool row" || bad "B1 collapse failed"
PREF=$(ev "(() => { const p=JSON.parse(localStorage.getItem('pdfedito_prefs')||'{}'); return p.toolbarsCollapsed === true; })()")
[ "$(j "$PREF" "")" = "True" ] && ok "B2 collapsed pref persisted to localStorage" || bad "B2 pref not saved"
ev "document.querySelector('[data-testid=\"toggle-toolbars\"]').click()" >/dev/null
sleep 0.2
REST=$(ev "(() => { const t=document.querySelector('div[aria-label=\"View tools\"]'); return !!t && t.offsetParent !== null; })()")
[ "$(j "$REST" "")" = "True" ] && ok "B3 chevron restores the tool row" || bad "B3 restore failed"

# ---- C: immersive view ----
ev "window.__pdfedit.store.setSection('view')" >/dev/null
ev "document.querySelector('[data-testid=\"toggle-immersive\"]').click()" >/dev/null
sleep 0.2
HID=$(ev "(() => { const a=document.querySelector('.app-container'); const h=document.querySelector('.app-header'); const s=document.querySelector('.status-bar'); return a.classList.contains('chrome-hidden') && h.offsetParent === null && s.offsetParent === null; })()")
[ "$(j "$HID" "")" = "True" ] && ok "C1 immersive hides header + tool row + status bar" || bad "C1 immersive hide failed"
HS=$(ev "(() => !!document.querySelector('.immersive-hotspot'))()")
[ "$(j "$HS" "")" = "True" ] && ok "C2 restore hotspot strip present" || bad "C2 hotspot missing"
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))" >/dev/null
sleep 0.2
ESC=$(ev "(() => !document.querySelector('.app-container').classList.contains('chrome-hidden') && document.querySelector('.app-header').offsetParent !== null)()")
[ "$(j "$ESC" "")" = "True" ] && ok "C3 Escape restores chrome" || bad "C3 Escape restore failed"
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))" >/dev/null
sleep 0.2
HON=$(ev "(() => document.querySelector('.app-container').classList.contains('chrome-hidden'))()")
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))" >/dev/null
sleep 0.2
HOFF=$(ev "(() => !document.querySelector('.app-container').classList.contains('chrome-hidden'))()")
[ "$(j "$HON" "")" = "True" ] && [ "$(j "$HOFF" "")" = "True" ] && ok "C4 H toggles immersive both ways" || bad "C4 H toggle ($HON/$HOFF)"

# ---- D: fit button + zero page errors ----
ev "document.querySelector('.status-bar button[aria-label=\"Fit width\"]').click()" >/dev/null
sleep 0.3
FIT=$(ev "(() => { const z=document.querySelector('.status-bar .zoom-value').textContent.trim(); return z !== '120%' && z.endsWith('%'); })()")
[ "$(j "$FIT" "")" = "True" ] && ok "D1 fit-width recalculates zoom" || bad "D1 fit-width failed"
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "D2 zero page errors" || bad "D2 page errors present"

rm -rf "$OUT"
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || { echo "E2E: FAILURES"; exit 1; }
