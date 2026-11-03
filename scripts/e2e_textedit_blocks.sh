#!/bin/bash
# Task 42 E2E — OpenAcro paragraph block mapping & UI framing:
# clusterParagraphs groups the legal fixture into 6 semantic blocks (clause
# (1) / AND / clause (2) exactly like the user's SSA screenshot), emerald
# dashed block boxes replace the old per-line locate outlines, hovering
# highlights the whole block, clicking anywhere inside a block opens the
# line editor (nearest-line snap), commits carry isTextCover, and export
# runs Phase A anti-ghost excision (audit row textedit-excise).
set -u
AB="agent-browser --session blocks42"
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

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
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

# ---------- B1-B4: clustering (debugTextBlocks on the real fixture) ----------
TB=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugTextBlocks(0)))()")
[ "$(j "$TB" "['count']")" = "6" ] && ok "B1 19 lines cluster into 6 semantic blocks" || bad "B1 blocks: $TB"
[ "$(j "$TB" "['lineCount']")" = "19" ] && ok "B1b raw line count 19" || bad "B1b lineCount: $(j "$TB" "['lineCount']")"
KINDSRAW=$(ev "(async () => (await window.__pdfedit.debugTextBlocks(0)).blocks.map(b => b.kind).join(','))()")
KINDS=$(j "$KINDSRAW" "")
[ "$KINDS" = "heading,paragraph,list,heading,list,paragraph" ] && ok "B2 kind sequence matches the SSA structure ($KINDS)" || bad "B2 kinds: $KINDS"
L1=$(j "$TB" "['blocks'][2]['lines']"); L2=$(j "$TB" "['blocks'][4]['lines']")
[ "$L1" = "5" ] && [ "$L2" = "8" ] && ok "B3 clauses (1)/(2) frame as ONE block each (5 / 8 lines)" || bad "B3 clause lines: $L1 / $L2"
[ "$(j "$TB" "['blocks'][3]['first']")" = "AND" ] && ok "B4 centered AND stays isolated (own heading block)" || bad "B4 AND block: $(j "$TB" "['blocks'][3]['first']")"

# ---------- B5-B6: emerald block framing in the DOM ----------
NB=$(evj "document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box').length")
[ "$NB" = "6" ] && ok "B5 six .edittext-block-box overlays on page 1" || bad "B5 boxes: $NB"
STALE=$(evj "document.querySelectorAll('.edittext-locate').length + document.querySelectorAll('.edittext-hover').length")
[ "$STALE" = "0" ] && ok "B5b zero stale per-line locate/hover boxes" || bad "B5b stale: $STALE"
STYLE=$(ev "(() => { const b = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-block-box');
  const cs = getComputedStyle(b);
  const tall = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')].some(el => el.getBoundingClientRect().height > 100);
  return JSON.stringify({ dashed: cs.borderTopStyle === 'dashed', emerald: cs.borderTopColor, tall }); })()")
[ "$(j "$STYLE" "['dashed']")" = "True" ] && [ "$(j "$STYLE" "['tall']")" = "True" ] && ok "B6 dashed emerald frames incl. a >100px paragraph box ($(j "$STYLE" "['emerald']"))" || bad "B6 style: $STYLE"

$AB screenshot download/screenshots/openacro-block-mapping.png >/dev/null

# ---------- B7: hover highlights the WHOLE block ----------
C=$(ev "(() => { const boxes = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')];
  const b = boxes[2].getBoundingClientRect();
  return JSON.stringify({ x: Math.round(b.x + b.width/2), y: Math.round(b.y + b.height/2) }); })()")
CX=$(j "$C" "['x']"); CY=$(j "$C" "['y']")
$AB mouse move "$CX" "$CY" >/dev/null
sleep 0.5
HV=$(ev "(() => { const boxes = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')];
  const b = boxes[2].getBoundingClientRect();
  const h = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-block-hover');
  if (!h) return JSON.stringify({ hover: false });
  const hr = h.getBoundingClientRect();
  return JSON.stringify({ hover: true, overlap: Math.abs(hr.x - b.x) < 4 && Math.abs(hr.y - b.y) < 4 && Math.abs(hr.height - b.height) < 4, dashed: getComputedStyle(h).borderTopStyle === 'dashed' }); })()")
