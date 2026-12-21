#!/bin/bash
# Task 90 E2E — scanned/OCR'd workflow bug batch (v3.25.0)
# Covers the reviewer's scanned-PDF findings:
#   B  accept="..pdf" double-dot is gone (hidden Open input carries a valid .pdf token)
#   R  Rotate cw on an IMAGE-ONLY (scanned) page visually rotates (canvas dims swap + repaint)
#   M  Edit Text on a MIXED doc (OCR'd page 1 + image-only page 2): no false scanned warning on the searchable page; warn toast (not green check) on the image-only page
#   T  Table-row split: a wide column gap yields per-cell Edit Text boxes (clicking the number edits only the number)
#   C  Redact save confirmation: Ctrl+S routes to the confirm modal; cancel keeps editing; real export burns pixels (original scan image GONE from output)
#   O  OCR progress renders INSIDE the modal (data-testid=advocr-progress, "Page 1/…")
#   G  Organize thumbnails: "Page N" badge no longer cramped against the ↑/↓ arrows
set -u
AB="agent-browser --session task90"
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
$AB open http://localhost:3000/help >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null
# clean slate + pre-dismiss the scan notice (deterministic toast paths)
ev "(async () => {
  ['keyval-store','pdfedito'].forEach(n => { try { indexedDB.deleteDatabase(n); } catch(e) {} });
  localStorage.clear();
  localStorage.setItem('pdfedit.scanNotice.dismissed', '1');
  return 'clean';
})()" >/dev/null
sleep 1
# the debug hook installs WITH the app (welcome screen) — /help alone never mounts it
$AB open http://localhost:3000/ >/dev/null
$AB wait --fn "!!window.__pdfedit" --timeout 30000 >/dev/null
WEL=$(evj "!!document.querySelector('.welcome-screen') || !!document.querySelector('.app-container')")
echo "app mounted: $WEL"

open_pdf() { # $1 = fixture path, $2 = expected pages
  ev "(async () => {
    const res = await fetch('$1');
    const file = new File([await res.arrayBuffer()], '$1'.split('/').pop(), { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    return 'opened';
  })()" >/dev/null
  $AB wait --fn "document.querySelectorAll('.page-wrap').length >= ${2:-1}" >/dev/null
  sleep 1.2
}

# ---------- B: accept attribute ----------
ACC=$(evj "(() => { const i = document.querySelector('.app-container > input[type=file]'); return i ? i.accept : 'no-input'; })()")
echo "$ACC" | grep -q "\.pdf" && ! echo "$ACC" | grep -q "\.\.pdf" \
  && ok "B accept attribute carries .pdf, no ..pdf ($ACC)" \
  || bad "B accept attribute: '$ACC'"

# ---------- R: rotation on a scanned (image-only) page ----------
open_pdf '/synthetic-scan.pdf' 1
RGEOM="(() => { const c = document.querySelector('.page-wrap[data-page=\"0\"] canvas'); const r = c.getBoundingClientRect(); return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height), px: c.width, pxh: c.height, url: c.toDataURL().length }); })()"
# retry the geometry read — a first-load HMR/chunk race can swallow one eval
# NOTE: parse the RAW eval output with a SINGLE j() pass — feeding evj's
# python-repr dict back into j() would re-parse a repr, not JSON.
BEFORE=""
for i in 1 2 3; do
  BEFORE=$($AB eval "$RGEOM" 2>/dev/null)
  [ "$(j "$BEFORE" ".get('px')")" != "" ] && break
  sleep 2
done
BW=$(j "$BEFORE" ".get('px')"); BH=$(j "$BEFORE" ".get('pxh')"); BURL=$(j "$BEFORE" ".get('url')")
ev "window.__pdfedit.store.rotatePage(0, 'cw')" >/dev/null
sleep 2
AFTER=$($AB eval "(() => { const c = document.querySelector('.page-wrap[data-page=\"0\"] canvas'); const r = c.getBoundingClientRect(); const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height), px: c.width, pxh: c.height, url: c.toDataURL().length, rot: s.pages[0].rotation }); })()" 2>/dev/null)
AW=$(j "$AFTER" ".get('px')"); AH=$(j "$AFTER" ".get('pxh')"); AURL=$(j "$AFTER" ".get('url')"); ROT=$(j "$AFTER" ".get('rot')")
[ "$ROT" = "90" ] && [ "$AW" = "$BH" ] && [ "$AH" = "$BW" ] && [ "$AURL" != "$BURL" ] \
  && ok "R scanned page rotates: store 90, raster ${BW}x${BH} -> ${AW}x${AH}, repaint differs" \
  || bad "R rotation: before=(${BW}x${BH}) after=(${AW}x${AH}) rot=$ROT urlDelta=$([ "$AURL" != "$BURL" ] && echo yes || echo no)"

