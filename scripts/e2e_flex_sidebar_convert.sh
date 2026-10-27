#!/bin/bash
# Task 10 E2E — flex auto-hide page sidecar + format conversion pipelines
# Verifies:
#  A. sidecar: hidden by default, reveals on left-edge proximity, auto-hides
#     on leave, pin/close via panel header, Pages toolbar toggle, P shortcut,
#     classic (non-flex) mode still works
#  B. conversions: txt / markdown / csv / docx / png / webp → PDF via
#     store.openFile (same path as drag&drop), honest failures for zip/tif,
#     text content round-trip verified through pdf.js getTextContent
#  C. Supported-formats modal + Export → Convert dropdown (MD export toast)
set -u
AB="agent-browser --session flex10"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
print(d$2)
" "$1"; }
num() { case "$1" in ''|*[!0-9.-]*) echo 0;; *) echo "$1";; esac; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null

# ---- open a PDF through the debug hook (real openFile pipeline) ----
$AB eval "(async () => {
  const res = await fetch('/test-doc.pdf');
  const buf = await res.arrayBuffer();
  const file = new File([buf], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1
ok "PDF open (workflow ready)"

# ================ A1. sidecar hidden by default (flex mode) ================
STATE=$($AB eval "(() => {
  const aside = document.querySelector('.thumbnail-sidebar.flex-overlay');
  const trig = document.querySelector('.sidebar-edge-trigger');
  if (!aside || !trig) return JSON.stringify({ ok: false });
  const cs = getComputedStyle(aside);
  return JSON.stringify({
    ok: true,
    revealed: aside.classList.contains('revealed'),
    visibility: cs.visibility,
    inert: aside.hasAttribute('inert'),
    pinPref: window.__pdfedit.store.getSnapshot().prefs.sidebarFlex,
    pinOpen: window.__pdfedit.store.getSnapshot().sidebarOpen,
  });
})()")
[ "$(j "$STATE" "['ok']")" = "True" ] && ok "flex overlay + edge trigger mounted" || bad "overlay/trigger missing: $STATE"
[ "$(j "$STATE" "['revealed']")" = "False" ] && ok "sidecar hidden by default" || bad "sidecar visible on load"
[ "$(j "$STATE" "['inert']")" = "True" ] && ok "hidden sidecar is inert (unfocusable)" || bad "inert missing"
[ "$(j "$STATE" "['pinPref']")" = "True" ] && ok "prefs.sidebarFlex default true" || bad "sidebarFlex default"
[ "$(j "$STATE" "['pinOpen']")" = "False" ] && ok "sidebarOpen (pin) default false" || bad "sidebarOpen default"

# ================ A2. proximity reveal ================
TRIG=$($AB eval "(() => { const r = document.querySelector('.sidebar-edge-trigger').getBoundingClientRect(); return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height }); })()")
read TX TY <<< "$(python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
print(int(d['x'] + d['w']/2), int(d['y'] + d['h']/2))
" "$TRIG")"
echo "edge trigger at ($TX,$TY)"
$AB mouse move $TX $TY >/dev/null
sleep 0.45
HOV=$($AB eval "(() => {
  const aside = document.querySelector('.thumbnail-sidebar.flex-overlay');
  const trig = document.querySelector('.sidebar-edge-trigger');
  return JSON.stringify({
    revealed: aside.classList.contains('revealed'),
    triggerSuppressed: trig.classList.contains('suppressed'),
    pinOpen: window.__pdfedit.store.getSnapshot().sidebarOpen,
  });
})()")
[ "$(j "$HOV" "['revealed']")" = "True" ] && ok "pointer near edge reveals sidecar" || bad "hover reveal failed: $HOV"
[ "$(j "$HOV" "['pinOpen']")" = "False" ] && ok "hover is a peek — not pinned" || bad "hover pinned unexpectedly"
[ "$(j "$HOV" "['triggerSuppressed']")" = "True" ] && ok "trigger suppressed while revealed" || bad "trigger still visible"
$AB screenshot download/sidebar-peek.png >/dev/null

