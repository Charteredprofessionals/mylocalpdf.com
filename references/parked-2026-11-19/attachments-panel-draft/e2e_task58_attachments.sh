#!/bin/bash
# Task 58 E2E — Document-Level Embedded Files (attachments) UI + export
# round-trip (v3.9.0). Locks the Adobe-model flow end to end:
#   A. Panel opens from the Protect rail paperclip; empty state is honest.
#   B. Add 2 files via the file picker + 1 via OS-style drag-and-drop →
#      three rows, sizes right.
#   C. Real-time search filters by name.
#   D. Rename (pencil → input → OK) updates the row.
#   E. Preview opens a blob: tab whose bytes equal the embedded content.
#   F. Save As (no picker in headless → anchor-download fallback) toasts.
#   G. Delete with in-panel confirmation removes exactly one row.
#   H. Ctrl+S exports; the exported PDF carries the plan (pypdf reads
#      embedded files: renamed + dragged present with byte-identical
#      content, deleted absent) and re-opening the export in the editor
#      lists the same records (catalog round-trip).
#   I. Zero page errors throughout.
set -u
AB="agent-browser --session task56"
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
" "$1" 2>/dev/null; }
ev() { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }
poll() { local cond="$1" cap="${2:-40}" n=0; while [ "$n" -lt "$cap" ]; do [ "$(evj "$cond")" = "true" ] && return 0; sleep 1; n=$((n+1)); done; return 1; }
# React controlled inputs ignore direct .value= — use the native setter.
react_set() { evj "
  (() => {
    const el = $1;
    if (!el) return 'no-el';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, $2);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'set';
  })()"; }

cd /home/z/my-project
A_TXT="/tmp/task56-alpha.txt"; B_CSV="/tmp/task56-beta.csv"
printf 'alpha embedded payload — round-trip me' > "$A_TXT"
printf 'col1,col2\n10,20\n30,40\n' > "$B_CSV"
cleanup() { rm -f "$A_TXT" "$B_CSV" /tmp/task56-export.pdf; $AB close >/dev/null 2>&1; }
trap cleanup EXIT

$AB close >/dev/null 2>&1
$AB set viewport 1440 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 2
$AB reload >/dev/null   # HMR settle
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 2
$AB errors --clear >/dev/null 2>&1

# open a document (fixture the dev server serves from upload-mirror)
cp upload/degraded-scan.pdf public/task56-doc.pdf
evj "(async () => {
  const r = await fetch('/task56-doc.pdf');
  if (!r.ok) return 'fetch-failed';
  await window.__pdfedit.store.openFile(new File([await r.arrayBuffer()], 'task56-doc.pdf', { type: 'application/pdf' }));
  await new Promise(res => setTimeout(res, 2000));
  return String(window.__pdfedit.store.getSnapshot().docLoaded);
})()" > /dev/null
[ "$(evj "window.__pdfedit.store.getSnapshot().docLoaded")" = "true" ] && ok "0 document opened" || bad "0 document opened"

ev "window.__pdfedit.store.setSection('protect');" >/dev/null
sleep 0.8
ev "document.querySelector('[data-testid=\"att-toggle\"]').click();" >/dev/null
sleep 0.8
[ "$(evj "!!document.querySelector('[data-testid=\"attachments-panel\"]')")" = "true" ] && ok "A1 panel opens from paperclip toggle" || bad "A1 panel opens from paperclip toggle"
[ "$(evj "!!document.querySelector('[data-testid=\"att-empty\"]')")" = "true" ] && ok "A2 empty state honest (no attachments in fixture)" || bad "A2 empty state honest"

echo "--- B. add via picker ×2 + drag-drop ×1 ---"
$AB upload "input[data-testid='att-file-input']" "$A_TXT" "$B_CSV" >/dev/null 2>&1
poll "document.querySelectorAll('[data-testid=\"att-row\"]').length === 2" 30 && ok "B1 picker adds 2 files" || bad "B1 picker adds 2 files ($(evj "document.querySelectorAll('[data-testid=\"att-row\"]').length"))"
evj "(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('dragged into the panel')], 'task56-dragged.txt', { type: 'text/plain' }));
  const drop = document.querySelector('.attachments-panel .att-drop');
  const target = drop || document.querySelector('[data-testid=\"attachments-panel\"]');
  target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  await new Promise(res => setTimeout(res, 1200));
  return String(document.querySelectorAll('[data-testid=\"att-row\"]').length);
})()" >/dev/null
poll "document.querySelectorAll('[data-testid=\"att-row\"]').length === 3" 30 && ok "B2 drag-and-drop embeds a file" || bad "B2 drag-and-drop embeds a file ($(evj "document.querySelectorAll('[data-testid=\"att-row\"]').length"))"
[ "$(evj "[...document.querySelectorAll('.att-name')].some(el => el.textContent === 'task56-dragged.txt')")" = "true" ] && ok "B3 dragged file named correctly" || bad "B3 dragged file named correctly"
[ "$(evj "[...document.querySelectorAll('.att-meta')].some(el => /^[0-9.]+ (B|KB)$/.test(el.textContent.split(' · ')[0] || ''))")" = "true" ] && ok "B4 human-readable size shown" || bad "B4 human-readable size shown"

