#!/bin/bash
# Task 13 E2E — Advanced OCR (editing + conversion), page navigation,
# reference-engine converters, and font-feature regression.
set -u
AB="agent-browser --session t13"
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
ev()  { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --load networkidle >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1; $AB console --clear >/dev/null 2>&1

open_pdf() {
  ev "(async () => {
    const res = await fetch('$1');
    const file = new File([await res.arrayBuffer()], '$2', { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    return 'opened';
  })()" >/dev/null 2>&1
  $AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null 2>&1
  sleep 1.2
}

echo "=== A: page navigation (< > buttons + keys) ==="
open_pdf '/nav-test-12.pdf' 'n.pdf'
N=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
[ "$N" = "12" ] && ok "A0 12-page doc opened" || bad "A0 pages=$N"
$AB eval "window.__pdfedit.store.setViewMode('continuous')" >/dev/null; sleep 0.8
for i in 1 2 3 4 5; do
  $AB eval "document.querySelector('button[aria-label=\"Next page\"]').click()" >/dev/null; sleep 1.1
done
P=$(evj "window.__pdfedit.store.getSnapshot().currentPageIndex")
[ "$P" = "5" ] && ok "A1 continuous: 5× Next → page 5" || bad "A1 page=$P"
for i in 1 2 3; do
  $AB eval "document.querySelector('button[aria-label=\"Previous page\"]').click()" >/dev/null; sleep 1.1
done
P=$(evj "window.__pdfedit.store.getSnapshot().currentPageIndex")
[ "$P" = "2" ] && ok "A2 continuous: 3× Prev → page 2" || bad "A2 page=$P"
$AB eval "window.__pdfedit.store.setViewMode('single')" >/dev/null; sleep 0.6
$AB eval "window.__pdfedit.store.setCurrentPage(0)" >/dev/null; sleep 0.5
$AB eval "document.querySelector('button[aria-label=\"Next page\"]').click()" >/dev/null; sleep 0.8
P=$(evj "window.__pdfedit.store.getSnapshot().currentPageIndex")
[ "$P" = "1" ] && ok "A3 single: Next → page 1" || bad "A3 page=$P"
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); undefined" >/dev/null; sleep 0.6
P=$(evj "window.__pdfedit.store.getSnapshot().currentPageIndex")
[ "$P" = "2" ] && ok "A4 ArrowRight key → page 2" || bad "A4 key nav page=$P"
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); undefined" >/dev/null; sleep 0.6
P=$(evj "window.__pdfedit.store.getSnapshot().currentPageIndex")
[ "$P" = "1" ] && ok "A5 ArrowLeft key → page 1" || bad "A5 key nav page=$P"

echo "=== B: font dropdown regression (re-applied after crash) ==="
ev "window.__pdfedit.store.setCurrentPage(0)" >/dev/null; sleep 1
$AB eval "window.__pdfedit.store.setTool('text')" >/dev/null; sleep 0.6
PAGESEL="document.querySelector('.page-wrap[data-page=\"0\"]')"
BX=$(evj "(() => { const r = $PAGESEL.getBoundingClientRect(); return Math.round(r.x + r.width*0.08); })()")
BY=$(evj "(() => { const r = $PAGESEL.getBoundingClientRect(); return Math.round(r.y + r.height*0.35); })()")
$AB mouse move "$BX" "$BY" >/dev/null; sleep 0.3
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 0.8
# Task 89 — type through the REAL input pipeline (execCommand drives the same
# beforeinput/input events as keystrokes). The old store-side updateAnnotation
# bypassed the uncontrolled contentEditable, so the DOM stayed empty and the
# Escape-blur empty-discard deleted the box — a harness artifact, not app code.
ev "(() => { const el = document.querySelector('.ann-text.editing'); if (!el) return 'NO-EDITOR'; el.focus(); document.execCommand('insertText', false, 'Sample 0123'); return 'typed'; })()" >/dev/null
$AB press Escape >/dev/null; sleep 0.2
ev "window.__pdfedit.store.select(window.__pdfedit.store.getSnapshot().annotations[0]?.id ?? null)" >/dev/null; sleep 0.3
OPTG="[...document.querySelectorAll('.properties-panel select.pe-select optgroup')]"
[ "$(evj "$OPTG.length")" = "3" ] && ok "B1 Font select has 3 optgroups" || bad "B1 optgroups=$(evj "$OPTG.length")"
VALS=$(evj "[...document.querySelectorAll('.properties-panel select.pe-select option')].map((o) => o.value).join(',')")
echo "$VALS" | rg -q "calibri,arial,helvetica,verdana,times,georgia" && ok "B2 all 6 named fonts present" || bad "B2 vals=$VALS"
ev "(() => { const sel = document.querySelector('.properties-panel select.pe-select'); const s = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; s.call(sel, 'calibri'); sel.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()" >/dev/null; sleep 0.3
F=$(evj "window.__pdfedit.store.getSnapshot().annotations[0]?.fontFamily")
[ "$F" = "calibri" ] && ok "B3 font switch → calibri" || bad "B3 fam=$F"
ev "window.__pdfedit.store.undo()" >/dev/null