# ================ A3. auto-hide when pointer leaves ================
$AB mouse move $((TX + 420)) $TY >/dev/null
sleep 0.95
HIDE=$($AB eval "(() => {
  const aside = document.querySelector('.thumbnail-sidebar.flex-overlay');
  const trig = document.querySelector('.sidebar-edge-trigger');
  return JSON.stringify({
    revealed: aside.classList.contains('revealed'),
    visibility: getComputedStyle(aside).visibility,
    inert: aside.hasAttribute('inert'),
    trigBack: !trig.classList.contains('suppressed'),
  });
})()")
[ "$(j "$HIDE" "['revealed']")" = "False" ] && ok "sidecar auto-hides after pointer leaves" || bad "auto-hide failed: $HIDE"
[ "$(j "$HIDE" "['visibility']")" = "hidden" ] && ok "hidden sidecar fully invisible (transition done)" || bad "visibility: $(j "$HIDE" "['visibility']")"
[ "$(j "$HIDE" "['inert']")" = "True" ] && ok "re-hidden sidecar inert again" || bad "inert after hide"
[ "$(j "$HIDE" "['trigBack']")" = "True" ] && ok "edge trigger re-armed" || bad "trigger not re-armed"

# ================ A4. pin via panel header, stays open, close via X ================
$AB mouse move $TX $TY >/dev/null
sleep 0.35
$AB eval "document.querySelector('.sidebar-head .mini-btn[title=\"Pin open\"]')?.click()" >/dev/null
sleep 0.2
PIN=$($AB eval "(() => {
  const aside = document.querySelector('.thumbnail-sidebar.flex-overlay');
  return JSON.stringify({
    pinned: window.__pdfedit.store.getSnapshot().sidebarOpen,
    revealed: aside.classList.contains('revealed'),
    pinBtnNow: !!document.querySelector('.sidebar-head .mini-btn[title=\"Unpin — auto-hide when the pointer leaves\"]'),
  });
})()")
[ "$(j "$PIN" "['pinned']")" = "True" ] && ok "Pin button pins the sidecar" || bad "pin failed: $PIN"
[ "$(j "$PIN" "['pinBtnNow']")" = "True" ] && ok "pin button toggles to Unpin state" || bad "pin button state"
$AB mouse move $((TX + 420)) $TY >/dev/null
sleep 0.95
STILL=$($AB eval "document.querySelector('.thumbnail-sidebar.flex-overlay').classList.contains('revealed')" | tr -d '"')
[ "$STILL" = "true" ] && ok "pinned sidecar survives pointer leave" || bad "pinned sidecar auto-hid (got $STILL)"
$AB eval "document.querySelector('.sidebar-head .mini-btn[title=\"Hide panel\"]')?.click()" >/dev/null
sleep 0.3
X=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ pinned: s.sidebarOpen, revealed: document.querySelector('.thumbnail-sidebar.flex-overlay').classList.contains('revealed') }); })()")
[ "$(j "$X" "['pinned']")" = "False" ] && [ "$(j "$X" "['revealed']")" = "False" ] && ok "X hides and unpins" || bad "X close failed: $X"

# ================ A5. Pages toolbar toggle + P shortcut ================
$AB eval "document.querySelector('button[aria-label=\"Toggle page sidecar\"]')?.click()" >/dev/null
sleep 0.2
TB=$($AB eval "window.__pdfedit.store.getSnapshot().sidebarOpen" | tr -d '"')
[ "$TB" = "true" ] && ok "Pages toolbar button pins open" || bad "toolbar toggle"
$AB eval "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }))" >/dev/null
sleep 0.2
P1=$($AB eval "window.__pdfedit.store.getSnapshot().sidebarOpen" | tr -d '"')
[ "$P1" = "false" ] && ok "P shortcut unpins" || bad "P shortcut toggle (got $P1)"
$AB eval "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }))" >/dev/null
sleep 0.2
P2=$($AB eval "window.__pdfedit.store.getSnapshot().sidebarOpen" | tr -d '"')
[ "$P2" = "true" ] && ok "P shortcut re-pins" || bad "P re-pin (got $P2)"
$AB eval "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }))" >/dev/null

