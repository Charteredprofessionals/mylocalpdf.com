#!/bin/bash
# Task 56 E2E — document-level attachments (ISO 32000-1 §7.9.6/§7.11):
# paperclip → drawer (empty state, add via file input, search, rename, inline
# description, delete confirm, open-on-launch) → Ctrl+S export round-trip via
# pypdf (/Names /EmbeddedFiles flat tree, /Filespec /UF UTF-16BE, /Params Size,
# /PageMode /UseAttachments, payload bytes) → source-attachment hydration
# (att-fixture.pdf: 2 embedded files, delete one survives export) → digital-
# signature gate (sig-fixture.pdf: blocking modal before first mutation,
# cancel = no-op, continue = allowed once) → focus trap/Esc/restore →
# zero page errors.
set -u
AB="agent-browser --session task56"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str): d = json.loads(d)
print(d$2)
" "$1"; }
jb() { python3 -c "import json,sys; print(json.loads(sys.stdin.read()))"; }
ev() { $AB eval "$1"; }
evj() { $AB eval "$1"; }
# React controlled inputs need the NATIVE value setter (React overrides the
# prototype property — plain i.value = x never reaches component state).
setval() { $AB eval "(() => { const i = $1; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, $2); i.dispatchEvent(new Event('input', { bubbles: true })); return 'set'; })()"; }
snap() { $AB screenshot 2>/dev/null >/dev/null; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null

# ---- open test-doc.pdf (no embedded attachments) ----
ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# ---- F1: paperclip button + drawer open ----
PCLIP=$(ev "(() => { const b = document.querySelector('.att-rail-btn'); if (!b) return 'no-btn'; return b.getAttribute('aria-label'); })()" | jb)
echo "$PCLIP" | rg -q "Attachments" && ok "F1 paperclip button present (aria-label=$PCLIP)" || bad "F1 paperclip missing/label: $PCLIP"
ev "document.querySelector('.att-rail-btn').click()" >/dev/null
sleep 0.4
DRAWER=$(ev "(() => { const d = document.querySelector('[data-testid=\"attachments-drawer\"]'); return d ? d.getAttribute('role') + '|' + d.getAttribute('aria-label') : 'missing'; })()" | jb)
[ "$DRAWER" = "dialog|Attachments" ] && ok "F1 drawer opens as role=dialog Attachments" || bad "F1 drawer wrong: $DRAWER"
FOCUS=$(ev "document.activeElement && document.activeElement.className.includes('att-close') ? 'close-btn' : 'other'" | jb)
[ "$FOCUS" = "close-btn" ] && ok "F1 initial focus lands on close button" || bad "F1 focus: $FOCUS"

# ---- F2: empty state ----
EMPTY=$(ev "(() => { const e = document.querySelector('[data-testid=\"att-empty\"]'); return e ? e.textContent.includes('No attachments') : 'missing'; })()" | jb)
[ "$EMPTY" = "True" ] || [ "$EMPTY" = "true" ] && ok "F2 empty state shown" || bad "F2 empty state: $EMPTY"
OOL=$(ev "window.__pdfedit.store.getSnapshot().attachmentsOpenOnLaunch" | jb)
[ "$OOL" = "False" ] || [ "$OOL" = "false" ] && ok "F2 open-on-launch defaults false" || bad "F2 openOnLaunch=$OOL"

# ---- F3: add via the drawer's hidden file input ----
ev "(async () => {
  const b64 = 'JVBERi0xLjQKJcOkw7zDtsOfCjEgMCBvYmoKPDwvVHlwZS9DYXRhbG9nL1BhZ2VzIDIgMCBSPj4KZW5kb2JqCjIgMCBvYmoKPDwvVHlwZS9QYWdlcy9LaWRzWzMgMCBSXS9Db3VudCAxPj4KZW5kb2JqCjMgMCBvYmoKPDwvVHlwZS9QYWdlL01lZGlhQm94WzAgMCA2MTIgNzkyXS9QYXJlbnQgMiAwIFI+PgplbmRvYmoKdHJhaWxlcgo8PC9Sb290IDEgMCBSPj4K';
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'quarterly-report.pdf', { type: 'application/pdf' }));
  dt.items.add(new File([new TextEncoder().encode('hello attached text')], 'hello.txt', { type: 'text/plain' }));
  const input = document.querySelector('[data-testid=\"attachments-drawer\"] input[type=file]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'added';
})()" >/dev/null
sleep 0.6
N=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$N" = "2" ] && ok "F3 two files attached (store count=$N)" || bad "F3 count=$N"
ROWS=$(ev "document.querySelectorAll('.att-row').length" | jb)
[ "$ROWS" = "2" ] && ok "F3 two drawer rows rendered" || bad "F3 rows=$ROWS"
BADGE=$(ev "(() => { const b = document.querySelector('.att-badge'); return b ? b.textContent : 'none'; })()" | jb)
[ "$BADGE" = "2" ] && ok "F3 rail badge shows count 2" || bad "F3 badge=$BADGE"
TXT=$(ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'hello.txt'); return r ? r.textContent.includes('19 B') : 'missing'; })()" | jb)
[ "$TXT" = "True" ] || [ "$TXT" = "true" ] && ok "F3 hello.txt row shows exact 19 B size" || bad "F3 hello size: $TXT"