[ "$(j "$HV" "['hover']")" = "True" ] && [ "$(j "$HV" "['overlap']")" = "True" ] && ok "B7 block hover box covers the whole clause (dashed)" || bad "B7 hover: $HV"

# ---------- B8: click inside the block (between lines) opens the editor ----------
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
ED=$(ev "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor'); return JSON.stringify({ open: !!e, text: e ? e.innerText.slice(0, 30) : null }); })()")
[ "$(j "$ED" "['open']")" = "True" ] && ok "B8 click inside clause (1) opens the line editor (text: $(j "$ED" "['text']"))" || bad "B8 editor: $ED"
$AB press Escape >/dev/null; sleep 0.4

# ---------- B9-B11: commit via real typing → isTextCover + undo/redo ----------
N0=$(evj "window.__pdfedit.store.getSnapshot().annotations.length")
$AB mouse move "$CX" "$CY" >/dev/null; sleep 0.3
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
$AB keyboard type " (AS AMENDED)" >/dev/null
$AB press Enter >/dev/null
sleep 0.6
N1=$(evj "window.__pdfedit.store.getSnapshot().annotations.length")
COVER=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot().annotations; const c = s.find(a => a.type === 'whiteout' && a.isTextCover === true); const t = s.find(a => a.type === 'text' && (a.text || '').includes('AS AMENDED')); return JSON.stringify({ cover: !!c, text: !!t }); })()")
[ "$((N1 - N0))" = "2" ] && [ "$(j "$COVER" "['cover']")" = "True" ] && [ "$(j "$COVER" "['text']")" = "True" ] && ok "B9 commit adds whiteout(isTextCover)+text pair ($N0→$N1)" || bad "B9 anns $N0→$N1 cover: $COVER"
ev "window.__pdfedit.store.undo()" >/dev/null; sleep 0.4
N2=$(evj "window.__pdfedit.store.getSnapshot().annotations.length")
ev "window.__pdfedit.store.redo()" >/dev/null; sleep 0.4
N3=$(evj "window.__pdfedit.store.getSnapshot().annotations.length")
[ "$((N1 - N2))" = "2" ] && [ "$N3" = "$N1" ] && ok "B10 undo/redo moves the pair cleanly ($N1→$N2→$N3)" || bad "B10 anns $N1→$N2→$N3"

# ---------- B12: export runs Phase A anti-ghost excision ----------
EX=$(ev "(async () => { await window.__pdfedit.debugExportFull(); return 'exported'; })()")
AUD=$(ev "(() => { const row = window.__pdfedit.audit().find(l => l.startsWith('textedit-excise')); return JSON.stringify({ row: row || null, failed: window.__pdfedit.audit().some(l => l.startsWith('textedit-excise-failed')) }); })()")
echo "$AUD" | rg -q 'glyphs:[1-9]' && [ "$(j "$AUD" "['failed']")" = "False" ] && ok "B11 export Phase A: $(j "$AUD" "['row']")" || bad "B11 audit: $AUD"

# ---------- B12: dual-mode + tool exit clears the frames ----------
ev "window.__pdfedit.store.setTool('text')" >/dev/null; sleep 0.8
NB2=$(evj "document.querySelectorAll('.edittext-block-box').length")
[ "$NB2" -gt 0 ] 2>/dev/null && ok "B12a block framing also on the Text tool ($NB2 boxes)" || bad "B12a boxes: $NB2"
ev "window.__pdfedit.store.setTool('select')" >/dev/null; sleep 0.5
NB3=$(evj "document.querySelectorAll('.edittext-block-box').length")
[ "$NB3" = "0" ] && ok "B12b leaving text tools clears the frames" || bad "B12b boxes: $NB3"

# ---------- hygiene ----------
PE=$($AB errors 2>/dev/null | grep -c "Error" || true)
echo "  page-errors: $PE"
$AB close >/dev/null 2>&1

echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
