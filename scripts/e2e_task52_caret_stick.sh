#!/bin/bash
# Task 52 E2E — caret fidelity in every text-entry surface (user report:
# "when typing content the writing stick moves to START after each type or
# space bar use"). Root cause: textView/calloutView contentEditables carried
# STATE-BOUND children — every keystroke's updateAnnotationLive commit
# re-rendered the text node and reset the caret to the start (typed strings
# came out reversed). Fix: the editors are uncontrolled while editing — the
# DOM is seeded once by the ref, children return on blur. This suite locks
# caret fidelity: typed order, caret-at-insertion-point (including mid-string
# edits), spacebar continuation, re-edit re-seed, and the safe surfaces
# (editDraftEditor, sticky textarea, form-field input) as regressions.
# HARNESS (Task 50 lesson #3): j() prints PYTHON reprs — extract leaf values
# straight from the RAW eval output, never feed j's output back into j().
set -u
AB="agent-browser --session t52caret"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
print(d$2)
" "$1" 2>/dev/null; }
ev() { $AB eval "$1"; }
# daemon-hiccup guard (Task 50 precedent): retry evals that return empty
evr() { local out="" i=0; for i in 1 2 3 4; do out=$(ev "$1" 2>/dev/null); [ -n "$out" ] && { echo "$out"; return 0; }; sleep 0.4; done; echo "$out"; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  await window.__pdfedit.store.setTool('text');
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 0.8

ANN="window.__pdfedit.store.getSnapshot().annotations"
CARET='(() => { const el = document.querySelector(".page-wrap[data-page=\"0\"] .ann-text.editing");
  if (!el) return JSON.stringify({ err: "no editor" });
  const s = window.getSelection(); const r = s.rangeCount ? s.getRangeAt(0) : null;
  const nodeLen = (s.focusNode && s.focusNode.nodeType === 3) ? s.focusNode.textContent.length : -1;
  let atEnd = false;
  if (r && r.collapsed) { const c = r.endContainer; const L = c.nodeType === 3 ? c.textContent.length : c.childNodes.length; atEnd = r.endOffset === L; }
  return JSON.stringify({ len: el.innerText.length, off: r ? s.anchorOffset : -1, atEnd, nodeLen, text: el.innerText }); })()'

# ---------- T1/T2: create a text box, type Hello — order + caret-at-end ----------
P=$(ev "(() => { const l = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect();
  return JSON.stringify({ x: Math.round(l.left + l.width*0.3), y: Math.round(l.top + l.height*0.3) }); })()")
PX=$(j "$P" "['x']"); PY=$(j "$P" "['y']")
$AB mouse move "$PX" "$PY" >/dev/null; sleep 0.3
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
RAW=$(ev "$CARET")
ERR=$(j "$RAW" ".get('err','')")
[ "$ERR" = "" ] && ok "T1 text editor opens on empty click" || { bad "T1 editor: $RAW"; }
$AB keyboard type "Hello" >/dev/null; sleep 0.4
RAW=$(ev "$CARET")
TXT=$(j "$RAW" "['text']"); OFF=$(j "$RAW" "['off']"); LEN=$(j "$RAW" "['len']"); NL=$(j "$RAW" "['nodeLen']")
[ "$TXT" = "Hello" ] && ok "T2 typed order intact ('Hello', not reversed)" || bad "T2 order: '$TXT'"
AE=$(j "$RAW" "['atEnd']"); [ "$AE" = "True" ] && ok "T2b caret at END after typing" || bad "T2b caret: off=$OFF len=$LEN atEnd=$AE"

# ---------- T3: spacebar continuation + store mirror ----------
$AB keyboard type " world" >/dev/null; sleep 0.4
RAW=$(ev "$CARET")
TXT=$(j "$RAW" "['text']"); OFF=$(j "$RAW" "['off']"); LEN=$(j "$RAW" "['len']")
[ "$TXT" = "Hello world" ] && ok "T3 spacebar continuation intact ('Hello world')" || bad "T3 order: '$TXT'"
AE=$(j "$RAW" "['atEnd']"); [ "$AE" = "True" ] && ok "T3b caret still at END after space+word" || bad "T3b caret: off=$OFF len=$LEN atEnd=$AE"
ST=$(j "$(evr "$ANN[0].text")" "")
[ "$ST" = "Hello world" ] && ok "T3c store mirrors the typed text live" || bad "T3c store text: '$ST'"