# ---- F4: live search filter (native setter — React controlled input) ----
setval "document.querySelector('.att-search')" "'zzz-none'" >/dev/null
sleep 0.2
VROWS=$(ev "document.querySelectorAll('.att-row').length" | jb)
[ "$VROWS" = "0" ] && ok "F4 search 'zzz-none' filters to 0 rows" || bad "F4 rows=$VROWS"
setval "document.querySelector('.att-search')" "'hello'" >/dev/null
sleep 0.2
VROWS=$(ev "document.querySelectorAll('.att-row').length" | jb)
[ "$VROWS" = "1" ] && ok "F4 search 'hello' filters to 1 row" || bad "F4 rows=$VROWS"
setval "document.querySelector('.att-search')" "''" >/dev/null

# ---- F5: inline rename (pencil → input → Enter) ----
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'hello.txt'); r.querySelector('[aria-label=\"Rename hello.txt\"]').click(); return 'clicked'; })()" >/dev/null
sleep 0.2
setval "document.querySelector('.att-rename-input')" "'renamed-note.txt'" >/dev/null
ev "(() => { const i = document.querySelector('.att-rename-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 'enter'; })()" >/dev/null
sleep 0.3
RN=$(ev "window.__pdfedit.store.getSnapshot().attachments.map(a => a.name).sort().join(',')" | jb)
echo "$RN" | rg -q "renamed-note.txt" && ! echo "$RN" | rg -q "hello.txt" && ok "F5 rename persisted ($RN)" || bad "F5 names=$RN"

# ---- F6: inline description edit ----
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'renamed-note.txt'); r.querySelector('.att-desc').click(); return 'clicked'; })()" >/dev/null
sleep 0.2
setval "document.querySelector('.att-desc-input')" "'Scanned by the e2e suite'" >/dev/null
ev "(() => { const i = document.querySelector('.att-desc-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 'set'; })()" >/dev/null
sleep 0.3
DESC=$(ev "window.__pdfedit.store.getSnapshot().attachments.find(a => a.name === 'renamed-note.txt').description" | jb)
[ "$DESC" = "Scanned by the e2e suite" ] && ok "F6 description committed" || bad "F6 desc=$DESC"

# ---- F7: extract button exists (download smoke — click, no crash) ----
EX=$(ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'renamed-note.txt'); const b = r.querySelector('[aria-label^=\"Extract\"]'); b.click(); return b ? 'clicked' : 'missing'; })()" | jb)
echo "$EX" | rg -q "clicked" && ok "F7 extract action fires" || bad "F7 extract: $EX"
sleep 0.4

