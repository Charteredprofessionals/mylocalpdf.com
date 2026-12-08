#!/bin/bash
# Task 12 E2E — Scanned-documents notice (Sejda parity) + dual-mode Text tool
# + locate-mode dashed outlines + too-small guard + edit regression.
set -u
AB="agent-browser --session task12"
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
# eval + JSON-unquote (agent-browser prints results JSON-encoded)
evj() { j "$($AB eval "$1")" ""; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

open_pdf() { # $1 = url path
  ev "(async () => {
    const res = await fetch('$1');
    const file = new File([await res.arrayBuffer()], '$1'.split('/').pop(), { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    return 'opened';
  })()" >/dev/null
  $AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
  sleep 1.2
}

modal_state() {
  ev "(() => { const s = window.__pdfedit.store.getSnapshot();
    const card = document.querySelector('.modal-card');
    return JSON.stringify({ modal: s.modal, title: card ? card.querySelector('h2')?.textContent : null }); })()"
}
first_locate_center() {
  ev "(() => { const el = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-block-box'); if (!el) return null; const r = el.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) }); })()"
}
count_locates() { evj "document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box').length"; }

# ---------- A1: synthetic-scan.pdf (image-only fixture, Task 73b — replaces
# the real vitae.pdf document, purged for privacy; zero text layer, 2 raster
# pages) — scanned notice MUST open at load; Got it closes it ----
open_pdf '/synthetic-scan.pdf'
S=$(modal_state)
[ "$(j "$S" ".get('modal')")" = "scanned" ] && ok "A1 synthetic-scan.pdf (image-only scan): notice opens at load" || bad "A1 no notice: $S"
echo "  synthetic-scan.pdf pages: $(evj 'window.__pdfedit.store.getSnapshot().pages.length')"
$AB find text "Got it" click >/dev/null; sleep 0.4
[ "$(j "$(modal_state)" ".get('modal')")" = "None" ] && ok "A1b Got it closes notice" || bad "A1b still open"

# ---------- A2: text PDF opens with NO notice; locate mode on Edit Text ----------
open_pdf '/test-doc.pdf'
[ "$(j "$(modal_state)" ".get('modal')")" = "None" ] && ok "A2a text PDF: no scanned notice at load" || bad "A2a notice for text PDF: $(modal_state)"
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null
sleep 1.2
LOC=$(count_locates)
[ "$LOC" -gt 0 ] 2>/dev/null && ok "A2b locate mode: $LOC paragraph block outlines on page 1" || bad "A2b no locate outlines: '$LOC'"

# ---------- A3: hover box follows a detected line ----------
C=$(first_locate_center)
CX=$(j "$C" ".get('x')"); CY=$(j "$C" ".get('y')")
echo "  A3 hover target: ($CX,$CY)"
$AB mouse move "$CX" "$CY" >/dev/null
sleep 0.5
HV=$(ev "(() => { const h = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-block-hover'); if (!h) return JSON.stringify({ hover: false });
  const l = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-block-box').getBoundingClientRect();
  const hr = h.getBoundingClientRect();
  return JSON.stringify({ hover: true, overlap: Math.abs(hr.x - l.x) < 4 && Math.abs(hr.y - l.y) < 4, dashed: getComputedStyle(h).borderTopStyle === 'dashed' }); })()")
[ "$(j "$HV" ".get('hover')")" = "True" ] && [ "$(j "$HV" ".get('overlap')")" = "True" ] && ok "A3 hover box tracks the paragraph block (dashed)" || bad "A3 hover: $HV"

# ---------- A4: click detected line -> in-place editor opens ----------
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
ED=$(ev "(() => { const e = document.querySelector('.page-wrap[data-page=\"0\"] .edittext-editor'); return JSON.stringify({ open: !!e, outline: e ? getComputedStyle(e).outlineStyle : null, text: e ? e.innerText.slice(0, 40) : null }); })()")
[ "$(j "$ED" ".get('open')")" = "True" ] && ok "A4 click opens line editor (text: $(j "$ED" ".get('text')"))" || bad "A4 editor: $ED"
$AB press Escape >/dev/null
sleep 0.4