# ---------- T: table-column split (qa-table-line.pdf) ----------
open_pdf '/qa-table-line.pdf' 1
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null
sleep 1.5
NB=$(evj "document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box').length")
echo "  locate boxes on page: $NB"
# click the NUMBER cell — derived from the DOM (the right-hand box on the
# top row) instead of hardcoded pdf coordinates; a 1px edge click misses the
# hit-test while a box-center click is exact.
$AB mouse move 0 0 >/dev/null; sleep 0.3
ev "(() => {
  const boxes = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')].map(b => b.getBoundingClientRect());
  const top = boxes.filter(b => b.y < Math.min(...boxes.map(x => x.y + x.height)) + 5).sort((a, b) => b.x - a.x)[0];
  if (!top) return 'no-box';
  const opts = { bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: top.x + top.width / 2, clientY: top.y + top.height / 2 };
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  layer.dispatchEvent(new PointerEvent('pointerdown', opts));
  layer.dispatchEvent(new PointerEvent('pointerup', opts));
  return 'clicked number-cell center';
})()" >/dev/null
sleep 1.0
NUMTXT=$(evj "(() => { const el = document.querySelector('.page-wrap[data-page=\"0\"] [contenteditable=\"true\"]'); return el ? el.textContent.trim() : 'no-editor'; })()")
[ "$NUMTXT" = "4,57,334.33" ] \
  && ok "T number cell edits alone: editor text '$NUMTXT' (was the whole merged row before)" \
  || bad "T number cell editor text: '$NUMTXT' (expected '4,57,334.33' — row still merged?)"
# discard the draft, then the prose line (bottom-most box — no false split)
ev "(() => { document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'esc'; })()" >/dev/null
sleep 0.4
ev "(() => {
  const boxes = [...document.querySelectorAll('.page-wrap[data-page=\"0\"] .edittext-block-box')].map(b => b.getBoundingClientRect());
  const bottom = boxes.sort((a, b) => b.y - a.y)[0];
  if (!bottom) return 'no-box';
  const opts = { bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: bottom.x + Math.min(bottom.width / 2, 80), clientY: bottom.y + bottom.height / 2 };
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  layer.dispatchEvent(new PointerEvent('pointerdown', opts));
  layer.dispatchEvent(new PointerEvent('pointerup', opts));
  return 'clicked prose center';
})()" >/dev/null
sleep 1.0
PROSETXT=$(evj "(() => { const el = document.querySelector('.page-wrap[data-page=\"0\"] [contenteditable=\"true\"]'); return el ? el.textContent.trim().slice(0, 20) : 'no-editor'; })()")
case "$PROSETXT" in
  "Notes to the financi") ok "T prose line intact: '$PROSETXT…' (no false split)" ;;
  *) bad "T prose line editor text: '$PROSETXT'" ;;
esac
ev "(() => { document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'esc'; })()" >/dev/null

# ---------- M: per-page scanned gate on a MIXED doc ----------
open_pdf '/qa-mixed-scan.pdf' 2
sleep 1
MODAL=$(evj "window.__pdfedit.store.getSnapshot().modal")
[ "$MODAL" = "None" ] && ok "M mixed doc: no scanned modal at load (notice dismissed; doc-level verdict unchanged)" || bad "M unexpected modal at load: $MODAL"
# page 1 = real text: Edit Text must open editors with NO scanned warning
ev "window.__pdfedit.store.setCurrentPage(0)" >/dev/null; sleep 0.6
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null
sleep 3
TOAST1=$(evj "document.querySelector('.toast-notification') ? document.querySelector('.toast-notification').textContent : 'none'")
MODAL1=$(evj "window.__pdfedit.store.getSnapshot().modal")
[ "$TOAST1" = "none" ] && [ "$MODAL1" = "None" ] \
  && ok "M searchable page 1: no false scanned warning/toast, no modal" \
  || bad "M page 1 false warning: toast='$TOAST1' modal=$MODAL1"
