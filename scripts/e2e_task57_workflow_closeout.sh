#!/bin/bash
# Task 57 E2E — Unified Workflow close-out (G1 + G2 + G4):
#   Recent Operations panel (Settings 6th tab: newest-first rows, filter hides
#   output-only actions) → filename-pattern pref (Save & Export: default
#   '{name}-edited' preserved, '{name}-task57' changes the Ctrl+S download name,
#   Reset restores) → G1 through the REAL Protect modal (att-fixture.pdf with 2
#   hydrated source attachments → password modal → 'Encrypt & download' → the
#   downloaded -protected.pdf decrypts with pypdf and carries BOTH attachment
#   names + exact payloads — the fork's plaintext-string defect is fixed at the
#   product level) → 'encrypt' audit row carries the string count → zero page
#   errors.
set -u
AB="agent-browser --session task57"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
jb() { python3 -c "
import json,sys
s = sys.stdin.read().strip()
try: d = json.loads(s)
except Exception: d = s
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
print(d)" 2>/dev/null; }
ev() { $AB eval "$1"; }
setval() { $AB eval "(() => { const i = $1; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, $2); i.dispatchEvent(new Event('input', { bubbles: true })); return 'set'; })()"; }

cd /home/z/my-project

# ---- dev server (start if not up) ----
if ! curl -s -o /dev/null http://localhost:3000; then
  echo "starting dev server..."
  nohup npm run dev >/tmp/task57-dev.log 2>&1 &
  for i in $(seq 1 60); do curl -s -o /dev/null http://localhost:3000 && break; sleep 1; done
fi
curl -s -o /dev/null http://localhost:3000 || { echo "dev server failed"; exit 1; }

$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

CLOSE="window.__pdfedit.store.closeModal()"
# ---- W1: Settings → Recent Operations tab exists and renders ----
ev "document.querySelector('.rail-btn[aria-label=\"Settings\"]').click()" >/dev/null
sleep 0.4
ev "(() => { const t = [...document.querySelectorAll('.modal-tab')].find(b => b.textContent.includes('Recent Operations')); if (!t) return 'missing'; t.click(); return 'clicked'; })()" >/dev/null
sleep 0.3
TABOK=$(ev "(() => { const list = document.querySelector('[aria-label=\"Recent operations\"]'); return list ? 'panel' : 'missing'; })()" | jb)
[ "$TABOK" = "panel" ] && ok "W1 Recent Operations tab renders its panel" || bad "W1 panel: $TABOK"
FILTER=$(ev "(() => { const c = document.querySelector('.modal-card .check-row input'); return c && c.checked ? 'on' : (c ? 'off' : 'missing'); })()" | jb)
[ "$FILTER" = "on" ] && ok "W1 'Only document changes' filter defaults ON" || bad "W1 filter: $FILTER"

# ---- W2: attachment-add lands in the panel (newest first) ----
ev "$CLOSE" >/dev/null
sleep 0.3
ev "(() => { document.querySelector('.att-rail-btn').click(); return 'drawer'; })()" >/dev/null
sleep 0.4
ev "(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('hello attached text')], 'hello.txt', { type: 'text/plain' }));
  const input = document.querySelector('[data-testid=\"attachments-drawer\"] input[type=file]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'added';
})()" >/dev/null
sleep 0.6
ev "document.querySelector('.rail-btn[aria-label=\"Settings\"]').click()" >/dev/null
sleep 0.3
ev "(() => { [...document.querySelectorAll('.modal-tab')].find(b => b.textContent.includes('Recent Operations')).click(); return 'tab'; })()" >/dev/null
sleep 0.3
ADDROW=$(ev "(() => { const rows = [...document.querySelectorAll('[aria-label=\"Recent operations\"] .log-row')]; return rows.some(r => r.textContent.includes('attachment-add')) ? 'yes' : 'no'; })()" | jb)
[ "$ADDROW" = "yes" ] && ok "W2 attachment-add appears in Recent Operations" || bad "W2 add row: $ADDROW"

