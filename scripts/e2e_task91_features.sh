#!/bin/bash
# Task 91 E2E — feature batch (v3.26.0): Sign-Here overlay, bookmarks editor,
# Clean Scan, Verify DSC panel, formats wiring.
#   O  unsigned /FT /Sig field renders a Sign-Here target; click opens the DSC
#      modal with that field pre-selected (verified after identity load)
#   B  bookmarks drawer: hydrate → add ×2 → indent → move → export carries
#      the /Outlines tree
#   S  Clean Scan: deskew finds the tilt, progress + result, Apply reloads
#   V  Verify DSC panel: signed fixture → Integrity Verified + RSA verified
#   F  Formats modal lists XLSX/PPTX as Full; Export toolbar Convert has both
set -u
AB="agent-browser --session task91"
HOST="http://localhost:3000"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
if isinstance(d, bool): print('true' if d else 'false')
elif isinstance(d, (dict, list)): print(json.dumps(d))
else: print(d)
" "$1"; }
ev() { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open $HOST/help >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null
ev "(async () => {
  ['keyval-store','pdfedito'].forEach(n => { try { indexedDB.deleteDatabase(n); } catch(e) {} });
  localStorage.clear();
  localStorage.setItem('pdfedit.scanNotice.dismissed', '1');
  return 'clean';
})()" >/dev/null
sleep 1
$AB open $HOST/ >/dev/null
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
  $AB wait --fn "window.__pdfedit?.store?.getSnapshot()?.docLoaded === true" --timeout 30000 >/dev/null
  sleep 1
  P=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
  [ "$P" = "$2" ] && echo "open_pdf: $P pages" || echo "open_pdf: UNEXPECTED pages=$P (want $2)"
}

load_identity() {
  ev "(async () => {
    const buf = await fetch('/qa-dsc-identity.p12').then(r => r.arrayBuffer());
    const file = new File([buf], 'qa-dsc-identity.p12', { type: 'application/x-pkcs12' });
    const input = document.querySelector('input[accept=\".p12,.pfx,application/x-pkcs12\"]');
    const dt = new DataTransfer(); dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'picked';
  })()" >/dev/null
  sleep 0.5
  $AB fill "#dsc-password" "secret123" >/dev/null 2>&1
  ev "(() => { const b = Array.from(document.querySelectorAll('.modal-card .btn')).find(x => x.textContent.includes('Load certificate')); b?.click(); return b ? 'loading' : 'no-btn'; })()" >/dev/null
  $AB wait --fn "!!document.querySelector('.dsc-identity')" --timeout 20000 >/dev/null 2>&1
  evj "!!document.querySelector('.dsc-identity')"
}

echo "== O: Sign-Here overlay → DSC preselect =="
open_pdf '/qa-dsc-form.pdf' 2
sleep 1  # sig fields hydrate off the open path
SIGCOUNT=$(evj "window.__pdfedit.store.getSnapshot().sigFields.length")
[ "$SIGCOUNT" = "1" ] && ok "O1 sigFields hydrated (1)" || bad "O1 sigFields=$SIGCOUNT"
ev "window.__pdfedit.store.setCurrentPage(1)" >/dev/null
sleep 1
BOX=$(evj "!!document.querySelector('[data-testid=\"sig-target\"]')")
[ "$BOX" = "true" ] && ok "O2 Sign-Here target rendered on page 2" || bad "O2 box=$BOX"
LABEL=$(evj "document.querySelector('[data-testid=\"sig-target\"] .sig-target-label')?.textContent || ''")
[ "$LABEL" = "Sign Here" ] && ok "O3 label reads Sign Here" || bad "O3 label='$LABEL'"
ev "document.querySelector('[data-testid=\"sig-target\"]').click()" >/dev/null
sleep 1
MODAL=$(evj "window.__pdfedit.store.getSnapshot().modal")
[ "$MODAL" = "dsc" ] && ok "O4 click opens DSC modal" || bad "O4 modal=$MODAL"
LOADED=$(load_identity)
[ "$LOADED" = "true" ] && ok "O5 identity loaded in the same modal" || bad "O5 identity=$LOADED"
MODE=$(evj "document.querySelector('#dsc-mode')?.value || ''")
[ "$MODE" = "field" ] && ok "O6 placement preselected to field" || bad "O6 mode=$MODE"
SEL=$(evj "window.__pdfedit.store.getSnapshot().sigFields[0].refNum")
CHOSEN=$(evj "document.querySelector('#dsc-field')?.value || ''")
[ "$CHOSEN" = "$SEL" ] && ok "O7 field refNum preselected ($SEL)" || bad "O7 chosen=$CHOSEN want=$SEL"
TARGET_CLEARED=$(evj "window.__pdfedit.store.getSnapshot().sigFieldTarget === null")
[ "$TARGET_CLEARED" = "true" ] && ok "O8 sigFieldTarget consumed" || bad "O8 target still set"
ev "(() => { const b = Array.from(document.querySelectorAll('.modal-foot .btn')).find(x => x.textContent.trim()==='Cancel'); b?.click(); return 'x'; })()" >/dev/null
sleep 0.5

