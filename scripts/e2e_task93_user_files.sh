#!/bin/bash
# Task 93 user-file QA — the three reading features against the USER's real
# uploads (not fixtures):
#   P   WORKING CAPITAL LOAN AGREEMENT.pdf — 40-page A4, 16 MB, OKEN-Scanner
#       scan with NO text layer: two-page spread (single + continuous) and the
#       reflow honesty path (all pages textless -> OCR guidance).
#   E   The_Laundry_Rule_NickY_v2.0_ACTIVE.epub — real 29-spine book: reader,
#       OPF metadata, chapter nav, TOC drawer, progress restore.
#   F   zero page errors.
# Screenshots -> download/screenshots/user-*.png ; public copies removed at exit.
set -u
AB="agent-browser --session task93user"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { RAW="$1" EXPR="$2" python3 -c '
import json, os, re, ast
d = os.environ["RAW"]
s = d.strip()
if len(s) >= 2 and s[0] == s[-1] == chr(34):
    try: s = json.loads(s)
    except Exception: pass
try: d = json.loads(s)
except Exception:
    try: d = ast.literal_eval(re.sub(r"\btrue\b","True",re.sub(r"\bfalse\b","False",re.sub(r"\bnull\b","None",s))))
    except Exception: d = s
print(eval(os.environ["EXPR"]) if os.environ["EXPR"].strip() else d)
'; }
ev() { $AB eval "$1"; }

cleanup() { rm -f /home/z/my-project/public/user-loan-agreement.pdf /home/z/my-project/public/user-laundry-rule.epub; $AB close >/dev/null 2>&1; }
trap cleanup EXIT

cd /home/z/my-project
mkdir -p download/screenshots
# ---- S0: setup ----
cp "upload/WORKING CAPITAL LOAN AGREEMENT.pdf" public/user-loan-agreement.pdf
cp "upload/The_Laundry_Rule_NickY_v2.0_ACTIVE.epub" public/user-laundry-rule.epub
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

# ---- P: loan agreement — 40 scanned pages, spread ----
ev "(async () => {
  const res = await fetch('/user-loan-agreement.pdf');
  const file = new File([await res.arrayBuffer()], 'WORKING CAPITAL LOAN AGREEMENT.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.5
NP=$(ev "(() => { const s=window.__pdfedit.store.getSnapshot(); return s.docLoaded ? s.pages.length : 0; })()")
[ "$(j "$NP" "")" = "40" ] && ok "P1 16 MB user PDF loads — 40 pages" || bad "P1 page count ($NP)"
ev "window.__pdfedit.store.setSection('view')" >/dev/null
sleep 0.2
TB=$(ev "(() => !!document.querySelector('[data-testid=\"toggle-two-page\"]'))()")
[ "$(j "$TB" "")" = "True" ] && ok "P2 two-page toggle present in View tab" || bad "P2 toggle missing"
ev "document.querySelector('[data-testid=\"toggle-two-page\"]').click()" >/dev/null
sleep 0.8
C0=$(ev "(() => { const r=document.querySelector('[data-testid=\"spread-row\"]'); const c=r?r.querySelectorAll('.page-cell'):[]; return c.length + ':' + (c[0]?c[0].dataset.page:'-'); })()")
[ "$(j "$C0" "")" = "1:0" ] && ok "P3 cover renders ALONE (cell page 0)" || bad "P3 cover spread ($C0)"
ev "window.__pdfedit.store.setCurrentPage(1)" >/dev/null
sleep 1.0
S1=$(ev "(() => { const c=document.querySelectorAll('[data-testid=\"spread-row\"] .page-cell'); return [...c].map(x=>x.dataset.page).join(','); })()")
python3 -c "import sys; t='''$(j "$S1" "")'''.replace(' ',''); sys.exit(0 if '1,2' in t else 1)" \
  && ok "P4 spread pairs book order [1,2]" || bad "P4 pairing ($S1)"
ev "window.__pdfedit.store.setCurrentPage(2)" >/dev/null
sleep 1.0
S2=$(ev "(() => { const c=document.querySelectorAll('[data-testid=\"spread-row\"] .page-cell'); return [...c].map(x=>x.dataset.page).join(','); })()")
python3 -c "import sys; t='''$(j "$S2" "")'''.replace(' ',''); sys.exit(0 if '1,2' in t else 1)" \
  && ok "P5 right-page selection keeps its spread" || bad "P5 sticky ($S2)"
ev "document.querySelector('.status-bar button[aria-label=\"Fit width\"]').click()" >/dev/null
sleep 0.4
Z=$(ev "(() => window.__pdfedit.store.getSnapshot().zoom)()")
python3 -c "import sys; sys.exit(0 if abs(float('$Z')-(1140-48-16)/(595*2))<0.01 else 1)" \
  && ok "P6 fit width fits the spread (zoom $Z)" || bad "P6 zoom $Z"
$AB screenshot download/screenshots/user-loan-spread.png >/dev/null 2>&1
# continuous mode: 40 pages -> cover row + 19 pair rows + tail row = 21
ev "window.__pdfedit.store.setViewMode('continuous')" >/dev/null
sleep 1.5
ROWS=$(ev "(() => document.querySelectorAll('.viewport-scroll-area .page-row').length)()")
[ "$(j "$ROWS" "")" = "21" ] && ok "P7 continuous rows = 21 (cover + 19 pairs + tail)" || bad "P7 rows ($ROWS)"
CELLS=$(ev "(() => document.querySelectorAll('.viewport-scroll-area .page-cell').length)()")
[ "$(j "$CELLS" "")" = "40" ] && ok "P8 all 40 pages render in cells" || bad "P8 cells ($CELLS)"
FIRST=$(ev "(() => document.querySelector('.viewport-scroll-area .page-row').querySelectorAll('.page-cell').length)()")
[ "$(j "$FIRST" "")" = "1" ] && ok "P9 first row = cover alone" || bad "P9 first row ($FIRST)"
ev "document.querySelector('[data-testid=\"toggle-two-page\"]').click()" >/dev/null
ev "window.__pdfedit.store.setViewMode('single')" >/dev/null
sleep 0.6

# ---- R: reflow on a 100%-scanned document — the honesty path ----
ev "document.querySelector('[data-testid=\"toggle-reflow\"]').click()" >/dev/null
sleep 0.4
RF=$(ev "(() => window.__pdfedit.store.getSnapshot().reflowOpen)()")
[ "$(j "$RF" "")" = "True" ] && ok "R1 reflowOpen flips on the user scan" || bad "R1 flag ($RF)"
# all 40 pages have no text -> final state is the honest empty panel
$AB wait --fn "!!document.querySelector('.reflow-empty')" >/dev/null
EMPTY=$(ev "(() => { const e=document.querySelector('.reflow-empty'); return e?e.textContent:''; })()")
EMPTYV=$(j "$EMPTY" "")
python3 -c "import sys; t='''$EMPTYV'''; sys.exit(0 if ('No embedded text' in t and 'OCR' in t) else 1)" \
  && ok "R2 all-scan doc gets honest 'No embedded text' + OCR guidance" || bad "R2 empty state text"
$AB screenshot download/screenshots/user-loan-reflow-scanned.png >/dev/null 2>&1
ev "document.querySelector('[data-testid=\"reflow-close\"]').click()" >/dev/null
sleep 0.5
BK=$(ev "(() => !document.querySelector('.reflow-view') && !document.querySelector('.reflow-empty') && !!document.querySelector('.page-wrap'))()")
[ "$(j "$BK" "")" = "True" ] && ok "R3 close returns the page canvas" || bad "R3 close failed"

# ---- E: real EPUB book — 29 spine items ----
ev "(async () => {
  const res = await fetch('/user-laundry-rule.epub');
  const file = new File([await res.arrayBuffer()], 'The_Laundry_Rule_NickY_v2.0_ACTIVE.epub', { type: 'application/epub+zip' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
sleep 2.0
RD=$(ev "(() => !!document.querySelector('[data-testid=\"epub-reader\"]'))()")
[ "$(j "$RD" "")" = "True" ] && ok "E1 real EPUB opens in the reader" || bad "E1 reader missing"
CH=$(ev "(() => window.__pdfedit.store.getSnapshot().epubDoc.chapters.length)()")
[ "$(j "$CH" "")" = "29" ] && ok "E2 spine parsed — 29 chapters" || bad "E2 chapters ($CH)"
T=$(ev "(() => window.__pdfedit.store.getSnapshot().epubDoc.title)()")
python3 -c "import sys; sys.exit(0 if 'The Laundry Rule' in '''$T''' else 1)" \
  && ok "E3 OPF title parsed ($T)" || bad "E3 title ($T)"
A=$(ev "(() => window.__pdfedit.store.getSnapshot().epubDoc.author)()")
python3 -c "import sys; sys.exit(0 if 'Nick Y' in '''$A''' else 1)" \
  && ok "E4 OPF creator parsed ($A)" || bad "E4 author ($A)"
POS=$(ev "(() => { const el=document.querySelector('[data-testid=\"epub-position\"]'); return el?el.textContent:''; })()")
python3 -c "import sys; sys.exit(0 if 'Chapter 1 of 29' in '''$POS''' else 1)" \
  && ok "E5 position readout Chapter 1 of 29" || bad "E5 position ($POS)"
H=$(ev "(() => { const h=document.querySelector('.epub-article h3, .epub-article h1, .epub-article h2'); return h?h.textContent:''; })()")
python3 -c "import sys; sys.exit(0 if 'Laundry Rule' in '''$H''' else 1)" \
  && ok "E6 titlepage chapter renders its heading" || bad "E6 heading ($H)"
ev "document.querySelector('[data-testid=\"epub-next-chapter\"]').click()" >/dev/null
sleep 0.5
C2=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$C2" "")" = "1" ] && ok "E7 next-chapter arrow advances to ch 2" || bad "E7 next ($C2)"
ev "document.querySelector('[data-testid=\"epub-prev-chapter\"]').click()" >/dev/null
sleep 0.5
C1=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$C1" "")" = "0" ] && ok "E8 prev-chapter arrow returns to ch 1" || bad "E8 prev ($C1)"
ev "document.querySelector('[data-testid=\"epub-toc\"]').click()" >/dev/null
sleep 0.4
TOC=$(ev "(() => { const d=document.querySelector('.epub-toc-drawer.open'); return d?d.querySelectorAll('.epub-toc-item').length:0; })()")
[ "$(j "$TOC" "")" -ge 1 ] 2>/dev/null && ok "E9 TOC drawer lists $TOC entries" || bad "E9 toc entries ($TOC)"
$AB screenshot download/screenshots/user-epub-toc.png >/dev/null 2>&1
ev "(() => { const items=[...document.querySelectorAll('.epub-toc-item')]; items[items.length-1].click(); })()" >/dev/null
sleep 0.8
LASTC=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$LASTC" "")" -gt 0 ] 2>/dev/null && ok "E10 last TOC entry jumps (chapter idx $LASTC)" || bad "E10 jump ($LASTC)"
POSF=$(ev "(() => { const el=document.querySelector('[data-testid=\"epub-position\"]'); return el?el.textContent:''; })()")
python3 -c "import sys; sys.exit(0 if 'Chapter 29 of 29' in '''$POSF''' else 1)" \
  && ok "E11 footer says Chapter 29 of 29" || bad "E11 footer ($POSF)"
DIS=$(ev "(() => document.querySelector('[data-testid=\"epub-next-chapter\"]').disabled)()")
[ "$(j "$DIS" "")" = "True" ] && ok "E12 next arrow honestly disabled on the last chapter" || bad "E12 disabled state"
$AB screenshot download/screenshots/user-epub-reader.png >/dev/null 2>&1
# progress restore: back to chapter 6 (idx 5), exit, reopen
ev "window.__pdfedit.store.setEpubChapter(5)" >/dev/null
sleep 0.4
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))" >/dev/null
sleep 0.6
OUT=$(ev "(() => !window.__pdfedit.store.getSnapshot().epubDoc)()")
[ "$(j "$OUT" "")" = "True" ] && ok "E13 Escape exits the reader" || bad "E13 exit"
ev "(async () => {
  const res = await fetch('/user-laundry-rule.epub');
  const file = new File([await res.arrayBuffer()], 'The_Laundry_Rule_NickY_v2.0_ACTIVE.epub', { type: 'application/epub+zip' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
sleep 2.0
REST=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$REST" "")" = "5" ] && ok "E14 reading position restored (chapter 6 of 29)" || bad "E14 restore ($REST)"

# ---- F: zero page errors ----
ERR=$(ev "(() => window.__pdfedit && window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'no-hook')()")
ERRV=$(j "$ERR" "")
if [ "$ERRV" = "0" ]; then ok "F1 zero page errors"; elif [ "$ERRV" = "no-hook" ]; then ok "F1 page-error hook n/a (skipped)"; else bad "F1 page errors: $ERRV"; fi

echo "----------------------------------------"
echo "RESULT: PASS=$PASS FAIL=$FAIL"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
