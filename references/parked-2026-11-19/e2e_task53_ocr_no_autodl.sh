#!/bin/bash
# Task 53 E2E — OCR results never auto-download; download is an explicit click.
# Bug report: "when user selects OCR for editing, a copy of the searchable PDF
# is auto-downloaded." Both OCR surfaces are locked here with an
# HTMLAnchorElement.click spy (triggerAutoDownload is the only download path):
#   A) AdvancedOcrModal (also reached from editing intent: scan notice →
#      "Run Advanced OCR now", consent bridge → "Full Advanced OCR…") must
#      produce NO download on run; only the new "Download searchable PDF"
#      button may download, exactly once, the -searchable.pdf file.
#   B) ScannedOcrModal ("OCR page N & edit") must produce NO download at all —
#      the searchable copy opens in the editor (regression-lock for the
#      editing-intent path the bug was reported on).
set -u
AB="agent-browser --session ocrnodl"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
if isinstance(d, bool): print('true' if d else 'false')
else: print(d$2)
" "$1"; }
ev() { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }

cd /home/z/my-project
cp upload/1.pdf public/1.pdf
trap 'rm -f public/1.pdf' EXIT

$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 3
$AB reload >/dev/null   # HMR settle
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

modal_state() {
  ev "(() => { const s = window.__pdfedit.store.getSnapshot();
    return JSON.stringify({ modal: s.modal, fileName: s.fileName }); })()"
}
click_testid() { # DOM-level click — survives the find-text/HMR disconnect class
  evj "(() => { const b = document.querySelector('[data-testid=\"$1\"]'); if (!b) return 'missing'; b.click(); return 'clicked'; })()"
}
# Install the download spy: every anchor click carrying a `download` attribute
# (the exact mechanism of triggerAutoDownload, src/engine/storage.ts) is logged.
install_spy() {
  ev "(() => {
    if (!window.__dlSpyInstalled) {
      window.__dlLog = [];
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        const a = this;
        if (a && a.download) window.__dlLog.push(String(a.download));
        return orig.call(this);
      };
      window.__dlSpyInstalled = true;
    }
    window.__dlLog.length = 0;
    return 'spy-ready';
  })()"
}
open_pdf() {
  ev "(async () => {
    const res = await fetch('$1');
    const file = new File([await res.arrayBuffer()], '$1'.split('/').pop(), { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    return 'opened';
  })()" >/dev/null
  $AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
  sleep 1.2
}
wait_for() { # wait_for <js-condition> <timeout-seconds>
  local N=0
  while [ "$N" -lt "$2" ]; do
    [ "$(evj "$1")" = "true" ] && return 0
    sleep 1; N=$((N+1))
  done
  return 1
}

# ==================== A) AdvancedOcrModal: no auto-download ====================
open_pdf '/1.pdf'
$AB find text "Got it" click >/dev/null 2>&1; sleep 0.4
install_spy >/dev/null

ev "window.__pdfedit.store.openModal('advancedocr')" >/dev/null; sleep 0.6
[ "$(j "$(modal_state)" ".get('modal')")" = "advancedocr" ] && ok "A1 Advanced OCR modal opens" || bad "A1: $(modal_state)"

R=$(click_testid "advocr-run")
[ "$R" = "clicked" ] && ok "A2 Run Advanced OCR clicked" || bad "A2 run button $R"

if wait_for "document.body.textContent.includes('Searchable PDF ready')" 150; then
  ok "A3 OCR completed — result panel shown"
else
  bad "A3 result panel never appeared"
fi
sleep 1.5   # let any stray anchor click land
DL=$(evj "(window.__dlLog || []).join('|')")
[ -z "$DL" ] && ok "A4 NO auto-download on run (spy empty after completion)" || bad "A4 auto-download fired: $DL"
BOD=$(evj "document.querySelector('.modal-card')?.textContent?.includes('Download searchable PDF')?.toString() || 'false'")
[ "$BOD" = "true" ] && ok "A5 explicit Download searchable PDF button present" || bad "A5 download button missing"
EDB=$(evj "document.querySelector('.modal-card')?.textContent?.includes('Open in editor')?.toString() || 'false'")
[ "$EDB" = "true" ] && ok "A6 Open-in-editor choice present" || bad "A6 editor button missing"

R=$(click_testid "advocr-download")
[ "$R" = "clicked" ] || bad "A7 download button $R"
sleep 1.0
DL=$(evj "(window.__dlLog || []).join('|')")
[ "$DL" = "1-searchable.pdf" ] && ok "A7 explicit click downloads exactly the searchable copy ($DL)" || bad "A7 spy=$DL"
DL2=$(evj "(window.__dlLog || []).length")
[ "$DL2" = "1" ] && ok "A7b exactly ONE download event in total (no stray auto-download)" || bad "A7b spy count=$DL2"

ev "window.__pdfedit.store.closeModal()" >/dev/null; sleep 0.3

# ============ B) ScannedOcrModal ('OCR page & edit'): never downloads =========
$AB reload >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 2
install_spy >/dev/null
open_pdf '/1.pdf'
$AB find text "Got it" click >/dev/null 2>&1; sleep 0.4
ev "window.__pdfedit.store.setTool('edittext')" >/dev/null; sleep 1.2
C=$(ev "(() => { const p = document.querySelector('.page-wrap[data-page=\"0\"]')?.getBoundingClientRect(); return p ? JSON.stringify({ x: Math.round(p.x + p.width/2), y: Math.round(p.y + p.height/2) }) : null; })()")
CX=$(j "$C" ".get('x')"); CY=$(j "$C" ".get('y')")
$AB mouse move "$CX" "$CY" >/dev/null; sleep 0.3
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null
sleep 1.2
M=$(j "$(modal_state)" ".get('modal')")
[ "$M" = "scannedocr" ] && ok "B1 Edit Text on scan opens consent modal" || bad "B1 modal=$M"

R=$(click_testid "scanocr-run")
[ "$R" = "clicked" ] && ok "B2 'OCR page 1 & edit' clicked" || bad "B2 run $R"

if wait_for "window.__pdfedit.store.getSnapshot().fileName.endsWith('-searchable.pdf')" 150; then
  ok "B3 searchable copy reopened in the editor (fileName=$(j "$(modal_state)" ".get('fileName')"))"
else
  bad "B3 reopen never happened (fileName=$(j "$(modal_state)" ".get('fileName')"))"
fi
sleep 1.5
DL=$(evj "(window.__dlLog || []).join('|')")
[ -z "$DL" ] && ok "B4 NO download on the OCR-for-editing path (spy empty)" || bad "B4 auto-download fired: $DL"
PAGES=$(evj "document.querySelectorAll('.page-wrap').length")
[ "$PAGES" -gt 0 ] && ok "B5 editor still shows the document ($PAGES page-wrap)" || bad "B5 no pages rendered"

# ---------- H1: zero page errors ---------------------------------------------
ERRS=$($AB errors 2>/dev/null | grep -c -i "error" || true)
[ "$ERRS" = "0" ] && ok "H1 zero page errors" || bad "H1 $ERRS error lines"

$AB close >/dev/null 2>&1
echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" = "0" ]