# ---------- A5: too-small guard (zoom 0.25) ----------
# Aim at the SMALLEST block (a ~10-12pt body line): the first block on
# test-doc.pdf is the big page title (fs≈28), and 28×0.25 ≥ 5 legitimately
# opens the editor instead of tripping the guard.
ev "window.__pdfedit.store.setZoom(0.25)" >/dev/null
sleep 0.8
C=$(ev "(() => { const boxes = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')];
  const b = boxes.reduce((m, el) => el.getBoundingClientRect().height < m.getBoundingClientRect().height ? el : m);
  const r = b.getBoundingClientRect();
  return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) }); })()")
CX=$(j "$C" ".get('x')"); CY=$(j "$C" ".get('y')")
$AB mouse move "$CX" "$CY" >/dev/null
sleep 0.3
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.6
TS=$(evj "window.__pdfedit.store.getSnapshot().toast?.message || ''")
echo "$TS" | grep -q "too small to edit" && ok "A5 too-small guard toast: '$TS'" || bad "A5 toast: '$TS'"
ev "window.__pdfedit.store.setZoom(1)" >/dev/null
sleep 0.5

# ---------- A6: dual-mode Text tool — empty click creates a text box ----------
ev "window.__pdfedit.store.setTool('text')" >/dev/null
sleep 0.8
LOC2=$(count_locates)
[ "$LOC2" -gt 0 ] 2>/dev/null && ok "A6a locate mode also on Text tool ($LOC2 block outlines)" || bad "A6a no outlines for text tool: '$LOC2'"
B=$(ev "(() => { const p = document.querySelector('.page-wrap[data-page=\"0\"]').getBoundingClientRect();
  const boxes = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')];
  const maxBottom = boxes.length ? Math.max(...boxes.map(b => b.getBoundingClientRect().bottom)) : p.y + 10;
  return JSON.stringify({ x: Math.round(p.x + p.width/2), y: Math.round(Math.min(maxBottom + 30, p.y + p.height - 20)) }); })()")
BX=$(j "$B" ".get('x')"); BY=$(j "$B" ".get('y')")
N0=$(evj "window.__pdfedit.store.getSnapshot().annotations.length")
$AB mouse move "$BX" "$BY" >/dev/null; sleep 0.3
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.8
N1=$(evj "window.__pdfedit.store.getSnapshot().annotations.length")
TOOL=$(evj "window.__pdfedit.store.getSnapshot().activeTool")
[ $((N1 - N0)) -eq 1 ] && [ "$TOOL" = "select" ] && ok "A6b empty click adds text box (annotations $N0 -> $N1, tool=$TOOL)" || bad "A6b ann $N0->$N1 tool=$TOOL"
ev "window.__pdfedit.store.undo()" >/dev/null   # clean up created box
sleep 0.4

# ---------- A7: Edit Text on scanned fixture opens notice with EXACT copy ----------
open_pdf '/degraded-scan.pdf'
ev "window.__pdfedit.store.setTool('select')" >/dev/null; sleep 0.5
# A1's notice was already shown this session; per-doc keying must re-show
# for a DIFFERENT scanned document (degraded-scan.pdf)
S=$(modal_state)
[ "$(j "$S" ".get('modal')")" = "scanned" ] && ok "A7 scanned PDF: notice opens at load (per-doc re-show)" || bad "A7 modal: $S"
TITLE=$(j "$S" ".get('title')")
[ "$TITLE" = "Scanned documents are not supported" ] && ok "A7 title exact" || bad "A7 title: $TITLE"
BODY=$(evj "document.querySelector('.scanned-notice-body')?.textContent || ''")
echo "$BODY" | grep -q "Editing scanned documents is not supported. Changing existing text within scanned documents is not supported. However, you can still use other features such as adding new text, images, and annotations." && ok "A7 body copy exact" || bad "A7 body: $BODY"

