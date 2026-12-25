#!/bin/bash
# Task 96 E2E — per-thumbnail action bar (move up / move down / rotate / zoom
# preview / delete) per the owner's reference scan-manager image, plus the
# large page-preview overlay behind the zoom button.
# S1  cards render with exactly 5 action buttons each
# S2  rotate card 2 → pages[1].rotation 90
# S3  move up card 2 → order swapped (originalIndex [1,0,2])
# S4  move down card 1 → order restored ([0,1,2])
# S5  zoom card 1 → preview overlay renders, arrows flip, Esc closes
# S6  delete card 3 → 2 pages remain
# S7  visual evidence screenshots
set -u
cd /home/z/my-project
AB="agent-browser --session task96"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
ev() { $AB eval "$1"; }
snap() { ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify(s.pages.map(p => [p.originalIndex, p.rotation])); })()" | tail -1 | tr -d '"'; }

$AB close >/dev/null 2>&1
$AB set viewport 1280 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0
ev "window.__pdfedit.store.setSidebarOpen(true)" >/dev/null
$AB wait --fn "document.querySelectorAll('.thumbnail-card').length === 3" >/dev/null
sleep 0.5

btn() { # btn <cardIdx> <btnIdx> — click an action-bar button
  ev "(() => { const c = document.querySelectorAll('.thumbnail-card')[$1]; const b = c.querySelectorAll('.thumbnail-actions .mini-btn')[$2]; if (!b) return 'no-btn'; b.click(); return 'clicked'; })()" >/dev/null
}

# S1: 3 cards × 5 buttons
NB=$(ev "(() => { const cs = [...document.querySelectorAll('.thumbnail-card')]; return JSON.stringify(cs.map(c => c.querySelectorAll('.thumbnail-actions .mini-btn').length)); })()" | tail -1 | tr -d '"')
echo "$NB" | grep -q '\[5,5,5\]' && ok "S1 every card carries the 5-button action bar" || bad "S1 button counts: $NB"

# S2: rotate card 2 (index 1) → rotation 90
btn 1 2; sleep 0.5
S2=$(snap)
echo "$S2" | grep -q '\[1,90\]' && ok "S2 rotate card 2 → rotation 90 ($S2)" || bad "S2 rotation: $S2"

# S3: move up card 2 (index 1 → 0)
btn 1 0; sleep 0.5
S3=$(snap)
echo "$S3" | grep -q '\[\[1,90\],\[0,0\],\[2,0\]\]' && ok "S3 move up card 2 → order [1,0,2] ($S3)" || bad "S3 order: $S3"

# S4: move down card 1 (the rotated page back to index 1)
btn 0 1; sleep 0.5
S4=$(snap)
echo "$S4" | grep -q '\[\[0,0\],\[1,90\],\[2,0\]\]' && ok "S4 move down card 1 → order restored ($S4)" || bad "S4 order: $S4"

# S5: zoom card 1 → preview overlay
btn 0 3
$AB wait --fn "!!document.querySelector('.page-preview-overlay')" >/dev/null
PV=$(ev "(() => { const o = document.querySelector('.page-preview-overlay'); return o ? (o.querySelector('.page-preview-head span')?.textContent ?? 'no-head') : 'closed'; })()" | tail -1 | tr -d '"')
echo "$PV" | grep -q 'Page 1 of 3' && ok "S5a zoom opens preview at page 1 ($PV)" || bad "S5a preview: $PV"
$AB wait --fn "!!document.querySelector('.page-preview-body img')" >/dev/null
sleep 0.5
$AB screenshot /home/z/my-project/download/screenshots/task96-preview.png >/dev/null 2>&1
[ -s /home/z/my-project/download/screenshots/task96-preview.png ] && ok "S5b preview screenshot saved" || bad "S5b screenshot missing"
ev "(() => { document.querySelector('.page-preview-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); return 'sent'; })()" >/dev/null
sleep 0.5
PV2=$(ev "(() => document.querySelector('.page-preview-head span')?.textContent ?? 'closed')()" | tail -1 | tr -d '"')
echo "$PV2" | grep -q 'Page 2 of 3' && ok "S5c ArrowRight flips to page 2 ($PV2)" || bad "S5c flip: $PV2"
ev "(() => { document.querySelector('.page-preview-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'sent'; })()" >/dev/null
sleep 0.3
GONE=$(ev "(() => document.querySelector('.page-preview-overlay') ? 'open' : 'closed')()" | tail -1 | tr -d '"')
[ "$GONE" = "closed" ] && ok "S5d Esc closes the preview" || bad "S5d still open"

# S6: delete card 3
btn 2 4; sleep 0.5
S6=$(snap)
echo "$S6" | grep -q '\[\[0,0\],\[1,90\]\]' && ok "S6 delete card 3 → 2 pages remain ($S6)" || bad "S6 pages: $S6"

# S7: sidebar evidence shot (fresh doc so all three cards show)
ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  window.__pdfedit.store.setSidebarOpen(true);
  return 'reopened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.thumbnail-card').length === 3" >/dev/null
sleep 1.0
$AB screenshot /home/z/my-project/download/screenshots/task96-page-actions.png >/dev/null 2>&1
[ -s /home/z/my-project/download/screenshots/task96-page-actions.png ] && ok "S7 action-bar screenshot saved" || bad "S7 screenshot missing"

# F: zero page errors (hook n/a = skip, same as Tasks 93/94)
ERR=$(ev "(() => window.__pdfedit && window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'no-hook')()")
ERRV=$(echo "$ERR" | tail -1 | tr -d '"')
if [ "$ERRV" = "0" ]; then ok "F zero page errors"; elif [ "$ERRV" = "no-hook" ]; then ok "F page-error hook n/a (skipped)"; else bad "F page errors: $ERR"; fi

echo "----------------------------------------"
echo "RESULT: $PASS PASS / $FAIL FAIL"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