echo "=== C: Advanced OCR on scanned fixture (editing feature) ==="
open_pdf '/degraded-scan.pdf' 's.pdf'
$AB eval "window.__pdfedit.store.openModal('advancedocr')" >/dev/null; sleep 0.8
TITLE=$(evj "document.querySelector('.modal-card h2')?.textContent ?? 'none'")
echo "$TITLE" | rg -q "Advanced OCR" && ok "C1 Advanced OCR modal opens" || bad "C1 title=$TITLE"
OCR=$(evj "window.__pdfedit.debugAdvancedOcr('all')" 2>/dev/null)
echo "  OCR raw: $OCR"
echo "$OCR" | rg -q 'error' && bad "C2 OCR engine error: $OCR" || ok "C2 OCR engine builds searchable layer"
$AB eval "window.__pdfedit.debugAdvancedOcr('all').then(r => { window.__ocrWords = (r.perPage || []).reduce((a, p) => a + p.words, 0); window.__ocrSize = r.size || 0; return r.error ? 'ERR:' + r.error : 'ok'; })" >/dev/null 2>&1
sleep 1
OW=$(evj "window.__ocrWords ?? 0")
OS=$(evj "window.__ocrSize ?? 0")
[ "$OW" -ge 1 ] 2>/dev/null && ok "C3 OCR recognized $OW words (layer size $OS bytes)" || bad "C3 words=$OW size=$OS"

echo "=== D: PDF → DOCX conversion (reference engine) ==="
open_pdf '/test-doc.pdf' 't.pdf'
DX=$(evj "window.__pdfedit.debugConvertDocx()" 2>/dev/null)
echo "  docx: $DX"
echo "$DX" | rg -q "'head': 'PK'" && ok "D1 convertPdfToDocx → valid docx zip" || bad "D1 result=$DX"

echo "=== E: PDF → EPUB conversion (reference engine) ==="
EP=$(evj "window.__pdfedit.debugConvertEpub()" 2>/dev/null)
echo "  epub: $EP"
echo "$EP" | rg -q "'len': [0-9]{3,}" && ok "E1 convertPdfToEpub → EPUB payload" || bad "E1 result=$EP"

echo "=== F: PDF/A preflight engine ==="
PF=$(evj "window.__pdfedit.debugPreflight()" 2>/dev/null)
echo "  preflight: $PF"
echo "$PF" | rg -q 'isPdfA1bCompliant' && ok "F1 preflight returns structured verdict" || bad "F1 result=$PF"

echo "=== G: DOCX → PDF conversion (open-path) ==="
GX=$(evj "window.__pdfedit.debugDocxToPdf()" 2>/dev/null)
echo "  docx2pdf: $GX"
echo "$GX" | rg -q "'pages': 1" && ok "G1 DOCX → PDF renders (1 page, heading+table model)" || bad "G1 result=$GX"

echo "=== H: page/console health ==="
ERRTEXT=$($AB errors 2>&1 | head -4)
if [ -z "$ERRTEXT" ] || echo "$ERRTEXT" | rg -qi "no page errors|0 page"; then
  ok "H1 zero page errors"
else
  echo "  raw: $ERRTEXT"; bad "H1 page errors present"
fi

$AB close >/dev/null 2>&1
echo "=== RESULT: $PASS pass / $FAIL fail ==="
[ "$FAIL" = "0" ]
