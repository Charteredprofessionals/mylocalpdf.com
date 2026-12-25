#!/bin/bash
# Task 97 E2E — the signing-bridge helper auto-starts in the background.
# The helper's HTTP layer is verified against REAL sockets by
# verify_bridge_autostart.py; here the APP side is verified end-to-end with a
# fetch stub (scripts/task97_init_mock.js) injected before first navigation,
# because headless Chrome 158 auto-denies the Local-Network-Access permission
# that real users grant once (Chrome prompt documented in bridge/README.md).
#
# S1 bridge source picked → auto-probe fires on its own (no Detect click);
#    with no helper running the one-time setup hint (--install-autostart)
#    shows and NO red error is raised for the silent probe
# S2 helper "running" (wire-contract stub on) → re-enter the panel →
#    identities auto-populate WITHOUT ever clicking "Detect token"
# S3 stub off → re-enter → the setup hint returns (no stale identities)
# S4 evidence screenshots
set -u
cd /home/z/my-project
AB="agent-browser --session task97"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
ev()  { $AB eval "$1"; }
evj() { ev "$1" | tail -1 | tr -d '"'; }

cleanup() { $AB close >/dev/null 2>&1; }
trap cleanup EXIT

$AB close >/dev/null 2>&1
$AB set viewport 1280 900 >/dev/null
$AB open http://localhost:3000 --init-script /home/z/my-project/scripts/task97_init_mock.js >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" --timeout 30000 >/dev/null 2>&1

# open a real form PDF so the DSC modal has content
ev "(async () => {
  const res = await fetch('/qa-dsc-form.pdf');
  const file = new File([await res.arrayBuffer()], 'qa-dsc-form.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "window.__pdfedit?.store?.getSnapshot()?.docLoaded === true" --timeout 30000 >/dev/null
sleep 1

open_bridge_panel() { # open modal fresh + click the USB-token source
  ev "window.__pdfedit.store.openModal('dsc')" >/dev/null
  $AB wait --fn "!!document.querySelector('.modal-card')" >/dev/null
  ev "(() => { document.querySelector('[data-testid=\"dsc-src-bridge\"]')?.click(); return 'picked'; })()" >/dev/null
}
leave_panel() { # switch back to the p12 source (resets the auto-probe guard)
  ev "(() => { document.querySelectorAll('.dsc-src-row button')[0]?.click(); return 'p12'; })()" >/dev/null
  sleep 0.3
}

# S1: no helper running (stub off) → silent auto-probe → setup hint, no red error
open_bridge_panel
$AB wait --fn "!!document.querySelector('[data-testid=\"dsc-bridge-hint\"]')" --timeout 15000 >/dev/null 2>&1
HINT=$(evj "document.querySelector('[data-testid=\"dsc-bridge-hint\"]')?.textContent || ''")
echo "$HINT" | grep -q '\-\-install-autostart' && ok "S1a setup hint names --install-autostart" || bad "S1a hint: $HINT"
echo "$HINT" | grep -q 'Chrome asks once' && ok "S1b hint warns about the one-time Chrome prompt" || bad "S1b hint missing Chrome-prompt clause"
IDENT=$(evj "document.querySelector('#dsc-bridge-id') ? 'select-shown' : 'none'")
[ "$IDENT" = "none" ] && ok "S1c no identity list without a helper" || bad "S1c identity shown: $IDENT"
ALERT=$(evj "document.querySelector('.modal-card [role=\"alert\"]')?.textContent || ''")
[ -z "$ALERT" ] && ok "S1d silent auto-probe raises no red error" || bad "S1d alert: $ALERT"
$AB screenshot /home/z/my-project/download/screenshots/task97-bridge-autostart-hint.png >/dev/null 2>&1
[ -s /home/z/my-project/download/screenshots/task97-bridge-autostart-hint.png ] && ok "S1e hint screenshot saved" || bad "S1e screenshot missing"

# S2: helper "running" (wire-contract stub on) → re-enter → auto-populated
ev "window.__task97MockOn = true; return 'mock-on';" >/dev/null 2>&1 || ev "(() => { window.__task97MockOn = true; return 'mock-on'; })()" >/dev/null
sleep 0.3
leave_panel
open_bridge_panel
$AB wait --fn "!!document.querySelector('#dsc-bridge-id')" --timeout 15000 >/dev/null 2>&1
SEL=$(evj "document.querySelector('#dsc-bridge-id') ? 'populated' : 'empty'")
[ "$SEL" = "populated" ] && ok "S2a identities auto-populated (Detect never clicked)" || bad "S2a select: $SEL"
CN=$(evj "document.querySelector('#dsc-bridge-id')?.selectedOptions[0]?.textContent || ''")
echo "$CN" | grep -q 'Mock Bridge Identity' && ok "S2b identity preselected ($CN)" || bad "S2b option: $CN"
INFO=$(evj "document.querySelector('.dsc-bridge-panel .dsc-identity .hint')?.textContent || ''")
echo "$INFO" | grep -q '1 identity(ies)' && ok "S2c info line counts 1 identity" || bad "S2c info: $INFO"
$AB screenshot /home/z/my-project/download/screenshots/task97-bridge-auto-probe.png >/dev/null 2>&1
[ -s /home/z/my-project/download/screenshots/task97-bridge-auto-probe.png ] && ok "S2d auto-probe screenshot saved" || bad "S2d screenshot missing"

# S3: helper gone (stub off) → re-enter → hint returns, no stale identity list
ev "(() => { window.__task97MockOn = false; return 'mock-off'; })()" >/dev/null
sleep 0.3
leave_panel
open_bridge_panel
$AB wait --fn "!!document.querySelector('[data-testid=\"dsc-bridge-hint\"]')" --timeout 15000 >/dev/null 2>&1
HINT2=$(evj "document.querySelector('[data-testid=\"dsc-bridge-hint\"]') ? 'hint' : 'missing'")
[ "$HINT2" = "hint" ] && ok "S3a setup hint returns after the helper dies" || bad "S3a hint: $HINT2"
IDENT2=$(evj "document.querySelector('#dsc-bridge-id') ? 'stale' : 'none'")
[ "$IDENT2" = "none" ] && ok "S3b no stale identity list" || bad "S3b stale select shown"

# F: zero page errors (hook n/a = skip, same as Tasks 93/94/96)
ERR=$(ev "(() => window.__pdfedit && window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'no-hook')()" | tail -1 | tr -d '"')
if [ "$ERR" = "0" ]; then ok "F zero page errors"; elif [ "$ERR" = "no-hook" ]; then ok "F page-error hook n/a (skipped)"; else bad "F page errors: $ERR"; fi

echo "----------------------------------------"
echo "RESULT: $PASS PASS / $FAIL FAIL"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