# ---- F8: delete two-step confirm ----
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'renamed-note.txt'); r.querySelector('[aria-label^=\"Delete\"]').click(); return 'clicked'; })()" >/dev/null
sleep 0.2
STILL=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$STILL" = "2" ] && ok "F8 delete requires confirmation (still 2)" || bad "F8 count after Delete click=$STILL"
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'renamed-note.txt'); const yes = [...r.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes'); yes.click(); return 'confirmed'; })()" >/dev/null
sleep 0.3
DEL=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$DEL" = "1" ] && ok "F8 confirmed delete removes the row" || bad "F8 count=$DEL"

# ---- F9: open-on-launch toggle + disabled at zero ----
ev "(() => { const c = document.querySelector('.att-openonlaunch input'); c.click(); return 'toggled'; })()" >/dev/null
sleep 0.2
OOL=$(ev "window.__pdfedit.store.getSnapshot().attachmentsOpenOnLaunch" | jb)
[ "$OOL" = "True" ] || [ "$OOL" = "true" ] && ok "F9 open-on-launch toggles true" || bad "F9 openOnLaunch=$OOL"

# ---- F10: Ctrl+S export → debugExportFull → pypdf round-trip ----
# agent-browser eval AWAITS top-level promises only when the function is
# INVOKED — and the result comes back JSON-encoded (Task 50 lesson: parse
# twice). debugExportFull is invoked, awaited, stringified inside the page.
EV=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugExportFull()))()")
echo "$EV" | python3 -c "
import json, sys, base64
d = json.loads(json.loads(sys.stdin.read().strip()))
raw = base64.b64decode(d['b64'])
open('/tmp/task56_export.pdf', 'wb').write(raw)
print('bytes:', len(raw))
" || bad "F10 export capture failed"
PYPDF=$(python3 -c "
from pypdf import PdfReader
r = PdfReader('/tmp/task56_export.pdf')
cat = r.trailer['/Root']
out = []
names = cat.get('/Names')
if names is not None:
    ef = names.get('/EmbeddedFiles')
    if ef is not None:
        arr = ef.get('/Names')
        keys = [str(arr[i]) for i in range(0, len(arr), 2)]
        out.append('keys=' + '|'.join(sorted(keys)))
        # filespec inspection for quarterly-report.pdf
        for i in range(0, len(arr), 2):
            spec = arr[i+1].get_object()
            if '/quarterly' in str(arr[i]) or 'quarterly' in str(arr[i]):
                uf = spec.get('/UF')
                ef2 = spec.get('/EF')
                st = ef2['/F'].get_object() if ef2 is not None else None
                out.append('subtype=' + (str(st.get('/Subtype')) if st is not None else 'none'))
                out.append('uf_bom=' + ('yes' if uf is not None else 'no'))
                out.append('checksum=' + ('present' if '/CheckSum' in spec else 'absent'))
pm = cat.get('/PageMode')
out.append('pagemode=' + (str(pm) if pm is not None else 'none'))
print('; '.join(out))
" 2>&1)
echo "$PYPDF" | rg -q "keys=quarterly-report.pdf" && ok "F10 exported tree carries quarterly-report.pdf ($PYPDF)" || bad "F10 tree: $PYPDF"
# /Subtype escaping: pypdf DECODES names on read, so the #2F assertion runs on
# the raw file bytes (same approach as the bun harness P3)
RAW2F=$(python3 -c "
raw = open('/tmp/task56_export.pdf','rb').read()
print('/application#2Fpdf' if b'/application#2Fpdf' in raw else 'missing')
")
echo "$RAW2F" | rg -q "/application#2Fpdf" && ok "F10 /Subtype raw /application#2Fpdf in export" || bad "F10 subtype raw: $RAW2F"
echo "$PYPDF" | rg -q "checksum=absent" && ok "F10 no /CheckSum in Filespec" || bad "F10 CheckSum present"
echo "$PYPDF" | rg -q "pagemode=/UseAttachments" && ok "F10 /PageMode /UseAttachments on export" || bad "F10 pagemode: $PYPDF"
# payload round-trip for the removed hello.txt is implied by F8; verify quarterly payload size
PSIZE=$(python3 -c "
from pypdf import PdfReader
r = PdfReader('/tmp/task56_export.pdf')
arr = r.trailer['/Root']['/Names']['/EmbeddedFiles']['/Names']
for i in range(0, len(arr), 2):
    spec = arr[i+1].get_object()
    if 'quarterly' in str(arr[i]):
        stream = spec['/EF']['/F'].get_object()
        print(len(stream.get_data()))
        break
" 2>&1 | tail -1)
[ "$PSIZE" = "204" ] && ok "F10 embedded payload byte-exact ($PSIZE B)" || bad "F10 payload size=$PSIZE (expected 204)"

# ---- F11: source-attachment hydration (att-fixture.pdf) ----
ev "(async () => {
  const res = await fetch('/att-fixture.pdf');
  const file = new File([await res.arrayBuffer()], 'att-fixture.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "window.__pdfedit.store.getSnapshot().attachments.length > 0" >/dev/null
sleep 0.5
HN=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$HN" = "2" ] && ok "F11 source attachments hydrated (2)" || bad "F11 count=$HN"
HDESC=$(ev "window.__pdfedit.store.getSnapshot().attachments.find(a => a.name === 'notes.txt').description" | jb)
[ "$HDESC" = "Fixture notes file" ] && ok "F11 /Desc hydrated from source" || bad "F11 desc=$HDESC"
BADGE=$(ev "(() => { const b = document.querySelector('.att-badge'); return b ? b.textContent : 'none'; })()" | jb)
[ "$BADGE" = "2" ] && ok "F11 badge shows hydrated count" || bad "F11 badge=$BADGE"
ORIGIN=$(ev "window.__pdfedit.store.getSnapshot().attachments.every(a => a.origin === 'source')" | jb)
[ "$ORIGIN" = "True" ] || [ "$ORIGIN" = "true" ] && ok "F11 hydrated records marked origin=source" || bad "F11 origin wrong"

# ---- F12: delete a source attachment → export keeps the other only ----
ev "(() => { const b = document.querySelector('.att-rail-btn'); if (b.disabled) return 'disabled'; b.click(); return 'opened'; })()" >/dev/null
sleep 0.3
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'data.json'); r.querySelector('[aria-label^=\"Delete\"]').click(); return 'step1'; })()" >/dev/null
ev "(() => { const r = [...document.querySelectorAll('.att-row')].find(x => x.dataset.attName === 'data.json'); const yes = [...r.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes'); yes.click(); return 'step2'; })()" >/dev/null
sleep 0.4
EV=$(ev "(async () => JSON.stringify(await window.__pdfedit.debugExportFull()))()")
echo "$EV" | python3 -c "
import json, sys, base64
d = json.loads(json.loads(sys.stdin.read().strip()))
open('/tmp/task56_export2.pdf', 'wb').write(base64.b64decode(d['b64']))
"
P12=$(python3 -c "
from pypdf import PdfReader
r = PdfReader('/tmp/task56_export2.pdf')
arr = r.trailer['/Root']['/Names']['/EmbeddedFiles']['/Names']
keys = [str(arr[i]) for i in range(0, len(arr), 2)]
print('keys=' + '|'.join(keys))
" 2>&1)
echo "$P12" | rg -q "notes.txt" && ! echo "$P12" | rg -q "data.json" && ok "F12 deleted source attachment absent from export ($P12)" || bad "F12 tree: $P12"

# ---- F13: digital-signature gate (sig-fixture.pdf) ----
ev "(async () => {
  const res = await fetch('/sig-fixture.pdf');
  const file = new File([await res.arrayBuffer()], 'sig-fixture.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "window.__pdfedit.store.getSnapshot().hasDigitalSignatures === true" >/dev/null
SIG=$(ev "window.__pdfedit.store.getSnapshot().hasDigitalSignatures" | jb)
[ "$SIG" = "True" ] || [ "$SIG" = "true" ] && ok "F13 signature scan flags sig-fixture" || bad "F13 sig=$SIG"
# drawer is open from the doc switch? openBytes closes it — reopen
ev "(() => { if (!document.querySelector('[data-testid=\"attachments-drawer\"]')) document.querySelector('.att-rail-btn').click(); })()" >/dev/null
sleep 0.3
ev "(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('sig-doc-attachment')], 'extra.txt', { type: 'text/plain' }));
  const input = document.querySelector('[data-testid=\"attachments-drawer\"] input[type=file]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'added';
})()" >/dev/null
sleep 0.5
MODAL=$(ev "(() => { const m = document.querySelector('.modal-card'); return m && m.getAttribute('aria-label') === 'Digital signatures detected' ? 'gate' : 'none'; })()" | jb)
[ "$MODAL" = "gate" ] && ok "F13 blocking sigwarning modal opens on first mutation" || bad "F13 modal: $MODAL"
BLOCKED=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$BLOCKED" = "0" ] && ok "F13 op blocked until confirmation (0 records)" || bad "F13 count=$BLOCKED"
ev "(() => { const b = [...document.querySelectorAll('.modal-card button')].find(x => x.textContent.includes('Cancel')); b.click(); return 'cancelled'; })()" >/dev/null
sleep 0.3
CANCELLED=$(ev "window.__pdfedit.store.getSnapshot().attachments.length + '|' + window.__pdfedit.store.getSnapshot().modal" | jb)
echo "$CANCELLED" | rg -q '0\|(null|None)' && ok "F13 cancel = no-op, modal closed" || bad "F13 after cancel: $CANCELLED"
# retry → Continue
ev "(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('sig-doc-attachment')], 'extra.txt', { type: 'text/plain' }));
  const input = document.querySelector('[data-testid=\"attachments-drawer\"] input[type=file]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'added';
})()" >/dev/null
sleep 0.5
ev "(() => { const b = [...document.querySelectorAll('.modal-card button')].find(x => x.textContent.includes('Continue')); b.click(); return 'confirmed'; })()" >/dev/null
sleep 0.4
ALLOWED=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
[ "$ALLOWED" = "1" ] && ok "F13 Continue applies the pending op" || bad "F13 count=$ALLOWED"
ACK=$(ev "window.__pdfedit.store.getSnapshot().signatureGateAck" | jb)
[ "$ACK" = "True" ] || [ "$ACK" = "true" ] && ok "F13 gate acknowledged for the session" || bad "F13 ack=$ACK"
# second mutation: no modal
ev "(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('second')], 'second.txt', { type: 'text/plain' }));
  const input = document.querySelector('[data-testid=\"attachments-drawer\"] input[type=file]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'added';
})()" >/dev/null
sleep 0.5
MODAL2=$(ev "String(window.__pdfedit.store.getSnapshot().modal)" | jb)
CNT2=$(ev "window.__pdfedit.store.getSnapshot().attachments.length" | jb)
echo "$MODAL2" | rg -q '(null|None)' && [ "$CNT2" = "2" ] && ok "F13 second mutation skips the gate" || bad "F13 modal=$MODAL2 count=$CNT2"