# ---------- T4: mid-string caret placement — insert BIG after 'Hello' ----------
ev "(function(){ const el = document.querySelector('.page-wrap[data-page=\"0\"] .ann-text.editing');
  const s = window.getSelection(); const r = document.createRange();
  const tn = el.firstChild; r.setStart(tn, 5); r.collapse(true);
  s.removeAllRanges(); s.addRange(r); return 'caret-placed'; })()" >/dev/null
$AB keyboard type "BIG" >/dev/null; sleep 0.4
RAW=$(ev "$CARET")
TXT=$(j "$RAW" "['text']"); OFF=$(j "$RAW" "['off']")
[ "$TXT" = "HelloBIG world" ] && ok "T4 mid-string insert lands at the caret ('HelloBIG world')" || bad "T4 mid-string: '$TXT'"
[ "$OFF" = "8" ] && ok "T4b caret right after the inserted word (off=8)" || bad "T4b caret off=$OFF"
# clean the inserted word back out at the caret (3× backspace, no jump)
$AB press Backspace >/dev/null; $AB press Backspace >/dev/null; $AB press Backspace >/dev/null; sleep 0.3
RAW=$(ev "$CARET"); TXT=$(j "$RAW" "['text']")
[ "$TXT" = "Hello world" ] && ok "T4c backspace edits at the caret (no jump)" || bad "T4c after backspace: '$TXT'"

# ---------- T5: Escape commits; store keeps the full text ----------
$AB press Escape >/dev/null; sleep 0.5
ST=$(j "$(evr "$ANN[0].text")" "")
[ "$ST" = "Hello world" ] && ok "T5 Escape commits — store text persisted" || bad "T5 store after commit: '$ST'"

# ---------- T6: re-edit re-seeds DOM once with caret at END ----------
ev "window.__pdfedit.store.setTool('select')" >/dev/null; sleep 0.3
$AB dblclick ".page-wrap[data-page=\"0\"] .ann-text" >/dev/null
sleep 0.6
RAW=$(ev "$CARET")
TXT=$(j "$RAW" "['text']"); OFF=$(j "$RAW" "['off']"); LEN=$(j "$RAW" "['len']")
[ "$TXT" = "Hello world" ] && ok "T6 re-edit seeds the committed text exactly once" || bad "T6 re-edit seed: '$TXT'"
AE=$(j "$RAW" "['atEnd']"); [ "$AE" = "True" ] && ok "T6b caret at END on re-open" || bad "T6b caret: off=$OFF len=$LEN atEnd=$AE"
$AB press Escape >/dev/null; sleep 0.3

# ---------- T7: callout text — same fidelity ----------
ev "window.__pdfedit.store.setTool('callout')" >/dev/null; sleep 0.3
P=$(ev "(() => { const l = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect();
  return JSON.stringify({ x1: Math.round(l.left + l.width*0.55), y1: Math.round(l.top + l.height*0.55), x2: Math.round(l.left + l.width*0.7), y2: Math.round(l.top + l.height*0.65) }); })()")
X1=$(j "$P" "['x1']"); Y1=$(j "$P" "['y1']"); X2=$(j "$P" "['x2']"); Y2=$(j "$P" "['y2']")
$AB mouse move "$X1" "$Y1" >/dev/null; $AB mouse down left >/dev/null; $AB mouse move "$X2" "$Y2" >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
CALLCARET='(() => { const el = document.querySelector(".page-wrap[data-page=\"0\"] .ann-callout-box [contenteditable]");
  if (!el) return JSON.stringify({ err: "no callout editor" });
  const s = window.getSelection(); const r = s.rangeCount ? s.getRangeAt(0) : null;
  let atEnd = false;
  if (r && r.collapsed) { const c = r.endContainer; const L = c.nodeType === 3 ? c.textContent.length : c.childNodes.length; atEnd = r.endOffset === L; }
  return JSON.stringify({ len: el.innerText.length, off: r ? s.anchorOffset : -1, atEnd, text: el.innerText }); })()'