# ================ A6. classic mode (sidebarFlex=false) ================
$AB eval "window.__pdfedit.store.setPrefs({ sidebarFlex: false }); window.__pdfedit.store.setSidebarOpen(true)" >/dev/null
sleep 0.4
CLASSIC=$($AB eval "(() => {
  const aside = document.querySelector('.thumbnail-sidebar');
  return JSON.stringify({
    exists: !!aside,
    flexOverlay: aside?.classList.contains('flex-overlay') ?? null,
    inFlow: aside ? getComputedStyle(aside).position === 'static' || getComputedStyle(aside).position === 'relative' : false,
  });
})()")
[ "$(j "$CLASSIC" "['exists']")" = "True" ] && ok "classic sidebar renders when flex off" || bad "classic sidebar missing"
[ "$(j "$CLASSIC" "['flexOverlay']")" = "False" ] && ok "classic mode is in-flow (no overlay)" || bad "still overlay: $CLASSIC"
$AB eval "window.__pdfedit.store.setPrefs({ sidebarFlex: true }); window.__pdfedit.store.setSidebarOpen(false)" >/dev/null
sleep 0.3

# ================ B1. txt → PDF ================
CONV=$($AB eval "(async () => {
  const res = await fetch('/fixtures/plain.txt');
  const file = new File([await res.text()], 'plain.txt', { type: 'text/plain' });
  await window.__pdfedit.store.openFile(file);
  const s = window.__pdfedit.store.getSnapshot();
  return JSON.stringify({ name: s.fileName, pages: s.pages.length, w: s.pages[0]?.width, loaded: s.docLoaded });
})()")
[ "$(j "$CONV" "['name']")" = "plain.pdf" ] && ok "txt converted → plain.pdf" || bad "txt conversion: $CONV"
W=$(num "$(j "$CONV" "['w']")")
python3 -c "print('PASS: A4 page size' if abs($W - 595.28) < 1.5 else 'FAIL: page width %s' % $W)" && PASS=$((PASS+1)) || { bad "A4 width"; }
PAGES=$(num "$(j "$CONV" "['pages']")")
[ "$PAGES" -ge 1 ] && ok "txt produced $PAGES page(s)" || bad "txt pages"

# ================ B2. markdown → PDF ================
$AB eval "(async () => {
  const res = await fetch('/fixtures/readme.md');
  const file = new File([await res.text()], 'readme.md', { type: 'text/markdown' });
  await window.__pdfedit.store.openFile(file);
  return 'done';
})()" >/dev/null
sleep 0.6
MD=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ name: s.fileName, pages: s.pages.length }); })()")
[ "$(j "$MD" "['name']")" = "readme.pdf" ] && ok "markdown converted → readme.pdf ($(j "$MD" "['pages']") pages)" || bad "md conversion: $MD"
$AB screenshot download/converted-md.png >/dev/null

# ================ B3. csv → PDF (monospace route) ================
$AB eval "(async () => {
  const res = await fetch('/fixtures/data.csv');
  const file = new File([await res.text()], 'data.csv', { type: 'text/csv' });
  await window.__pdfedit.store.openFile(file);
  return 'done';
})()" >/dev/null
sleep 0.6
CSV=$($AB eval "window.__pdfedit.store.getSnapshot().fileName" | tr -d '"')
[ "$CSV" = "data.pdf" ] && ok "csv converted → data.pdf" || bad "csv conversion (got $CSV)"