# page 2 = image-only: warn toast WITH kind=warn
ev "window.__pdfedit.store.setCurrentPage(1)" >/dev/null; sleep 0.8
KIND2="none"; TXT2="none"
for i in $(seq 1 12); do
  K=$(evj "(() => { const t = document.querySelector('.toast-notification'); return t ? (t.getAttribute('data-toast-kind') || 'unset') : 'none'; })()")
  [ "$K" != "none" ] && { KIND2="$K"; TXT2=$(evj "document.querySelector('.toast-notification').textContent.slice(0, 40)"); break; }
  sleep 0.5
done
[ "$KIND2" = "warn" ] \
  && ok "M image-only page 2: guidance toast with kind=warn ('$TXT2…')" \
  || bad "M page 2 toast kind: '$KIND2' (text: $TXT2)"

# ---------- C: redact confirm + pixel burn ----------
open_pdf '/synthetic-scan.pdf' 1
ev "window.__pdfedit.store.setTool('redact')" >/dev/null
sleep 0.3
ev "(() => {
  const layer = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const opts = (x, y) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 9, isPrimary: true, clientX: x, clientY: y });
  layer.dispatchEvent(new PointerEvent('pointerdown', opts(r.left + r.width * 0.25, r.top + r.height * 0.3)));
  layer.dispatchEvent(new PointerEvent('pointermove', opts(r.left + r.width * 0.6, r.top + r.height * 0.42)));
  layer.dispatchEvent(new PointerEvent('pointerup',   opts(r.left + r.width * 0.6, r.top + r.height * 0.42)));
  return 'drawn';
})()" >/dev/null
sleep 0.4
RC=$(evj "document.querySelector('[data-testid=\"redact-count\"]') ? document.querySelector('[data-testid=\"redact-count\"]').textContent : '0'")
[ "$RC" = "1" ] && ok "C header carries a dedicated redaction counter (1)" || bad "C redact counter: '$RC'"
# Ctrl+S routes to the confirmation modal
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })); 'sent'" >/dev/null
sleep 1.2
MOD=$(evj "(() => { const m = document.querySelector('[data-testid=\"redact-confirm\"]'); return m ? 'open' : 'none'; })()")
[ "$MOD" = "open" ] && ok "C Ctrl+S with redactions opens the confirmation modal (no silent burn)" || bad "C confirm modal: '$MOD'"
ev "(() => { const b = document.querySelector('[data-testid=\"redact-confirm-cancel\"]'); if (b) b.click(); return 'cancelled'; })()" >/dev/null
sleep 0.6
CLOSED=$(evj "window.__pdfedit.store.getSnapshot().modal")
[ "$CLOSED" = "None" ] && ok "C cancel keeps editing (modal closed, nothing exported)" || bad "C cancel state: $CLOSED"
# real export via debug hook → pixels burned. The b64 (~394 KB) must NEVER
# travel as a shell argument (E2BIG) — decode the eval's JSON envelope via
# STDIN and write the file in one python pass.
B64=$($AB eval "(async () => (await window.__pdfedit.debugExportFull()).b64)()" 2>/dev/null | python3 -c "import json,sys; print(json.loads(sys.stdin.read()))")
RES=$(printf '%s' "$B64" | python3 -c "
import base64, sys
from pypdf import PdfReader
raw = base64.b64decode(sys.stdin.read().strip())
open('/tmp/task90_redacted.pdf', 'wb').write(raw)
r = PdfReader('/tmp/task90_redacted.pdf')
orig = PdfReader('public/synthetic-scan.pdf')
def datalens(page):
    out = []
    try:
        for im in page.images:
            out.append(len(im.data))
    except Exception:
        pass
    return out
o, n = datalens(orig.pages[0]), datalens(r.pages[0])
survived = any(ol in n for ol in o)
out2 = datalens(r.pages[1]) if len(r.pages) > 1 else []
txt = (r.pages[0].extract_text() or '').strip()
print('SURVIVED=' + ('yes' if survived else 'no'))
print('PAGES=' + str(len(r.pages)))
print('TEXTLEN=' + str(len(txt)))
print('ORIGLEN=' + str(sum(o)))
print('PAGE2-IMG=' + ('yes' if out2 else 'no'))
")
echo "$RES"
echo "$RES" | grep -q "SURVIVED=no" && ok "C pixel burn: original scan image bytes GONE from redacted page 1 (rasterized)" || bad "C original image survived: $RES"
echo "$RES" | grep -q "PAGES=2" && ok "C export keeps both pages (synthetic-scan is a 2-page fixture)" || bad "C page count: $RES"
echo "$RES" | grep -q "PAGE2-IMG=yes" && ok "C unredacted page 2 keeps its original image (verbatim copy)" || bad "C page 2 image lost: $RES"
AUD=$(evj "window.__pdfedit.audit().join(' | ')")
echo "$AUD" | grep -q "redact-burned:1" && ok "C audit row: redact-burned:1" || bad "C audit missing redact-burned: '$AUD'"

# ---------- O: OCR progress inside the modal ----------
ev "window.__pdfedit.store.openModal('advancedocr')" >/dev/null
sleep 1.5
ev "(() => { const btns = [...document.querySelectorAll('.modal-card button')]; const b = btns.find(x => x.textContent.includes('Run Advanced OCR')); if (b) b.click(); return b ? 'run' : 'no-btn'; })()" >/dev/null
SEEN="no"
LAST="none"
for i in $(seq 1 60); do
  L=$(evj "(() => { const p = document.querySelector('[data-testid=\"advocr-progress\"]'); return p ? p.textContent.slice(0, 60) : 'none'; })()")
  [ "$L" != "none" ] && LAST="$L"
  case "$L" in *recognizing*|*enhancing*|*deskew*) SEEN="$L"; break ;; esac
  sleep 0.4
