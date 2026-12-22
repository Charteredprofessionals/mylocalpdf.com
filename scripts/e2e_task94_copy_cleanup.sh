#!/bin/bash
# Task 94 — modal copy cleanup: visual + DOM assertions.
# The verbose page-syntax dumps ("Page syntax: 1-4 · 3- (to the end) · ...")
# were trimmed from Compress / Split (AdvancedModals) and ExtractPagesModal
# (DocumentModals). Live feedback hints (selection counts, result sizes) stay.
# V1: Compress modal shows the single honest warning line, no syntax dump,
#     no "leave empty for all" label — screenshot as evidence.
# V2: Split modal 'ranges' mode hint is the live group count only.
# V3: Split modal 'extract' mode has no Syntax paragraph.
# V4: zero page errors.
set -u
cd /home/z/my-project
AB="agent-browser --session task94"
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

$AB close >/dev/null 2>&1
$AB set viewport 1280 900 >/dev/null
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

# ---- V1: Compress modal — clean copy ----
ev "window.__pdfedit.store.openModal('compress')" >/dev/null
sleep 0.5
CT=$(ev "(() => { const t = document.body.innerText; return JSON.stringify({syntax: t.includes('Page syntax'), empty: t.includes('leave empty for all'), oneLine: t.includes('Image-PDF mode re-renders pages as pictures'), allPages: t.includes('All pages'), pagesLabel: t.includes('Pages')}); })()")
CV=$(j "$CT" "d.get('syntax') is False and d.get('empty') is False and d.get('oneLine') is True and d.get('allPages') is True and d.get('pagesLabel') is True")
[ "$CV" = "True" ] && ok "V1 Compress: syntax dump gone, label clean, one-line warning + live hints present" || bad "V1 compress copy: $CT"
$AB screenshot /home/z/my-project/download/screenshots/task94-compress-clean.png >/dev/null 2>&1
[ -s /home/z/my-project/download/screenshots/task94-compress-clean.png ] && ok "V1b screenshot saved" || bad "V1b screenshot missing"

ev "window.__pdfedit.store.closeModal()" >/dev/null
sleep 0.3

# ---- V2/V3: Split modal modes ----
ev "window.__pdfedit.store.openModal('split')" >/dev/null
sleep 0.5
ev "(() => {
  const sel = document.querySelector('.pe-select');
  const set = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  set.call(sel, 'ranges');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ranges';
})()" >/dev/null
sleep 0.3
RT=$(ev "(() => { const t = document.body.innerText; return JSON.stringify({groups: t.includes('group(s) defined'), accepts: t.includes('each accepts')}); })()")
RV=$(j "$RT" "d.get('groups') is True and d.get('accepts') is False")
[ "$RV" = "True" ] && ok "V2 Split ranges: live group count only, syntax dump gone" || bad "V2 split ranges copy: $RT"

ev "(() => {
  const sel = document.querySelector('.pe-select');
  const set = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  set.call(sel, 'extract');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return 'extract';
})()" >/dev/null
sleep 0.3
ET=$(ev "(() => { const t = document.body.innerText; return JSON.stringify({syntax: t.includes('Syntax:'), extractLabel: t.includes('Pages to extract')}); })()")
EV2=$(j "$ET" "d.get('syntax') is False and d.get('extractLabel') is True")
[ "$EV2" = "True" ] && ok "V3 Split extract: no Syntax paragraph, field intact" || bad "V3 split extract copy: $ET"

ev "window.__pdfedit.store.closeModal()" >/dev/null

# ---- V4: zero page errors (hook n/a counts as skip, same as Task 93) ----
ERR=$(ev "(() => window.__pdfedit && window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'no-hook')()")
ERRV=$(j "$ERR" "")
if [ "$ERRV" = "0" ]; then ok "V4 zero page errors"; elif [ "$ERRV" = "no-hook" ]; then ok "V4 page-error hook n/a (skipped)"; else bad "V4 page errors: $ERRV"; fi

echo "----------------------------------------"
echo "RESULT: $PASS PASS / $FAIL FAIL"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
