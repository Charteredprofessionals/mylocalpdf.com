#!/bin/bash
# Task 43 E2E — consecutive line auto-save & word deletion persistence:
# the Step-0 synchronous flush in useTextTools.onPointerDown commits Line 1's
# draft (deleted words included) when the user clicks straight into Line 2,
# the live currentTextRef carries every keystroke, tool switches flush, Ctrl+S
# flushes before the export snapshot, Escape still discards, clicks INSIDE the
# editor never flush (caret placement works), and Enter still commits+snaps.
set -u
AB="agent-browser --session flush43"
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
" "$1"; }
ev() { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }
# JSON.stringify results MUST go through ev+j (evj double-parse is unreliable)
evjs() { j "$(ev "$1")" ""; }
# embed an arbitrary shell string into JS as a decoded const (base64-safe)
jsstr() { # $1 = var name, $2 = shell string
  local b64; b64=$(printf '%s' "$2" | base64 -w0)
  printf 'const %s = new TextDecoder().decode(Uint8Array.from(atob("%s"), (c) => c.charCodeAt(0)));' "$1" "$b64"
}

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

ev "(async () => {
  const res = await fetch('/test-textedit-legal.pdf');
  const file = new File([await res.arrayBuffer()], 'test-textedit-legal.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  await window.__pdfedit.store.setTool('edittext');
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
$AB wait --fn "document.querySelectorAll('.edittext-block-box').length > 0" >/dev/null
sleep 1.0

ANN="window.__pdfedit.store.getSnapshot().annotations"
N0=$(evj "$ANN.length")

blockcenter() { # $1 = block index -> sets BX BY (ONLY safe while NO editor is open:
  # block boxes unmount while a draft is open, so all centers are captured
  # once at setup, before the first click)
  local p; p=$(ev "(() => { const b = document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')[$1].getBoundingClientRect();
    return JSON.stringify({ x: Math.round(b.x + b.width/2), y: Math.round(b.y + b.height/2) }); })()")
  BX=$(j "$p" "['x']"); BY=$(j "$p" "['y']")
}
# capture every click target ONCE while the locate boxes are still mounted
blockcenter 2; CX2="$BX"; CY2="$BY"
blockcenter 4; CX4="$BX"; CY4="$BY"
blockcenter 0; CX0="$BX"; CY0="$BY"
PE=$(ev "(() => { const p = document.querySelector('.page-wrap[data-page=\"0\"]').getBoundingClientRect();
  return JSON.stringify({ x: Math.round(p.x + 60), y: Math.round(p.y + p.height - 12) }); })()")
EXE=$(j "$PE" "['x']"); EYE=$(j "$PE" "['y']")
echo "setup coords: B2=($CX2,$CY2) B4=($CX4,$CY4) B0=($CX0,$CY0) empty=($EXE,$EYE)"
clickat() {
  $AB mouse move "$1" "$2" >/dev/null; sleep 0.3
  $AB mouse down left >/dev/null; $AB mouse up left >/dev/null
}
# open an editor and WAIT until it is actually focused before any typing
waiteditor() {
  for i in $(seq 1 20); do
    local st; st=$(ev "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor');
      return JSON.stringify({ open: !!e, focused: !!e && document.activeElement === e }); })()")
    if [ "$(j "$st" "['open']")" = "True" ] && [ "$(j "$st" "['focused']")" = "True" ]; then return 0; fi
    sleep 0.25
  done
  return 1
}

# ---------- F1: open the line editor on clause (1) (block index 2) ----------
clickat "$CX2" "$CY2"
if waiteditor; then
  ED=$(ev "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor'); return JSON.stringify({ t: e.innerText.slice(0, 25) }); })()")
  ok "F1 editor opens on clause (1) and takes focus (text: $(j "$ED" "['t']")…)"
else
  bad "F1 editor never opened/focused"
fi

# ---------- F2: click straight into clause (2) — Line 1 must auto-save ----------
$AB keyboard type " FLUSH1" >/dev/null; sleep 0.3
clickat "$CX4" "$CY4"; sleep 1
FL=$(ev "(() => { const a = $ANN.find(x => x.type === 'text' && (x.text || '').includes('FLUSH1'));
  const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor');
  return JSON.stringify({ saved: !!a, n: $ANN.length, edOpen: !!e, edLen: e ? e.innerText.length : 0 }); })()")
TOOL=$(evj "window.__pdfedit.store.getSnapshot().activeTool")
[ "$(j "$FL" "['saved']")" = "True" ] && ok "F2a Line 1 auto-saved on the Line 2 click (…FLUSH1 committed)" || bad "F2a flush: $FL"
[ "$(j "$FL" "['edOpen']")" = "True" ] && [ "$(j "$FL" "['edLen']")" != "0" ] && ok "F2b Line 2 editor open (len $(j "$FL" "['edLen']"))" || bad "F2b editor: $FL"
[ "$TOOL" = "edittext" ] && ok "F2c flush keeps the Edit Text tool active ($TOOL)" || bad "F2c tool: $TOOL"

