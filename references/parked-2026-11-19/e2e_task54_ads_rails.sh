#!/bin/bash
# Task 54 E2E — Welcome-screen ad rails (v3.8.8). Locks five rules:
#   A. Default build (no ad env): ZERO ad DOM on the welcome screen — no
#      banner, no rails, no AdSense nodes (ADR-0001 default unchanged).
#   B. Seam (sessionStorage.adsTestRails=1): left+right rail placeholders
#      render with captions + testids, NO <ins.adsbygoogle> (no network).
#   C. Rails hide below 1280px viewport (CSS media query) while mounted.
#   D. The editing workspace is AD-FREE: after opening a document, no
#      .ads-rail / .ads-banner / .adsbygoogle node exists anywhere.
#   E. Seam removal restores the default layout (no .with-rails).
set -u
AB="agent-browser --session adsrails"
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
adcount() { evj "document.querySelectorAll('.ads-rail, .ads-banner, ins.adsbygoogle').length"; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1440 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 3
$AB reload >/dev/null   # HMR settle
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB wait --fn "!!document.querySelector('.welcome-screen')" >/dev/null
sleep 1
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

# ---------- A: default build has zero ad DOM ----------
A=$(adcount)
[ "$A" = "0" ] && ok "A1 default welcome: 0 ad nodes" || bad "A1 ad nodes=$A"
CLS=$(evj "document.querySelector('.welcome-screen')?.classList.contains('with-rails') || false")
[ "$CLS" = "false" ] && ok "A2 no with-rails class by default" || bad "A2 class=$CLS"

# ---------- B: seam renders rail placeholders, no AdSense network DOM ------
ev "sessionStorage.setItem('adsTestRails','1'); 'set'" >/dev/null
$AB reload >/dev/null
$AB wait --fn "!!document.querySelector('.welcome-screen')" >/dev/null
sleep 1.5
L=$(evj "!!document.querySelector('[data-testid=\"ads-rail-left\"]')")
R=$(evj "!!document.querySelector('[data-testid=\"ads-rail-right\"]')")
INS=$(evj "document.querySelectorAll('ins.adsbygoogle').length")
CAP=$(evj "[...document.querySelectorAll('.ads-rail .ads-caption')].every(c => c.textContent.trim() === 'Advertisement')")
[ "$L" = "true" ] && [ "$R" = "true" ] && ok "B1 seam: left+right rail placeholders mounted" || bad "B1 left=$L right=$R"
[ "$INS" = "0" ] && ok "B2 no AdSense <ins> units (placeholder only)" || bad "B2 ins=$INS"
[ "$CAP" = "true" ] && ok "B3 both rails captioned 'Advertisement'" || bad "B3 caption=$CAP"
CLS=$(evj "document.querySelector('.welcome-screen')?.classList.contains('with-rails') || false")
[ "$CLS" = "true" ] && ok "B4 with-rails layout class active" || bad "B4 class=$CLS"
GEO=$(evj "(() => { const l = document.querySelector('[data-testid=\"ads-rail-left\"]')?.getBoundingClientRect(); const c = document.querySelector('.welcome-center')?.getBoundingClientRect(); const r = document.querySelector('[data-testid=\"ads-rail-right\"]')?.getBoundingClientRect(); return l && c && r ? (l.left < c.left && c.right < r.left && l.width === 160 && r.width === 160) : null; })()")
[ "$GEO" = "true" ] && ok "B5 geometry: 160px rails strictly flanking center" || bad "B5 geo=$GEO"

# ---------- C: below 1280px rails hide (CSS) but stay mounted --------------
$AB set viewport 1000 800 >/dev/null
sleep 0.6
HID=$(evj "(() => { const l = document.querySelector('[data-testid=\"ads-rail-left\"]'); return l ? getComputedStyle(l).display === 'none' : null; })()")
[ "$HID" = "true" ] && ok "C1 rails display:none at 1000px viewport" || bad "C1 hidden=$HID"
$AB set viewport 1440 900 >/dev/null
sleep 0.6
VIS=$(evj "(() => { const l = document.querySelector('[data-testid=\"ads-rail-left\"]'); return l ? getComputedStyle(l).display === 'flex' : null; })()")
[ "$VIS" = "true" ] && ok "C2 rails display:flex back at 1440px" || bad "C2 vis=$VIS"

# ---------- D: editor is ad-free --------------------------------------------
ev "(async () => { const res = await fetch('/test-doc.pdf'); const f = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' }); await window.__pdfedit.store.openFile(f); return 'opened'; })()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.5
ED=$(adcount)
[ "$ED" = "0" ] && ok "D1 editor DOM: 0 ad nodes anywhere" || bad "D1 ad nodes=$ED"
WS=$(evj "!!document.querySelector('.welcome-screen')")
[ "$WS" = "false" ] && ok "D2 welcome stage unmounted (rails gone with it)" || bad "D2 welcome=$WS"

# ---------- E: seam removal restores default --------------------------------
ev "sessionStorage.removeItem('adsTestRails'); 'removed'" >/dev/null
$AB reload >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB wait --fn "!!document.querySelector('.welcome-screen')" >/dev/null
sleep 1.5
E=$(adcount)
ECLS=$(evj "document.querySelector('.welcome-screen')?.classList.contains('with-rails') || false")
[ "$E" = "0" ] && [ "$ECLS" = "false" ] && ok "E1 seam removed: default layout restored" || bad "E1 nodes=$E class=$ECLS"

# ---------- H: zero page/console errors -------------------------------------
ERR=$($AB errors 2>/dev/null | wc -l)
[ "$ERR" -eq 0 ] && ok "H1 zero page errors" || bad "H1 errors=$ERR"

echo "---- task54 ads rails: $PASS pass / $FAIL fail ----"
[ "$FAIL" -eq 0 ]