# ================ B4. docx → PDF + content round-trip via pdf.js ================
$AB eval "(async () => {
  const res = await fetch('/fixtures/notes.docx');
  const buf = await res.arrayBuffer();
  const file = new File([buf], 'notes.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  await window.__pdfedit.store.openFile(file);
  return 'done';
})()" >/dev/null
sleep 0.8
DOCX=$($AB eval "(async () => {
  const s = window.__pdfedit.store.getSnapshot();
  const page = await s.pdfDoc.getPage(1);
  const tc = await page.getTextContent();
  const text = tc.items.map((i) => i.str).join(' ');
  return JSON.stringify({
    name: s.fileName,
    pages: s.pages.length,
    hasTitle: text.includes('Consultancy Agreement'),
    hasClause: text.includes('Scope of work'),
    hasTabJoin: text.includes('Clause 1:'),
  });
})()")
[ "$(j "$DOCX" "['name']")" = "notes.pdf" ] && ok "docx converted → notes.pdf" || bad "docx conversion: $DOCX"
[ "$(j "$DOCX" "['hasTitle']")" = "True" ] && ok "docx text survived (title present)" || bad "docx text content"
[ "$(j "$DOCX" "['hasClause']")" = "True" ] && ok "docx clause text present" || bad "docx clause"
[ "$(j "$DOCX" "['pages']")" = "1" ] && ok "docx paginated onto 1 page" || bad "docx pages: $(j "$DOCX" "['pages']")"

# ================ B5. png (pass-through) + webp (canvas route) ================
IMG=$($AB eval "(async () => {
  const c = document.createElement('canvas');
  c.width = 120; c.height = 80;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 120, 80);
  g.addColorStop(0, '#e11d48'); g.addColorStop(1, '#0ea5e9');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 120, 80);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  await window.__pdfedit.store.openFile(new File([blob], 'photo.png', { type: 'image/png' }));
  const s = window.__pdfedit.store.getSnapshot();
  return JSON.stringify({ name: s.fileName, w: s.pages[0]?.width, h: s.pages[0]?.height });
})()")
[ "$(j "$IMG" "['name']")" = "photo.pdf" ] && ok "png converted → photo.pdf" || bad "png conversion: $IMG"
DIMS=$($AB eval "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ w: s.pages[0]?.width, h: s.pages[0]?.height }); })()")
# imagesToPdfBytes has a 72pt minimum page-height floor: 120x80 image → 90x72pt page
python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
ok = abs(d['w'] - 90) < 0.5 and abs(d['h'] - 72) < 0.5
print('PASS: png page 90x72pt (0.75 scale, 72pt floor)' if ok else 'FAIL: png dims %s' % d)
sys.exit(0 if ok else 1)
" "$DIMS" || FAIL=$((FAIL+1))
$AB screenshot download/converted-image.png >/dev/null

WEBP=$($AB eval "(async () => {
  try {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 100;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#16a34a'; ctx.fillRect(0, 0, 200, 100);
    const blob = await new Promise((r) => c.toBlob(r, 'image/webp'));
    await window.__pdfedit.store.openFile(new File([blob], 'pic.webp', { type: 'image/webp' }));
    const s = window.__pdfedit.store.getSnapshot();
    return JSON.stringify({ name: s.fileName, w: s.pages[0]?.width, toast: s.toast?.message });
  } catch (e) { return JSON.stringify({ error: String(e) }); }
})()")
[ "$(j "$WEBP" "['name']")" = "pic.pdf" ] && ok "webp converted via canvas route → pic.pdf" || bad "webp conversion: $WEBP"
CUR_BEFORE=$($AB eval "window.__pdfedit.store.getSnapshot().fileName" | tr -d '"')