# ---------- F3: delete the last 5 characters, click away — deletion persists ----------
DELEXP=$(evj "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor'); return e.innerText.replace(/\\n+$/, '').slice(0, -5); })()")
for i in 1 2 3 4 5; do $AB press Backspace >/dev/null; done
sleep 0.3
clickat "$EXE" "$EYE"; sleep 1
DELR=$(ev "(() => { $(jsstr EXP "$DELEXP")
  const a = $ANN.find(x => x.type === 'text' && (x.text || '') === EXP);
  return JSON.stringify({ found: !!a, got: a ? a.text.slice(-20) : null }); })()")
[ "$(j "$DELR" "['found']")" = "True" ] && ok "F3 5 deleted chars survive the click-away flush" || bad "F3: $DELR"

# ---------- F4: Escape still discards ----------
NC4=$(evj "$ANN.length")
clickat "$CX2" "$CY2"
if waiteditor; then
  $AB keyboard type " TRASH" >/dev/null; sleep 0.3
  $AB press Escape >/dev/null; sleep 0.5
  NC4B=$(evj "$ANN.length")
  EDGONE=$(evj "!!document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor')")
  [ "$NC4B" = "$NC4" ] && [ "$EDGONE" = "False" ] && ok "F4 Escape discards the draft (count $NC4→$NC4B, editor closed)" || bad "F4 count $NC4→$NC4B editor: $EDGONE"
else
  bad "F4 editor never opened"
fi

# ---------- F5: switching tools flushes the open draft ----------
clickat "$CX2" "$CY2"
if waiteditor; then
  $AB keyboard type " SW" >/dev/null; sleep 0.3
  ev "window.__pdfedit.store.setTool('redact')" >/dev/null; sleep 0.8
  SW=$(ev "(() => { const a = $ANN.find(x => x.type === 'text' && (x.text || '').includes('FLUSH1 SW'));
    const e = document.querySelector('.edittext-editor');
    return JSON.stringify({ saved: !!a, editor: !!e, tool: window.__pdfedit.store.getSnapshot().activeTool }); })()")
  [ "$(j "$SW" "['saved']")" = "True" ] && [ "$(j "$SW" "['editor']")" = "False" ] && [ "$(j "$SW" "['tool']")" = "redact" ] && ok "F5 tool switch flushes the draft (redact active, editor closed, pair swapped not stacked)" || bad "F5: $SW"
else
  bad "F5 editor never opened"
fi

# ---------- F6: Ctrl+S flushes before the export snapshot ----------
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null; sleep 0.6
clickat "$CX4" "$CY4"
if waiteditor; then
  $AB keyboard type " SAVE1" >/dev/null; sleep 0.3
  $AB press Control+s >/dev/null
  sleep 3
  SV=$(ev "(() => { const a = $ANN.find(x => x.type === 'text' && (x.text || '').includes('SAVE1'));
    return JSON.stringify({ saved: !!a, tool: window.__pdfedit.store.getSnapshot().activeTool }); })()")
  [ "$(j "$SV" "['saved']")" = "True" ] && ok "F6 Ctrl+S commits the focused draft before export reads the store" || bad "F6: $SV"
else
  bad "F6 editor never opened"
fi

# ---------- F7: clicking INSIDE the editor never flushes ----------
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null; sleep 0.6
clickat "$CX0" "$CY0"
if waiteditor; then
  ok "F7a fresh editor open on the heading block"
  CP=$(ev "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor'); const r = e.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(r.x + r.width * 0.4), y: Math.round(r.y + r.height / 2) }); })()")
  clickat "$(j "$CP" "['x']")" "$(j "$CP" "['y']")"; sleep 0.5
  E7B=$(ev "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor');
    return JSON.stringify({ open: !!e, focused: !!e && document.activeElement === e }); })()")
  [ "$(j "$E7B" "['open']")" = "True" ] && [ "$(j "$E7B" "['focused']")" = "True" ] && ok "F7b click inside the editor keeps it open AND focused (caret placement)" || bad "F7b: $E7B"

  # ---------- F8: Enter commits exactly the typed text and snaps back to Select ----------
  $AB keyboard type " ENT" >/dev/null; sleep 0.3
  AFTER=$(evj "document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor').innerText")
  $AB press Enter >/dev/null; sleep 0.8
  ENT=$(ev "(() => { $(jsstr EXP "$AFTER")
    const a = $ANN.find(x => x.type === 'text' && (x.text || '') === EXP);
    return JSON.stringify({ found: !!a, tool: window.__pdfedit.store.getSnapshot().activeTool }); })()")
  [ "$(j "$ENT" "['found']")" = "True" ] && [ "$(j "$ENT" "['tool']")" = "select" ] && ok "F8 Enter commits exactly the typed text and snaps back to Select" || bad "F8: $ENT"
else
  bad "F7a editor never opened"
fi

# ---------- F9: net history sanity + hygiene ----------
NC9=$(evj "$ANN.length")
[ "$((NC9 - N0))" = "6" ] && ok "F9 net annotations +6 (three committed pairs, no duplicates/orphans)" || bad "F9 net: $N0→$NC9"
PE=$($AB errors 2>/dev/null | grep -c "Error" || true)
[ "$PE" = "0" ] && ok "F10 zero page errors" || bad "F10 page-errors: $PE"
$AB close >/dev/null 2>&1

echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