echo "== B: bookmarks drawer → outline in export =="
ev "window.__pdfedit.store.setCurrentPage(0)" >/dev/null
ev "document.querySelector('.bm-rail-btn').click()" >/dev/null
sleep 0.5
DRAWER=$(evj "!!document.querySelector('[data-testid=\"bookmarks-drawer\"]')")
[ "$DRAWER" = "true" ] && ok "B1 drawer opens from rail" || bad "B1 drawer=$DRAWER"
ev "document.querySelector('[data-testid=\"bm-add\"]').click()" >/dev/null
sleep 0.3
ev "document.querySelector('[data-testid=\"bm-add\"]').click()" >/dev/null
sleep 0.3
CNT=$(evj "document.querySelector('[data-testid=\"bm-count\"]')?.textContent || ''")
echo "$CNT" | grep -q "2 items" && ok "B2 two bookmarks added" || bad "B2 count='$CNT'"
IDS=$(evj "window.__pdfedit.store.getSnapshot().bookmarks.map(b => b.id).join(',')")
ID1="${IDS%%,*}"; ID2="${IDS##*,}"
ev "window.__pdfedit.store.indentBookmark('$ID2')" >/dev/null
LVL=$(evj "window.__pdfedit.store.getSnapshot().bookmarks[1].level")
[ "$LVL" = "1" ] && ok "B3 indent nests level 1" || bad "B3 level=$LVL"
EXP=$(evj "(async () => {
  const r = await window.__pdfedit.debugExportFull();
  // The save uses object streams (dict names compressed) — a raw string scan
  // can never see '/Outlines'. REAL round trip: reopen the exported bytes in
  // the editor and read the hydrated outline.
  const bin = atob(r.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], 'export-check.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  await new Promise((res) => setTimeout(res, 1500));
  const s = window.__pdfedit.store.getSnapshot();
  return { count: s.bookmarks.length, levels: s.bookmarks.map((b) => b.level).join(','), pages: s.bookmarks.map((b) => b.pageIndex).join(','), titles: s.bookmarks.map((b) => b.title).join('|') };
})()" 2>/dev/null)
echo "$EXP" | grep -q '"count": 2' && ok "B5 export → reopen hydrates 2 bookmarks" || bad "B5 export=$EXP"
echo "$EXP" | grep -q '"levels": "0,1"' && ok "B6 reopened levels 0,1 (tree shape survives save)" || bad "B6 export=$EXP"
echo "$EXP" | grep -q 'Page 1' && ok "B6b titles survive" || bad "B6b titles=$EXP"
echo "$EXP" | grep -q '"pages": "0,0"' && ok "B6c pages preserved" || bad "B6c pages=$EXP"
ev "window.__pdfedit.store.deleteBookmark(window.__pdfedit.store.getSnapshot().bookmarks[1].id)" >/dev/null
BM1=$(evj "window.__pdfedit.store.getSnapshot().bookmarks.length")
[ "$BM1" = "1" ] && ok "B7 delete works (reopened list)" || bad "B7 count=$BM1"
ev "window.__pdfedit.store.toggleBookmarksDrawer()" >/dev/null
sleep 0.5
ev "document.querySelector('[data-testid=\"bm-add\"]').click()" >/dev/null
sleep 0.3
IDS2=$(evj "window.__pdfedit.store.getSnapshot().bookmarks.map(b => b.id).join(',')")
IDB1="${IDS2%%,*}"; IDB2="${IDS2##*,}"
ev "window.__pdfedit.store.moveBookmark('$IDB2', -1)" >/dev/null
FIRST_IS=$(evj "window.__pdfedit.store.getSnapshot().bookmarks[0].id === '$IDB2'")
[ "$FIRST_IS" = "true" ] && ok "B8 move up swaps" || bad "B8 move failed"

