#!/bin/bash
# Task 93 E2E — reading batch: two-page book spread (single + continuous),
# reflow reading column (streamed extraction, font/width controls, scanned
# honesty), EPUB reader (open → spine chapters, TOC, sanitizer XSS burn-down,
# internal links, images, progress restore, editor round trip).
# Fixtures are regenerable: qa-reading.pdf / qa-book.epub are deterministic
# builds — rebuild them when absent (fresh clones get the harness via git but
# the binaries themselves ride outside the curated text push).
set -u
cd /home/z/my-project
if [ ! -f public/qa-reading.pdf ] || [ ! -f public/qa-book.epub ]; then
  echo "fixtures missing — rebuilding via scripts/make_task93_fixtures.js"
  node scripts/make_task93_fixtures.js
fi
AB="agent-browser --session task93"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
lines = [l for l in sys.argv[1].strip().splitlines() if l.strip()]
raw = lines[-1] if lines else ''
try:
    d = json.loads(raw)
except Exception:
    d = raw
if isinstance(d, str):
    try:
        d = json.loads(d)
    except Exception:
        pass
print(d)
" "$1"; }
ev() { $AB eval "$1"; }

cd /home/z/my-project
OUT=$(mktemp -d)
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

ev "(async () => {
  const res = await fetch('/qa-reading.pdf');
  const file = new File([await res.arrayBuffer()], 'qa-reading.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# ---- A: two-page spread (single mode) ----
ev "window.__pdfedit.store.setSection('view')" >/dev/null
sleep 0.2
TB=$(ev "(() => !!document.querySelector('[data-testid=\"toggle-two-page\"]'))()")
[ "$(j "$TB" "")" = "True" ] && ok "A1 Two pages button in View tab" || bad "A1 two-page button missing"
ev "document.querySelector('[data-testid=\"toggle-two-page\"]').click()" >/dev/null
sleep 0.6
TPR=$(ev "(() => window.__pdfedit.store.getSnapshot().twoPage)()")
[ "$(j "$TPR" "")" = "True" ] && ok "A2 toggleTwoPage flips the store flag" || bad "A2 store flag not set"
SR=$(ev "(() => { const r=document.querySelector('[data-testid=\"spread-row\"]'); const cells=r?r.querySelectorAll('.page-cell'):[]; return cells.length; })()")
[ "$(j "$SR" "")" = "1" ] && ok "A3 cover page renders ALONE on the first spread" || bad "A3 cover spread count ($SR)"
ev "window.__pdfedit.store.setCurrentPage(1)" >/dev/null
sleep 0.8
SR2=$(ev "(() => { const r=document.querySelector('[data-testid=\"spread-row\"]'); const cells=r?r.querySelectorAll('.page-cell'):[]; const pages=[...cells].map(c=>Number(c.dataset.page)); return pages.join(','); })()")
[ "$(j "$SR2" "")" = "1,2" ] && ok "A4 spread (2,3) pairs by book order [1,2]" || bad "A4 spread pairing ($SR2)"
# navigating to the RIGHT page keeps the same spread visible
ev "window.__pdfedit.store.setCurrentPage(2)" >/dev/null
sleep 0.8
SR3=$(ev "(() => { const cells=document.querySelectorAll('[data-testid=\"spread-row\"] .page-cell'); return [...cells].map(c=>Number(c.dataset.page)).join(','); })()")
[ "$(j "$SR3" "")" = "1,2" ] && ok "A5 right-page selection keeps its spread (1,2)" || bad "A5 spread sticky ($SR3)"
# spread-nav arrows appear for the non-current page
NAV=$(ev "(() => document.querySelectorAll('[data-testid=\"spread-row\"] .spread-nav').length)()")
[ "$(j "$NAV" "")" = "1" ] && ok "A6 one spread-nav arrow for the non-current page" || bad "A6 spread-nav count ($NAV)"
# Fit width fits the SPREAD (both pages + gutter): (1140 - 48 - 16) / (595*2)
ev "document.querySelector('.status-bar button[aria-label=\"Fit width\"]').click()" >/dev/null
sleep 0.3
FIT2=$(ev "(() => window.__pdfedit.store.getSnapshot().zoom)()")
FIT2V=$(j "$FIT2" "")
python3 -c "import sys; v=float('$FIT2V'); exp=(1140-48-16)/(595*2); sys.exit(0 if abs(v-exp)<0.01 else 1)" \
  && ok "A7 fit width fits the spread (zoom $FIT2V = (1140-64)/1190)" || bad "A7 spread fit zoom $FIT2V"
# persistence: twoPage survives a reload through the session store
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
sleep 2.5
A8=$(ev "(() => window.__pdfedit.store.getSnapshot().twoPage === true && window.__pdfedit.store.getSnapshot().docLoaded === true)()")
[ "$(j "$A8" "")" = "True" ] && ok "A8 twoPage survives reload (session restore)" || bad "A8 persistence"
# twoPage is still ON after the restore — the next click turns it OFF again
ev "document.querySelector('[data-testid=\"toggle-two-page\"]').click()" >/dev/null
sleep 0.4
OFF=$(ev "(() => !document.querySelector('[data-testid=\"spread-row\"]'))()")
[ "$(j "$OFF" "")" = "True" ] && ok "A9 toggling off returns the single canvas" || bad "A9 toggle-off failed"

# ---- B: two-page continuous (two-column rows) ----
ev "window.__pdfedit.store.setViewMode('continuous')" >/dev/null
ev "document.querySelector('[data-testid=\"toggle-two-page\"]').click()" >/dev/null
sleep 1.0
ROWS=$(ev "(() => { const rows=[...document.querySelectorAll('.viewport-scroll-area .page-row')]; return rows.length; })()")
[ "$(j "$ROWS" "")" = "4" ] && ok "B1 6 pages -> 4 spread rows (cover + 2 pairs + tail)" || bad "B1 row count ($ROWS)"
FIRSTROW=$(ev "(() => { const row=document.querySelector('.viewport-scroll-area .page-row'); return row.querySelectorAll('.page-cell').length; })()")
[ "$(j "$FIRSTROW" "")" = "1" ] && ok "B2 first row = cover alone" || bad "B2 first row ($FIRSTROW)"
CELLS=$(ev "(() => document.querySelectorAll('.viewport-scroll-area .page-cell').length)()")
[ "$(j "$CELLS" "")" = "6" ] && ok "B3 all 6 pages render in cells" || bad "B3 cell count ($CELLS)"
ev "document.querySelector('[data-testid=\"toggle-two-page\"]').click()" >/dev/null
ev "window.__pdfedit.store.setViewMode('single')" >/dev/null
sleep 0.4

# ---- C: reflow reading view ----
RF=$(ev "(() => !!document.querySelector('[data-testid=\"toggle-reflow\"]'))()")
[ "$(j "$RF" "")" = "True" ] && ok "C1 Reflow button in View tab" || bad "C1 reflow button missing"
ev "window.__pdfedit.store.setCurrentPage(0)" >/dev/null
ev "document.querySelector('[data-testid=\"toggle-reflow\"]').click()" >/dev/null
sleep 0.4
OPENR=$(ev "(() => window.__pdfedit.store.getSnapshot().reflowOpen)()")
[ "$(j "$OPENR" "")" = "True" ] && ok "C2 reflowOpen flips the store flag" || bad "C2 reflow flag not set"
$AB wait --fn "!!document.querySelector('.reflow-column p')" >/dev/null
MARKERS=$(ev "(() => document.querySelectorAll('.reflow-page-marker').length)()")
[ "$(j "$MARKERS" "")" = "6" ] && ok "C3 all 6 pages streamed into the column" || bad "C3 markers ($MARKERS)"
COLTXT=$(ev "(() => document.querySelector('.reflow-column').textContent)()")
COLTXTV=$(j "$COLTXT" "")
python3 -c "import sys; t='''$COLTXTV'''; sys.exit(0 if ('page 1 of 6' in t and 'Reflow paragraph' in t and 'page 6' in t) else 1)" \
  && ok "C4 column carries page-1 text + fixture paragraphs (through page 6)" || bad "C4 column text missing"
DONE=$(ev "(() => document.querySelectorAll('.reflow-progress').length)()")
[ "$(j "$DONE" "")" = "0" ] && ok "C5 extraction finished (no progress line)" || bad "C5 still extracting"
# font size controls
ev "document.querySelector('[data-testid=\"reflow-font-up\"]').click()" >/dev/null
sleep 0.2
SZ=$(ev "(() => window.__pdfedit.store.getSnapshot().reflowFontSize)()")
[ "$(j "$SZ" "")" = "19" ] && ok "C6 A+ raises font size (19)" || bad "C6 font size ($SZ)"
ev "document.querySelector('[data-testid=\"reflow-font-down\"]').click()" >/dev/null
# width control
ev "(() => { const b=[...document.querySelectorAll('[data-testid=\"reflow-width\"] button')].find(x=>x.textContent==='Wide'); b.click(); })()" >/dev/null
sleep 0.2
W=$(ev "(() => window.__pdfedit.store.getSnapshot().reflowColumnWidth)()")
[ "$(j "$W" "")" = "2" ] && ok "C7 width preset switches to Wide" || bad "C7 width ($W)"
# page marker syncs the editor page
ev "document.querySelector('[data-testid=\"reflow-marker-4\"]').click()" >/dev/null
sleep 0.3
PG4=$(ev "(() => window.__pdfedit.store.getSnapshot().currentPageIndex)()")
[ "$(j "$PG4" "")" = "3" ] && ok "C8 page marker 4 syncs editor page (idx 3)" || bad "C8 marker sync ($PG4)"
# closing returns the canvases
ev "document.querySelector('[data-testid=\"reflow-close\"]').click()" >/dev/null
sleep 0.4
CLOSED=$(ev "(() => !document.querySelector('.reflow-view') && !!document.querySelector('.page-wrap'))()")
[ "$(j "$CLOSED" "")" = "True" ] && ok "C9 close returns the page canvas" || bad "C9 close failed"

# ---- D: EPUB reader — open, spine, TOC, sanitizer ----
ev "(async () => {
  const res = await fetch('/qa-book.epub');
  const file = new File([await res.arrayBuffer()], 'qa-book.epub', { type: 'application/epub+zip' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
sleep 1.2
ISREADER=$(ev "(() => !!document.querySelector('[data-testid=\"epub-reader\"]'))()")
[ "$(j "$ISREADER" "")" = "True" ] && ok "D1 EPUB open replaces the editor with the reader" || bad "D1 reader not shown"
CH=$(ev "(() => window.__pdfedit.store.getSnapshot().epubDoc.chapters.length)()")
[ "$(j "$CH" "")" = "4" ] && ok "D2 spine parsed — 4 chapters" || bad "D2 chapters ($CH)"
TITLE=$(ev "(() => window.__pdfedit.store.getSnapshot().epubDoc.title)()")
TITLEV=$(j "$TITLE" "")
python3 -c "import sys; sys.exit(0 if 'Task 93' in '''$TITLEV''' else 1)" \
  && ok "D3 OPF metadata title parsed ($TITLEV)" || bad "D3 title ($TITLEV)"
POS=$(ev "(() => { const el=document.querySelector('[data-testid=\"epub-position\"]'); return el?el.textContent:''; })()")
POSV=$(j "$POS" "")
python3 -c "import sys; sys.exit(0 if 'Chapter 1 of 4' in '''$POSV''' else 1)" \
  && ok "D4 position readout Chapter 1 of 4" || bad "D4 position ($POSV)"
H1=$(ev "(() => { const h=document.querySelector('.epub-article h3, .epub-article h1'); return h?h.textContent:''; })()")
H1V=$(j "$H1" "")
python3 -c "import sys; sys.exit(0 if 'Chapter One' in '''$H1V''' else 1)" \
  && ok "D5 chapter body rendered with heading" || bad "D5 heading ($H1V)"
# sanitizer: script dropped, onclick dropped, book CSS ignored — one boolean
XSS=$(ev "(() => (typeof window.__epubXssFired === 'undefined') && (typeof window.__epubAttrXssFired === 'undefined') && (document.querySelectorAll('.epub-article style, .epub-article script').length === 0) && (getComputedStyle(document.querySelector('.epub-article')).fontSize !== '99px'))()")
[ "$(j "$XSS" "")" = "True" ] && ok "D6 sanitizer dropped script + inline handler + book CSS" || bad "D6 sanitizer ($XSS)"
# images resolved to blob: URLs (CSP img-src blob: allowed)
IMG=$(ev "(() => { const i=document.querySelector('.epub-article img'); return i && i.src.startsWith('blob:') && i.naturalWidth === 20; })()")
[ "$(j "$IMG" "")" = "True" ] && ok "D7 embedded image resolved to a blob: URL" || bad "D7 image blob"
# internal spine link carries data-epub-goto; external keeps https + rel
LNK=$(ev "(() => { const a=document.querySelector('.epub-article a[data-epub-goto]'); const b=[...document.querySelectorAll('.epub-article a[target=\"_blank\"]')].some(x=>x.rel.includes('noopener')); return !!a && a.getAttribute('data-epub-goto')==='1' && b; })()")
[ "$(j "$LNK" "")" = "True" ] && ok "D8 internal link -> goto=1, external link safe" || bad "D8 links"
# TOC drawer: opens, 4 entries, chapter jump works
ev "document.querySelector('[data-testid=\"epub-toc\"]').click()" >/dev/null
sleep 0.3
TOC=$(ev "(() => { const d=document.querySelector('.epub-toc-drawer.open'); return d?d.querySelectorAll('.epub-toc-item').length:0; })()")
[ "$(j "$TOC" "")" = "4" ] && ok "D9 TOC lists 4 entries" || bad "D9 toc entries ($TOC)"
ev "(() => { const items=[...document.querySelectorAll('.epub-toc-item')]; items[3].click(); })()" >/dev/null
sleep 0.8
C4=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$C4" "")" = "3" ] && ok "D10 TOC entry jumps to chapter 4 (idx 3)" || bad "D10 toc jump ($C4)"
POS4=$(ev "(() => { const el=document.querySelector('[data-testid=\"epub-position\"]'); return el?el.textContent:''; })()")
POS4V=$(j "$POS4" "")
python3 -c "import sys; sys.exit(0 if 'Chapter 4 of 4' in '''$POS4V''' else 1)" \
  && ok "D11 footer says Chapter 4 of 4" || bad "D11 footer ($POS4V)"
# next-chapter arrow is honestly disabled on the last chapter
DIS=$(ev "(() => document.querySelector('[data-testid=\"epub-next-chapter\"]').disabled)()")
[ "$(j "$DIS" "")" = "True" ] && ok "D12 next-chapter disabled on last chapter" || bad "D12 disabled state"

# ---- E: keyboard + progress + editor round trip ----
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))" >/dev/null
sleep 0.4
C3=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$C3" "")" = "2" ] && ok "E1 ArrowLeft flips to chapter 3" || bad "E1 arrow nav ($C3)"
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))" >/dev/null
sleep 0.5
EXITED=$(ev "(() => !window.__pdfedit.store.getSnapshot().epubDoc && !document.querySelector('[data-testid=\"epub-reader\"]'))()")
[ "$(j "$EXITED" "")" = "True" ] && ok "E2 Escape exits the reader" || bad "E2 escape exit"
# reopen: reading position restored to chapter 3 (saved on unmount flush)
ev "(async () => {
  const res = await fetch('/qa-book.epub');
  const file = new File([await res.arrayBuffer()], 'qa-book.epub', { type: 'application/epub+zip' });
  await window.__pdfedit.store.openFile(file);
  return 'reopened';
})()" >/dev/null
sleep 1.0
RST=$(ev "(() => window.__pdfedit.store.getSnapshot().epubChapter)()")
[ "$(j "$RST" "")" = "2" ] && ok "E3 reading position restored (chapter 3)" || bad "E3 restore ($RST)"
# PDF dropped while reading returns to the editor (openBytes resets the book)
ev "(async () => {
  const res = await fetch('/qa-reading.pdf');
  const file = new File([await res.arrayBuffer()], 'qa-reading.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'pdf';
})()" >/dev/null
sleep 1.2
PDFBACK=$(ev "(() => !window.__pdfedit.store.getSnapshot().epubDoc && !!document.querySelector('.page-wrap'))()")
[ "$(j "$PDFBACK" "")" = "True" ] && ok "E4 opening a PDF closes the reader (editor back)" || bad "E4 pdf swap"
ERRS=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$ERRS" = "0" ] && ok "E5 zero page errors across the whole pass" || bad "E5 page errors present"

rm -rf "$OUT"
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || { echo "E2E: FAILURES"; exit 1; }