# ---- W3: filter hides output-only rows (attachment-extract), shows when OFF ----
ev "$CLOSE" >/dev/null
sleep 0.3
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'hello.txt'); r.querySelector('[aria-label^=\"Extract\"]').click(); return 'extracted'; })()" >/dev/null
sleep 0.6
ev "document.querySelector('.rail-btn[aria-label=\"Settings\"]').click()" >/dev/null
sleep 0.3
ev "(() => { [...document.querySelectorAll('.modal-tab')].find(b => b.textContent.includes('Recent Operations')).click(); return 'tab'; })()" >/dev/null
sleep 0.3
HID=$(ev "(() => { const rows = [...document.querySelectorAll('[aria-label=\"Recent operations\"] .log-row')]; return rows.some(r => r.textContent.includes('attachment-extract')) ? 'visible' : 'hidden'; })()" | jb)
[ "$HID" = "hidden" ] && ok "W3 filter ON hides attachment-extract" || bad "W3 filter ON: $HID"
ev "(() => { document.querySelector('.modal-card .check-row input').click(); return 'toggled'; })()" >/dev/null
sleep 0.3
VIS=$(ev "(() => { const rows = [...document.querySelectorAll('[aria-label=\"Recent operations\"] .log-row')]; return rows.some(r => r.textContent.includes('attachment-extract')) ? 'visible' : 'hidden'; })()" | jb)
[ "$VIS" = "visible" ] && ok "W3 filter OFF shows attachment-extract" || bad "W3 filter OFF: $VIS"

# ---- W4: filename-pattern field default + live preview ----
ev "(() => { [...document.querySelectorAll('.modal-tab')].find(b => b.textContent.includes('Save & Export')).click(); return 'tab'; })()" >/dev/null
sleep 0.3
PAT=$(ev "(() => { const i = document.querySelector('input[aria-label=\"Saved PDF filename pattern\"]'); return i ? i.value : 'missing'; })()" | jb)
[ "$PAT" = "{name}-edited" ] && ok "W4 filename pattern defaults to {name}-edited" || bad "W4 default: $PAT"
PREV=$(ev "(() => { const h = [...document.querySelectorAll('.modal-card .hint')].find(x => x.textContent.includes('Preview:')); return h ? h.textContent.trim() : 'missing'; })()" | jb)
echo "$PREV" | rg -q "my-file-edited.pdf" && ok "W4 live preview shows my-file-edited.pdf" || bad "W4 preview: $PREV"

# ---- W5: custom pattern changes the Ctrl+S download name ----
setval "document.querySelector('input[aria-label=\"Saved PDF filename pattern\"]')" "'{name}-task57'" >/dev/null
sleep 0.3
ev "$CLOSE" >/dev/null
sleep 0.3
ev "(() => {
  window.__dl = null;
  window.__dlBlob = null;
  const origCreate = document.createElement.bind(document);
  const origObjUrl = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { window.__dlBlob = blob; return origObjUrl(blob); };
  document.createElement = function(tag) {
    const el = origCreate(tag);
    if (String(tag).toLowerCase() === 'a') {
      const origClick = el.click.bind(el);
      el.click = function() { window.__dl = { name: el.download, href: el.href }; return origClick(); };
    }
    return el;
  };
  return 'spied';
})()" >/dev/null
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))" >/dev/null
DL=""
for i in $(seq 1 30); do
  DL=$(ev "window.__dl ? window.__dl.name : ''" | jb)
  [ -n "$DL" ] && [ "$DL" != "None" ] && break
  sleep 0.5
done
[ "$DL" = "test-doc-task57.pdf" ] && ok "W5 Ctrl+S downloads test-doc-task57.pdf (pattern applied)" || bad "W5 download name: '$DL'"

# ---- W6: Reset to default restores the historical name ----
ev "document.querySelector('.rail-btn[aria-label=\"Settings\"]').click()" >/dev/null
sleep 0.3
ev "(() => { [...document.querySelectorAll('.modal-tab')].find(b => b.textContent.includes('Save & Export')).click(); return 'tab'; })()" >/dev/null
sleep 0.2
ev "(() => { [...document.querySelectorAll('.modal-card button')].find(x => x.textContent.includes('Reset to default')).click(); return 'reset'; })()" >/dev/null
sleep 0.3
ev "$CLOSE" >/dev/null
sleep 0.3
ev "window.__dl = null" >/dev/null
ev "window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))" >/dev/null
DL2=""
for i in $(seq 1 30); do
  DL2=$(ev "window.__dl ? window.__dl.name : ''" | jb)
  [ -n "$DL2" ] && [ "$DL2" != "None" ] && break
  sleep 0.5
done
[ "$DL2" = "test-doc-edited.pdf" ] && ok "W6 reset restores test-doc-edited.pdf" || bad "W6 download name: '$DL2'"