echo "== S: Clean Scan (deskew ±12°) =="
open_pdf '/qa-skew.pdf' 2
ev "window.__pdfedit.store.setSection('protect')" >/dev/null
sleep 0.8
ev "(() => { const b = Array.from(document.querySelectorAll('.tool-btn')).find(x => x.textContent.includes('Clean scan')); b?.click(); return b ? 'opened' : 'no-btn'; })()" >/dev/null
sleep 1
MODAL2=$(evj "window.__pdfedit.store.getSnapshot().modal")
[ "$MODAL2" = "scanclean" ] && ok "S1 Clean scan modal opens" || bad "S1 modal=$MODAL2"
ev "(() => { const s = document.querySelector('[data-testid=\"scanclean-scope\"]'); s.value = 'current'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'x'; })()" >/dev/null
ev "(() => { document.querySelector('[data-testid=\"scanclean-run\"]').click(); return 'x'; })()" >/dev/null
$AB wait --fn "!!document.querySelector('[data-testid=\"scanclean-results\"]')" --timeout 90000 >/dev/null 2>&1
RES=$(evj "document.querySelector('[data-testid=\"scanclean-results\"]')?.textContent || ''")
echo "$RES" | grep -q "1 page cleaned at 200 DPI" && ok "S2 cleanup completes with result panel" || bad "S2 res='$RES'"
ANGLE=$(echo "$RES" | grep -oE "[+-][0-9]+(\.[0-9]+)?°" | head -1 | tr -d '+°')
WITHIN=$(python3 -c "print('yes' if abs(abs(float('${ANGLE:-99}')) - 6.0) <= 1.5 else 'no')" 2>/dev/null)
[ "$WITHIN" = "yes" ] && ok "S3 deskew finds ≈6° tilt (correction ${ANGLE}°)" || bad "S3 angle=${ANGLE}°"
DLG=$(evj "!(document.querySelector('[data-testid=\"scanclean-download\"]')?.disabled)")
[ "$DLG" = "true" ] && ok "S4 download enabled" || bad "S4 download disabled"
ev "(() => { document.querySelector('[data-testid=\"scanclean-apply\"]').click(); return 'x'; })()" >/dev/null
$AB wait --fn "window.__pdfedit?.store?.getSnapshot()?.docLoaded === true && !!window.__pdfedit?.store?.getSnapshot()?.pdfDoc" --timeout 30000 >/dev/null
sleep 2
NAME=$(evj "window.__pdfedit.store.getSnapshot().fileName")
echo "$NAME" | grep -q "cleaned" && ok "S5 apply reloads as $NAME" || bad "S5 name=$NAME"
NP=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
[ "$NP" = "2" ] && ok "S6 page count preserved" || bad "S6 pages=$NP"
# S7 — round-trip: the applied page is straight now, a second deskew finds ~0°
ev "(() => { const b = Array.from(document.querySelectorAll('.tool-btn')).find(x => x.textContent.includes('Clean scan')); b?.click(); return 'x'; })()" >/dev/null
sleep 1
ev "(() => { const s = document.querySelector('[data-testid=\"scanclean-scope\"]'); s.value = 'current'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'x'; })()" >/dev/null
ev "(() => { document.querySelector('[data-testid=\"scanclean-run\"]').click(); return 'x'; })()" >/dev/null
$AB wait --fn "!!document.querySelector('[data-testid=\"scanclean-results\"]')" --timeout 90000 >/dev/null 2>&1
RES2=$(evj "document.querySelector('[data-testid=\"scanclean-results\"]')?.textContent || ''")
echo "$RES2" | grep -q "no tilt detected" && ok "S7 second pass: page already straight (no tilt detected)" || bad "S7 res2='$RES2'"
ev "(() => { const b = Array.from(document.querySelectorAll('.modal-foot .btn')).find(x => x.textContent.trim()==='Cancel'); b?.click(); return 'x'; })()" >/dev/null