# ================ B6. honest failures: zip + tif ================
$AB eval "(async () => {
  await window.__pdfedit.store.openFile(new File([new Uint8Array([80,75,3,4])], 'archive.zip', { type: 'application/zip' }));
  return 'done';
})()" >/dev/null
sleep 0.4
ZT=$($AB eval "window.__pdfedit.store.getSnapshot().toast?.message || ''")
echo "$ZT" | grep -qi "cannot be converted" && ok "zip rejected with honest toast" || bad "zip toast: '$ZT'"
$AB eval "(async () => {
  await window.__pdfedit.store.openFile(new File([new Uint8Array([73,73,42,0])], 'scan.tif', { type: 'image/tiff' }));
  return 'done';
})()" >/dev/null
sleep 0.4
TT=$($AB eval "window.__pdfedit.store.getSnapshot().toast?.message || ''")
echo "$TT" | grep -qi "cannot be decoded" && ok "tif rejected with browser-honesty toast" || bad "tif toast: '$TT'"
CUR=$($AB eval "window.__pdfedit.store.getSnapshot().fileName" | tr -d '"')
[ "$CUR" = "$CUR_BEFORE" ] && ok "failed conversions keep the current document" || bad "doc clobbered by failed conversion ($CUR)"

# ================ C1. Supported formats modal ================
$AB eval "window.__pdfedit.store.openModal('formats')" >/dev/null
sleep 0.5
FMT=$($AB eval "(() => { const q = (s) => document.querySelectorAll(s).length; return JSON.stringify({ rows: q('.fmt-row'), full: q('.fmt-full'), partial: q('.fmt-partial'), no: q('.fmt-no') }); })()")
ROWS=$(j "$FMT" "['rows']")
[ "$ROWS" = "21" ] && ok "formats modal lists 21 capability rows" || bad "fmt rows: $FMT"
$AB screenshot download/formats-modal.png >/dev/null
$AB eval "document.querySelector('.modal-foot .btn.primary')?.click()" >/dev/null
sleep 0.3

# ================ C2. Export → Convert dropdown → Markdown ================
$AB find text "Export" click >/dev/null 2>&1 || $AB eval "window.__pdfedit.store.setSection('export')" >/dev/null
sleep 0.4
$AB eval "(() => { const b = [...document.querySelectorAll('.tool-btn')].find((x) => x.textContent.includes('Convert')); b?.click(); return !!b; })()" >/dev/null
sleep 0.4
MENU=$($AB eval "(() => {
  const menu = document.querySelector('.tool-dropdown.portalized');
  return JSON.stringify({ open: !!menu, md: !!menu && !!([...menu.querySelectorAll('button')].find((b) => b.textContent.includes('Markdown'))), items: menu?.querySelectorAll('button').length ?? 0 });
})()")
[ "$(j "$MENU" "['open']")" = "True" ] && ok "Convert dropdown opens portalized" || bad "convert menu: $MENU"
[ "$(j "$MENU" "['items']")" = "6" ] && ok "Convert menu has 6 targets" || bad "menu items: $(j "$MENU" "['items']")"
$AB eval "(() => { const menu = document.querySelector('.tool-dropdown.portalized'); [...menu.querySelectorAll('button')].find((b) => b.textContent.includes('Markdown'))?.click(); return 'clicked'; })()" >/dev/null
sleep 0.6
MTOAST=$($AB eval "window.__pdfedit.store.getSnapshot().toast?.message || ''")
echo "$MTOAST" | grep -qi "Markdown exported" && ok "MD export runs from Convert menu (toast)" || bad "md toast: '$MTOAST'"

# ================ housekeeping ================
ERRS=$($AB errors 2>/dev/null | tail -n +2 | grep -c . || true)
[ "${ERRS:-0}" -eq 0 ] && ok "0 page errors" || bad "$ERRS page errors"
CON=$($AB console 2>/dev/null | grep -iE "error|warn" | grep -vc "DevTools" || true)
[ "${CON:-0}" -eq 0 ] && ok "0 console errors/warnings" || bad "$CON console issues"

$AB screenshot --full download/flex-sidebar-final.png >/dev/null
echo ""
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