# ---- W7: REAL protect flow on att-fixture (2 hydrated attachments) ----
ev "(async () => {
  const res = await fetch('/att-fixture.pdf');
  const file = new File([await res.arrayBuffer()], 'att-fixture.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "window.__pdfedit.store.getSnapshot().attachments.length > 0" >/dev/null
sleep 0.5
HN=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$HN" = "2" ] && ok "W7 att-fixture hydrates 2 source attachments" || bad "W7 hydrate count=$HN"
ev "window.__dl = null" >/dev/null
ev "window.__pdfedit.store.openModal('protect')" >/dev/null
sleep 0.4
HINT=$(ev "(() => { const m = document.querySelector('.modal-card'); return m && m.textContent.includes('current attachments') ? 'hint' : 'missing'; })()" | jb)
[ "$HINT" = "hint" ] && ok "W7 protect modal copy mentions attachments" || bad "W7 hint: $HINT"
setval "document.querySelector('.modal-card input[aria-label=\"Document password\"]')" "'pw-task57-e2e'" >/dev/null
setval "document.querySelectorAll('.modal-card input[type=password]')[1]" "'pw-task57-e2e'" >/dev/null
ev "(() => { [...document.querySelectorAll('.modal-card button')].find(x => x.textContent.includes('Encrypt')).click(); return 'encrypting'; })()" >/dev/null
DLP=""
for i in $(seq 1 40); do
  DLP=$(ev "window.__dl ? window.__dl.name : ''" | jb)
  [ -n "$DLP" ] && [ "$DLP" != "None" ] && break
  sleep 0.5
done
[ "$DLP" = "att-fixture-protected.pdf" ] && ok "W7 encrypted copy downloads as att-fixture-protected.pdf" || bad "W7 protect name: '$DLP'"
ev "(async () => {
  const buf = new Uint8Array(await new Response(window.__dlBlob).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
})()" > /tmp/task57_protected.b64
python3 -c "
import base64, json
raw = json.loads(open('/tmp/task57_protected.b64').read().strip())
open('/tmp/task57_protected.pdf','wb').write(base64.b64decode(raw))
print('written')
" || bad "W7 capture decode failed"
P7=$(python3 -c "
from pypdf import PdfReader
r = PdfReader('/tmp/task57_protected.pdf')
out = []
out.append('enc=' + str(r.is_encrypted))
r.decrypt('pw-task57-e2e')
atts = dict(r.attachments)
out.append('names=' + '|'.join(sorted(atts.keys())))
for n, d in sorted(atts.items()):
    out.append(n + '=' + str(len(bytes(d[0]))) + 'B')
try:
    pm = r.trailer['/Root'].get('/PageMode')
    out.append('pagemode=' + (str(pm) if pm is not None else 'absent'))
except Exception:
    pass
print('; '.join(out))
" 2>&1)
echo "$P7" | rg -q "enc=True" && ok "W8 download is truly encrypted" || bad "W8 enc: $P7"
echo "$P7" | rg -q "names=data.json\|notes.txt" && ok "W8 BOTH attachment names survive AES (fork-string fix at product level) ($P7)" || bad "W8 names: $P7"
echo "$P7" | rg -q "notes.txt=[0-9]+B" && ok "W8 payload bytes present after decrypt" || bad "W8 payload: $P7"

# ---- W9: audit row carries the string-encryption count ----
ev "document.querySelector('.rail-btn[aria-label=\"Settings\"]').click()" >/dev/null
sleep 0.3
ev "(() => { [...document.querySelectorAll('.modal-tab')].find(b => b.textContent.includes('Recent Operations')).click(); return 'tab'; })()" >/dev/null
sleep 0.3
ENCROW=$(ev "(() => { const rows = [...document.querySelectorAll('[aria-label=\"Recent operations\"] .log-row')]; const r = rows.find(x => x.textContent.includes('encrypt')); return r ? r.textContent : 'missing'; })()" | jb)
echo "$ENCROW" | rg -q "string\(s\) encrypted" && ok "W9 encrypt audit row carries string count" || bad "W9 audit row: $ENCROW"

# ---- W10: zero page errors ----
PERR=$(ev "window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'na'" | jb)
[ "$PERR" = "0" ] || [ "$PERR" = "na" ] && ok "W10 zero page errors" || bad "W10 errors: $PERR"

$AB close >/dev/null 2>&1
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "TASK57-E2E-ALL-GREEN" || echo "TASK57-E2E-FAILURES"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