echo "== V: Verify DSC panel =="
open_pdf '/qa-signed.pdf' 2
ev "window.__pdfedit.store.setSection('protect')" >/dev/null
sleep 0.8
ev "(() => { const b = Array.from(document.querySelectorAll('.tool-btn')).find(x => x.textContent.includes('Verify DSC')); b?.click(); return b ? 'opened' : 'no-btn'; })()" >/dev/null
$AB wait --fn "!!document.querySelector('[data-testid=\"vsig-card\"]')" --timeout 30000 >/dev/null 2>&1
VERDICT=$(evj "document.querySelector('[data-testid=\"vsig-verdict-0\"]')?.textContent || ''")
[ "$VERDICT" = "Integrity Verified" ] && ok "V1 verdict: Integrity Verified" || bad "V1 verdict='$VERDICT'"
SIGROW=$(evj "document.querySelector('[data-testid=\"vsig-card\"] table')?.textContent || ''")
echo "$SIGROW" | grep -q "Test Director" && ok "V2 signer CN shown" || bad "V2 no CN"
echo "$SIGROW" | grep -q "SHA-256" && ok "V3 digest algorithm shown" || bad "V3 no digest"
echo "$SIGROW" | grep -q "covers the whole document" && ok "V4 ByteRange coverage shown" || bad "V4 no coverage"
echo "$SIGROW" | grep -q "valid at signing time" && ok "V5 certificate validity shown" || bad "V5 no validity"

echo "== F: formats + convert wiring =="
ev "window.__pdfedit.store.setSection('export')" >/dev/null
sleep 0.8
ev "(() => { const b = Array.from(document.querySelectorAll('.tool-btn')).find(x => x.textContent.includes('Formats')); b?.click(); return 'x'; })()" >/dev/null
sleep 1
FMT=$(evj "document.querySelector('.modal-card')?.textContent || ''")
echo "$FMT" | grep -q "Excel export" && echo "$FMT" | grep -q "PowerPoint export" && ok "F1 formats lists XLSX+PPTX" || bad "F1 formats missing entries"
ev "(() => { const b = Array.from(document.querySelectorAll('.modal-foot .btn')).find(x => x.textContent.includes('Got it')); b?.click(); return 'x'; })()" >/dev/null
sleep 0.5
ev "(() => { const b = Array.from(document.querySelectorAll('.tool-btn')).find(x => x.textContent.includes('Convert')); b?.click(); return 'x'; })()" >/dev/null
sleep 0.6
CONV=$(evj "document.querySelector('.tool-dropdown.portalized')?.textContent || ''")
echo "$CONV" | grep -q "Excel workbook (.xlsx)" && echo "$CONV" | grep -q "PowerPoint slides (.pptx)" && ok "F2 Convert carries xlsx+pptx" || bad "F2 convert missing entries"
ev "(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'x'; })()" >/dev/null

echo
echo "== Task 91 E2E: $PASS passed, $FAIL failed =="
[ "$FAIL" = "0" ]