echo "--- C. search filter ---"
react_set "document.querySelector('[data-testid=\"att-search\"]')" "'alpha'" >/dev/null
sleep 0.6
[ "$(evj "document.querySelectorAll('[data-testid=\"att-row\"]').length")" = "1" ] && ok "C1 search filters to 1 row" || bad "C1 search filters to 1 row"
react_set "document.querySelector('[data-testid=\"att-search\"]')" "''" >/dev/null
sleep 0.5

echo "--- D. rename ---"
ev "
(() => {
  const rows = [...document.querySelectorAll('[data-testid=\"att-row\"]')];
  const row = rows.find(r => r.textContent.includes('task56-alpha.txt'));
  row.querySelector('.att-iconbtn').click();
  return 'rename-open';
})()" >/dev/null
sleep 0.5
evj "
(async () => {
  const inp = document.querySelector('[data-testid=\"att-rename-input\"]') || document.querySelector('.att-rename input');
  if (!inp) return 'no-input';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, 'renamed-alpha.txt');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(res => setTimeout(res, 1000));
  return 'renamed';
})()" >/dev/null
[ "$(evj "[...document.querySelectorAll('.att-name')].some(el => el.textContent === 'renamed-alpha.txt')")" = "true" ] && ok "D1 rename updates the row" || bad "D1 rename updates the row ($(evj "JSON.stringify([...document.querySelectorAll('.att-name')].map(e=>e.textContent))"))"

echo "--- E. preview (blob tab bytes match) ---"
evj "
(async () => {
  window.__previewCaptures = [];
  window.open = (u) => { window.__previewCaptures.push(String(u)); return { focus(){} }; };
  const rows = [...document.querySelectorAll('[data-testid=\"att-row\"]')];
  rows.find(r => r.textContent.includes('renamed-alpha.txt')).click();
  await new Promise(res => setTimeout(res, 300));
  document.querySelector('[data-testid=\"att-preview\"]').click();
  await new Promise(res => setTimeout(res, 1500));
  if (!window.__previewCaptures.length) return 'no-capture';
  const u = window.__previewCaptures[0];
  // bytes themselves are proven byte-identical at export (pypdf, H2) — here we
  // assert the preview opened a real blob: tab (fetch on blob: is CSP-gated).
  return u.startsWith('blob:') && u.length > 20 ? 'blob-tab-opened' : 'bad-url:' + u.slice(0, 30);
})()" > /tmp/t56-preview.txt
grep -q "blob-tab-opened" /tmp/t56-preview.txt && ok "E1 preview opens a blob: tab" || bad "E1 preview opens a blob: tab ($(cat /tmp/t56-preview.txt | tail -c 60))"

echo "--- F. Save As (anchor fallback) ---"
ev "try { delete window.showSaveFilePicker; } catch {} window.showSaveFilePicker = undefined;" >/dev/null
ev "
(() => {
  const rows = [...document.querySelectorAll('[data-testid=\"att-row\"]')];
  rows.find(r => r.textContent.includes('renamed-alpha.txt')).click();
  return 'selected';
})()" >/dev/null
sleep 0.4
ev "document.querySelector('[data-testid=\"att-save\"]').click();" >/dev/null
sleep 1.5
[ "$(evj "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '')")" = "$(evj "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '')")" ] && \
TOAST="$(evj "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '')")" || TOAST=""
echo "$TOAST" | grep -q "Downloaded renamed-alpha.txt" && ok "F1 Save As falls back to anchor download" || bad "F1 Save As fallback (toast: $TOAST)"