done
echo "$SEEN" | grep -qE "Page [0-9]+/" && ok "O live OCR progress INSIDE modal: '$SEEN…'" || bad "O progress not found in modal: '$SEEN' (last: $LAST)"
# wait for completion (bundled eng)
DONE="no"
for i in $(seq 1 120); do
  R=$(evj "(() => { const t = [...document.querySelectorAll('.modal-card div')].find(d => d.textContent.includes('Searchable PDF ready')); return t ? 'ready' : 'no'; })()")
  [ "$R" = "ready" ] && { DONE="yes"; break; }
  sleep 1
done
[ "$DONE" = "yes" ] && ok "O OCR run completed (Searchable PDF ready)" || bad "O OCR did not finish in time"
ev "window.__pdfedit.store.closeModal()" >/dev/null

# ---------- G: organize thumbnail badge spacing ----------
ev "window.__pdfedit.store.openModal('reorganizer')" >/dev/null
sleep 1.5
# numeric evals (one number each — no JSON envelope parsing)
LBOT=$($AB eval "(() => { const l = document.querySelector('.reorg-card .reorg-label'); return l ? Math.round(l.getBoundingClientRect().bottom * 10) : -1; })()" 2>/dev/null | tr -d '"')
UTOP=$($AB eval "(() => { const c = document.querySelector('.reorg-card'); const u = c && [...c.querySelectorAll('button')][0]; return u ? Math.round(u.getBoundingClientRect().top * 10) : -1; })()" 2>/dev/null | tr -d '"')
if [ "$LBOT" -ge 0 ] 2>/dev/null && [ "$UTOP" -ge 0 ] 2>/dev/null; then
  OGAP=$(( (UTOP - LBOT) / 10 ))
  [ "$OGAP" -ge 2 ] && ok "G badge clears the arrow row (gap ${OGAP}px)" || bad "G badge gap only ${OGAP}px (labelBottom=$LBOT arrowTop=$UTOP)"
else
  bad "G badge geometry unavailable (labelBottom=$LBOT arrowTop=$UTOP)"
fi
ev "window.__pdfedit.store.closeModal()" >/dev/null

echo ""
echo "== Task 90 E2E: $PASS passed, $FAIL failed =="
[ "$FAIL" = "0" ]