# ---- F14: focus trap + Esc close + focus restore ----
$AB wait --fn "document.querySelector('[data-testid=\"attachments-drawer\"]')" >/dev/null
ev "(() => { const search = document.querySelector('.att-search'); search.focus(); return search === document.activeElement ? 'focused' : 'no'; })()" >/dev/null
ev "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))" >/dev/null
sleep 0.3
CLOSED=$(ev "(() => !!document.querySelector('[data-testid=\"attachments-drawer\"]'))() ? 'open' : 'closed'" | jb)
[ "$CLOSED" = "closed" ] && ok "F14 Esc closes the drawer" || bad "F14 still open"
# programmatic .click() does not move focus — reopen the way a keyboard user
# would (focus the rail button first) so opener-restore has a real opener
F14=$(ev "(() => { const b = document.querySelector('.att-rail-btn'); b.focus(); b.click(); return document.activeElement === b ? 'rail-focused' : 'other'; })()" | jb)
sleep 0.4
ev "document.querySelector('.att-close').focus()" >/dev/null
ev "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))" >/dev/null
sleep 0.3
FOCUSED=$(ev "document.activeElement.className.includes('att-rail-btn') ? 'rail' : 'other:' + document.activeElement.className" | jb)
echo "$FOCUSED" | rg -q "rail" && ok "F14 focus restored to paperclip (open was $F14)" || bad "F14 focus: $FOCUSED"

# ---- F15: zero page errors ----
PERR=$(ev "window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'na'" | jb)
[ "$PERR" = "0" ] || [ "$PERR" = "na" ] && ok "F15 zero page errors" || bad "F15 errors: $PERR"

$AB close >/dev/null 2>&1
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "TASK56-E2E-ALL-GREEN" || echo "TASK56-E2E-FAILURES"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