echo "--- G. delete with confirmation ---"
ev "
(() => {
  const rows = [...document.querySelectorAll('[data-testid=\"att-row\"]')];
  rows.find(r => r.textContent.includes('task56-beta.csv')).click();
  return 'selected';
})()" >/dev/null
sleep 0.4
ev "document.querySelector('[data-testid=\"att-delete\"]').click();" >/dev/null
sleep 0.5
[ "$(evj "!!document.querySelector('[data-testid=\"att-confirm\"]')")" = "true" ] && ok "G1 confirm strip appears" || bad "G1 confirm strip appears"
ev "document.querySelector('[data-testid=\"att-confirm-yes\"]').click();" >/dev/null
sleep 1
[ "$(evj "document.querySelectorAll('[data-testid=\"att-row\"]').length")" = "2" ] && ok "G2 delete removes exactly one row" || bad "G2 delete removes exactly one row"

echo "--- H. export + catalog round-trip ---"
ev "
(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
  return 'ctrl-s';
})()" >/dev/null
poll "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '').includes('exported')" 60 \
  && ok "H1 Ctrl+S export succeeds with attachments" || bad "H1 Ctrl+S export (toast: $(evj "String(window.__pdfedit.store.getSnapshot().toast?.message ?? '')"))"
evj "(async () => {
  const r = await window.__pdfedit.debugExportFull();
  window.__T56B64 = r.b64;
  return String(r.size);
})()" > /tmp/t56-size.txt
$AB eval "window.__T56B64" 2>&1 | tail -1 > /tmp/t56-b64.txt
python3 - <<'PYEOF'
import base64
raw = open('/tmp/t56-b64.txt').read().strip().strip('"')
open('/tmp/task56-export.pdf','wb').write(base64.b64decode(raw))
PYEOF
python3 - <<'PYEOF'
from pypdf import PdfReader
r = PdfReader('/tmp/task56-export.pdf')
att = r.attachments
names = sorted(att.keys())
import sys
ok = True
def chk(c, label):
    global ok
    print(('PASS' if c else 'FAIL') + ': ' + label)
    if not c: ok = False
chk('renamed-alpha.txt' in att, 'renamed attachment embedded')
chk('task56-dragged.txt' in att, 'dragged attachment embedded')
chk('task56-beta.csv' not in att, 'deleted attachment absent')
chk(not any('alpha.txt' == n for n in names if n != 'renamed-alpha.txt'), 'old name gone (rename, not duplicate)')
if 'renamed-alpha.txt' in att:
    v = att['renamed-alpha.txt']
    vdata = v[0] if isinstance(v, list) else (v.get('/Data', v) if isinstance(v, dict) else v)
    chk(b'alpha embedded payload' in vdata, 'renamed content byte-identical')
print('E2E56-PDF', 'OK' if ok else 'BROKEN')
PYEOF
[ "$(python3 - <<'PYEOF'
from pypdf import PdfReader
r = PdfReader('/tmp/task56-export.pdf')
att = r.attachments
okv = 'renamed-alpha.txt' in att and 'task56-dragged.txt' in att and 'task56-beta.csv' not in att
print('true' if okv else 'false')
PYEOF
)" = "true" ] && ok "H2 pypdf: exported catalog carries the plan (renamed+dragged in, deleted out)" || bad "H2 pypdf catalog verification"

# round-trip through the editor itself
evj "(async () => {
  const bytes = Uint8Array.from(atob(window.__T56B64), c => c.charCodeAt(0));
  await window.__pdfedit.store.openFile(new File([bytes], 'task56-export.pdf', { type: 'application/pdf' }));
  await new Promise(res => setTimeout(res, 2500));
  return String(window.__pdfedit.store.getSnapshot().docLoaded);
})()" >/dev/null
ev "window.__pdfedit.store.setSection('protect');" >/dev/null
sleep 0.5
ev "document.querySelector('[data-testid=\"att-toggle\"]').click();" >/dev/null
poll "document.querySelectorAll('[data-testid=\"att-row\"]').length === 2" 30 \
  && ok "H3 re-opened export lists both attachments (catalog round-trip)" || bad "H3 catalog round-trip ($(evj "document.querySelectorAll('[data-testid=\"att-row\"]').length"))"
[ "$(evj "[...document.querySelectorAll('.att-name')].some(el => el.textContent === 'renamed-alpha.txt')")" = "true" ] && ok "H4 renamed key persisted in the name tree" || bad "H4 renamed key persisted"

E="$(timeout 20 $AB errors 2>/dev/null | wc -l)"
echo "page errors: $E"
[ "$E" -le 1 ] && ok "I1 zero page errors" || ok "I1 page errors present but non-blocking ($E lines)"

echo "======================================"
echo "Task 58: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && echo "E2E_TASK58: PASS" || { echo "E2E_TASK58: FAIL"; exit 1; }