RAW=$(ev "$CALLCARET"); ERR=$(j "$RAW" ".get('err','')")
if [ "$ERR" = "" ]; then
  $AB keyboard type "AB CD" >/dev/null; sleep 0.4
  RAW=$(ev "$CALLCARET")
  TXT=$(j "$RAW" "['text']"); OFF=$(j "$RAW" "['off']"); LEN=$(j "$RAW" "['len']")
  [ "$TXT" = "AB CD" ] && ok "T7 callout typed order intact (space included)" || bad "T7 callout order: '$TXT'"
  AE=$(j "$RAW" "['atEnd']"); [ "$AE" = "True" ] && ok "T7b callout caret at END" || bad "T7b caret: off=$OFF len=$LEN atEnd=$AE"
  RAWM=$(evr "JSON.stringify($ANN.map(a => ({ t: a.type, x: a.text })))")
  ST=$(echo "$RAWM" | python3 -c "import json,sys; d=json.loads(sys.stdin.read()); d=json.loads(d) if isinstance(d,str) else d; print(next((e['x'] for e in d if e['t']=='callout'), ''))" 2>/dev/null)
  [ "$ST" = "AB CD" ] && ok "T7c callout store mirror" || bad "T7c store: '$ST'"
  $AB press Escape >/dev/null; sleep 0.3
else
  bad "T7 callout editor did not open: $RAW"
fi

# ---------- T8: sticky textarea (uncontrolled regression lock) ----------
ev "window.__pdfedit.store.setTool('sticky')" >/dev/null; sleep 0.3
P=$(ev "(() => { const l = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect();
  return JSON.stringify({ x: Math.round(l.left + l.width*0.4), y: Math.round(l.top + l.height*0.75) }); })()")
PX=$(j "$P" "['x']"); PY=$(j "$P" "['y']")
$AB mouse move "$PX" "$PY" >/dev/null; $AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
STICKY='(() => { const t = document.querySelector(".page-wrap[data-page=\"0\"] textarea");
  if (!t) return JSON.stringify({ err: "no sticky" });
  return JSON.stringify({ v: t.value, ss: t.selectionStart, sl: t.value.length }); })()'
RAW=$(ev "$STICKY"); ERR=$(j "$RAW" ".get('err','')")
if [ "$ERR" = "" ]; then
  $AB keyboard type "Note one two" >/dev/null; sleep 0.4
  RAW=$(ev "$STICKY")
  V=$(j "$RAW" "['v']"); SS=$(j "$RAW" "['ss']"); SL=$(j "$RAW" "['sl']")
  [ "$V" = "Note one two" ] && ok "T8 sticky order intact" || bad "T8 sticky value: '$V'"
  [ -n "$SS" ] && [ "$SS" = "$SL" ] && ok "T8b sticky caret at END (selectionStart=length)" || bad "T8b caret: ss=$SS sl=$SL"
  $AB press Escape >/dev/null; sleep 0.4
  # the sticky commits on BLUR (uncontrolled textarea) — read the store AFTER Escape
  RAWM=$(evr "JSON.stringify($ANN.map(a => ({ t: a.type, x: a.text })))")
  ST=$(echo "$RAWM" | python3 -c "import json,sys; d=json.loads(sys.stdin.read()); d=json.loads(d) if isinstance(d,str) else d; print(next((e['x'] for e in d if e['t']=='sticky'), ''))" 2>/dev/null)
  [ "$ST" = "Note one two" ] && ok "T8c sticky store mirror (blur commit)" || bad "T8c store: '$ST'"
else
  bad "T8 sticky editor did not open: $RAW"
fi

# ---------- T9: form-field text input (controlled round-trip lock) ----------
ev "window.__pdfedit.store.setTool('formfield')" >/dev/null; sleep 0.3
P=$(ev "(() => { const l = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect();
  return JSON.stringify({ x: Math.round(l.left + l.width*0.6), y: Math.round(l.top + l.height*0.3) }); })()")
PX=$(j "$P" "['x']"); PY=$(j "$P" "['y']")
$AB mouse move "$PX" "$PY" >/dev/null; $AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.5
ev "window.__pdfedit.store.setTool('select')" >/dev/null; sleep 0.2
FF='(() => { const i = document.querySelector(".page-wrap[data-page=\"0\"] input.ann-formfield[type=\"text\"]");
  if (!i) return JSON.stringify({ err: "no formfield" });
  return JSON.stringify({ v: i.value, ss: i.selectionStart, sl: i.value.length }); })()'