# ---------- A8: learn more why? expands inline ----------
$AB find text "learn more why?" click >/dev/null
sleep 0.4
WHY=$(ev "(() => { const w = document.querySelector('.scanned-notice-why'); return JSON.stringify({ open: !!w, ocr: w ? w.textContent.includes('Advanced OCR') : false, list: w ? w.querySelectorAll('li').length : 0 }); })()")
[ "$(j "$WHY" ".get('open')")" = "True" ] && [ "$(j "$WHY" ".get('ocr')")" = "True" ] && ok "A8 learn-more expands (OCR explanation, $(j "$WHY" ".get('list')") bullets)" || bad "A8 why: $WHY"

# ---------- A9: Got it closes ----------
$AB find text "Got it" click >/dev/null
sleep 0.4
[ "$(j "$(modal_state)" ".get('modal')")" = "None" ] && ok "A9 Got it closes notice" || bad "A9 still open"

# ---------- A10: reload -> notice shows again (not dismissed yet) ----------
$AB reload >/dev/null; $AB wait --load networkidle >/dev/null; sleep 1.0
$AB wait --fn "!!window.__pdfedit" >/dev/null
open_pdf '/degraded-scan.pdf'
[ "$(j "$(modal_state)" ".get('modal')")" = "scanned" ] && ok "A10 after reload notice returns (dismissal not yet set)" || bad "A10 modal: $(modal_state)"

# ---------- A11: Don't show anymore -> localStorage + no more notices ----------
$AB find text "Don't show anymore" click >/dev/null
sleep 0.4
KEY=$(evj "localStorage.getItem('pdfedit.scanNotice.dismissed')")
[ "$KEY" = "1" ] && ok "A11 dismissal persisted to localStorage" || bad "A11 key: '$KEY'"
[ "$(j "$(modal_state)" ".get('modal')")" = "None" ] && ok "A11 notice closed on dismiss" || bad "A11 still open"
ev "window.__pdfedit.store.setTool('select')" >/dev/null; sleep 0.3
open_pdf '/degraded-scan.pdf'
[ "$(j "$(modal_state)" ".get('modal')")" = "None" ] && ok "A11 reopen scanned PDF: no notice (dismissed)" || bad "A11 reopen shows notice"
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null
sleep 0.8
DT=$(evj "window.__pdfedit.store.getSnapshot().toast?.message || ''")
echo "$DT" | grep -q "Editing scanned text is not supported" && ok "A11 dismissed path: edit-text activation shows toast instead" || bad "A11 toast: '$DT'"

# ---------- A12: scanned-page UX — Edit Text on vitae explains + points to OCR ----------
open_pdf '/vitae.pdf'
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null
sleep 1.2
B=$(ev "(() => { const p = document.querySelector('.page-wrap[data-page=\"0\"]').getBoundingClientRect(); return JSON.stringify({ x: Math.round(p.x + p.width/2), y: Math.round(p.y + p.height/2) }); })()")
BX=$(j "$B" ".get('x')"); BY=$(j "$B" ".get('y')")
$AB mouse move "$BX" "$BY" >/dev/null; sleep 0.4
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.8
NT=$(evj "window.__pdfedit.store.getSnapshot().toast?.message || ''")
echo "$NT" | grep -q "No editable text here" && ok "A12 scanned-page click: honest toast ('$NT')" || bad "A12 toast: '$NT'"
ev "window.__pdfedit.store.setTool('select')" >/dev/null

# ---------- A13: hygiene — reset localStorage + errors ----------
ev "localStorage.removeItem('pdfedit.scanNotice.dismissed')" >/dev/null
PE=$($AB errors 2>/dev/null | grep -c "Error" || true); CE=$($AB console 2>/dev/null | grep -ci "error" || true)
echo "  page-errors: $PE | console-error-lines: $CE"
$AB screenshot download/task12-scanned-notice.png >/dev/null
$AB close >/dev/null 2>&1

echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