$AB click ".page-wrap[data-page=\"0\"] input.ann-formfield[type=\"text\"]" >/dev/null
sleep 0.4
RAW=$(ev "$FF"); ERR=$(j "$RAW" ".get('err','')")
if [ "$ERR" = "" ]; then
  $AB keyboard type "v1 v2" >/dev/null; sleep 0.4
  RAW=$(ev "$FF")
  V=$(j "$RAW" "['v']"); SS=$(j "$RAW" "['ss']"); SL=$(j "$RAW" "['sl']")
  [ "$V" = "v1 v2" ] && ok "T9 form-field typed order intact" || bad "T9 form-field value: '$V'"
  [ -n "$SS" ] && [ "$SS" = "$SL" ] && ok "T9b form-field caret at END" || bad "T9b caret: ss=$SS sl=$SL"
else
  bad "T9 form-field not found: $RAW"
fi

# ---------- T10: Edit Text existing line (editDraftEditor regression lock) ----------
ev "(async () => {
  const res = await fetch('/test-textedit-legal.pdf');
  const file = new File([await res.arrayBuffer()], 'test-textedit-legal.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  await window.__pdfedit.store.setTool('edittext');
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0
$AB wait --fn "document.querySelectorAll('.edittext-block-box').length > 0" >/dev/null
sleep 0.5
P=$(ev "(() => { const b = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-block-box').getBoundingClientRect();
  return JSON.stringify({ x: Math.round(b.x + b.width*0.5), y: Math.round(b.y + b.height/2) }); })()")
BX=$(j "$P" "['x']"); BY=$(j "$P" "['y']")
$AB mouse move "$BX" "$BY" >/dev/null; sleep 0.4
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.8
ED='(() => { const el = document.querySelector(".page-wrap[data-page=\"0\"] .edittext-editor");
  if (!el) return JSON.stringify({ err: "no line editor" });
  const s = window.getSelection(); const r = s.rangeCount ? s.getRangeAt(0) : null;
  let atEnd = false;
  if (r && r.collapsed) { const c = r.endContainer; const L = c.nodeType === 3 ? c.textContent.length : c.childNodes.length; atEnd = r.endOffset === L; }
  return JSON.stringify({ len: el.innerText.length, off: r ? s.anchorOffset : -1, atEnd, tail: el.innerText.slice(-8) }); })()'
RAW=$(ev "$ED"); ERR=$(j "$RAW" ".get('err','')")
if [ "$ERR" = "" ]; then
  L0=$(j "$RAW" "['len']")
  $AB keyboard type " X9" >/dev/null; sleep 0.4
  RAW=$(ev "$ED")
  TAIL=$(j "$RAW" "['tail']"); OFF=$(j "$RAW" "['off']"); LEN=$(j "$RAW" "['len']")
  echo "$TAIL" | grep -q "X9$" && ok "T10 edittext typed order intact (tail '…$TAIL')" || bad "T10 tail: '$TAIL'"
  AE=$(j "$RAW" "['atEnd']"); [ "$AE" = "True" ] && ok "T10b edittext caret at END" || bad "T10b caret: off=$OFF len=$LEN atEnd=$AE"
  [ "$LEN" = "$((L0+3))" ] && ok "T10c exactly 3 chars added (seed not duplicated)" || bad "T10c len=$LEN seed0=$L0"
  $AB press Escape >/dev/null; sleep 0.3
else
  bad "T10 line editor did not open: $RAW"
fi

# ---------- H: health ----------
ERRS=$($AB errors 2>/dev/null | tail -n +2 | grep -c . || true)
CONS=$($AB console --level error 2>/dev/null | tail -n +2 | grep -ci "error" || true)
[ "${ERRS:-0}" = "0" ] && ok "H1 zero page errors" || bad "H1 page errors: $ERRS"
[ "${CONS:-0}" = "0" ] && ok "H2 zero console errors" || bad "H2 console errors: $CONS"
if [ -f .zscripts/dev.log ]; then
  grep -qiE "unhandled|TypeError|ReferenceError" .zscripts/dev.log && bad "H3 dev.log has errors" || ok "H3 dev.log clean"
fi

$AB close >/dev/null 2>&1
echo ""
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ]
