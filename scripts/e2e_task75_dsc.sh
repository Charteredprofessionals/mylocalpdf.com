#!/usr/bin/env bash
# E2E (Task 75): Acrobat-parity DSC signing in the browser.
# C1  clean state, welcome screen
# C2  DSC quick-tool card → fixture pick → editor + DscModal auto-open
# C3  .p12 upload → password → Load certificate → identity card
# C4  single unsigned field preselected (placement = "field", sigfield2_07838737)
# C5  Sign PDF → download captured → pdfsig: 1 signature VALID (field rect stamp)
# C6  open the signed output → DSC modal → field listed as "already signed"
# C7  draw placement: drag a rectangle on the page → hint shows pt size → Sign
# C8  second download → pdfsig: 2 signatures BOTH valid (incremental, Acrobat-style)
AB=${AB:-agent-browser}
HOST=${HOST:-http://localhost:3000}
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "ok   $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL $1"; }
sq() { tr -d '\r"' | tail -1; }
ev() { "$AB" eval "$1" 2>/dev/null | sq; }
P12B64=$(base64 -w0 public/qa-dsc-identity.p12)

load_identity() {
  ev "(async () => {
    const buf = Uint8Array.from(atob('$P12B64'), c => c.charCodeAt(0));
    const file = new File([buf], 'qa-dsc-identity.p12', { type: 'application/x-pkcs12' });
    const dt = new DataTransfer(); dt.items.add(file);
    const input = document.querySelector('input[accept=\".p12,.pfx,application/x-pkcs12\"]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'p12-set';
  })()" >/dev/null
  "$AB" fill "#dsc-password" "secret123" >/dev/null 2>&1
  ev "[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.includes('Load certificate'))?.click()" >/dev/null
  for i in $(seq 1 20); do
    ID=$(ev "!!document.querySelector('.dsc-identity')")
    [ "$ID" = "true" ] && return 0
    sleep 0.5
  done
  return 1
}

capture_download() {
  ev "window.__dlBlob = null; window.__spy = (() => { const orig = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { window.__dlBlob = b; return orig(b); }; return 'spied'; })()" >/dev/null
  ev "[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.includes('Sign PDF'))?.click()" >/dev/null
  for i in $(seq 1 40); do
    local B64=$(ev "(async () => { const b = window.__dlBlob; if (!b) return ''; const fr = new FileReader(); return await new Promise(res => { fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(b); }); })()")
    if [ -n "$B64" ]; then echo "$B64" | base64 -d > "$1" 2>/dev/null; return 0; fi
    sleep 0.5
  done
  return 1
}

echo "== C0 fixtures served =="
CODE_FORM=$(curl -s -o /dev/null -w "%{http_code}" "$HOST/qa-dsc-form.pdf")
CODE_P12=$(curl -s -o /dev/null -w "%{http_code}" "$HOST/qa-dsc-identity.p12")
[ "$CODE_FORM" = "200" ] && [ "$CODE_P12" = "200" ] && ok "C0 fixtures served (form+p12)" || bad "C0 form=$CODE_FORM p12=$CODE_P12"

echo "== C1 clean state =="
"$AB" open "$HOST/help" >/dev/null 2>&1
sleep 1
ev "(async () => { const dbs = await indexedDB.databases?.() ?? []; for (const d of dbs) indexedDB.deleteDatabase(d.name); return 'reset'; })()" >/dev/null
sleep 1
"$AB" open "$HOST/" >/dev/null 2>&1
"$AB" wait --text "Open a file" >/dev/null 2>&1
sleep 1
W=$(ev "!!document.querySelector('.welcome-screen')")
[ "$W" = "true" ] && ok "C1 welcome screen" || bad "C1 welcome=$W"

echo "== C2 DSC card → pick fixture → editor + modal =="
ev "(() => { const c = Array.from(document.querySelectorAll('.quick-tools .welcome-card')).find(x => x.textContent.includes('Attach DSC')); c?.click(); return c ? 'clicked' : 'no-card'; })()" >/dev/null
sleep 0.6
ev "(async () => {
  const buf = await fetch('/qa-dsc-form.pdf').then(r => r.arrayBuffer());
  const file = new File([buf], 'qa-dsc-form.pdf', { type: 'application/pdf' });
  const dt = new DataTransfer(); dt.items.add(file);
  const input = document.querySelector('input[accept=\"application/pdf,.pdf\"]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'picked';
})()" >/dev/null
sleep 4
M=$(ev "window.__pdfedit?.store?.getSnapshot()?.modal")
L=$(ev "window.__pdfedit?.store?.getSnapshot()?.docLoaded")
[ "$M" = "dsc" ] && [ "$L" = "true" ] && ok "C2 editor + DscModal auto-open (modal=$M)" || bad "C2 modal=$M docLoaded=$L"

echo "== C3 identity load =="
load_identity && ok "C3 identity card shown" || bad "C3 identity not loaded"

echo "== C4 field preselection =="
MODE=$(ev "document.querySelector('#dsc-mode')?.value")
OPT=$(ev "(document.querySelector('#dsc-field')?.selectedOptions?.[0]?.textContent || '')")
[ "$MODE" = "field" ] && ok "C4 placement preselected to field mode" || bad "C4 mode=$MODE"
echo "$OPT" | grep -q "sigfield2_07838737" && ok "C4b field option lists sigfield2_07838737" || bad "C4b option='$OPT'"

echo "== C5 sign into the form field =="
capture_download /tmp/e2e-dsc-1.pdf && {
  S=$(pdfsig /tmp/e2e-dsc-1.pdf 2>/dev/null | grep -c "Signature Validation: Signature is Valid")
  F=$(pdfsig /tmp/e2e-dsc-1.pdf 2>/dev/null | grep "Signature Field Name" | head -1 | tr -s ' ')
  [ "$S" -ge 1 ] && ok "C5 signed download valid per pdfsig ($F)" || bad "C5 pdfsig valid=$S"
} || bad "C5 no download captured"

echo "== C6 reopen signed doc → signed field listed as already signed =="
ev "(async () => {
  const b = window.__dlBlob; if (!b) return 'no-blob';
  const file = new File([b], 'qa-dsc-form-signed.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
sleep 4
ev "window.__pdfedit.store.closeModal(); setTimeout(() => window.__pdfedit.store.openModal('dsc'), 300)" >/dev/null
sleep 2
load_identity >/dev/null && ok "C6a identity re-loaded on signed doc" || bad "C6a identity not loaded"
ev "(() => { const s = document.querySelector('#dsc-mode'); if (!s) return 'no-mode'; s.value = 'field'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()" >/dev/null
sleep 0.4
NOFFER=$(ev "(() => { const s = document.querySelector('#dsc-mode'); return s ? (s.textContent.includes(\"signature field\") ? 'offered' : 'not-offered') : 'no-mode'; })()")
[ "$NOFFER" = "not-offered" ] && ok "C6b field placement not offered on fully-signed doc (engine saw the signed field)" || bad "C6b placement=$NOFFER"

echo "== C7 draw placement on page 1 =="
ev "(() => { const s = document.querySelector('#dsc-mode'); if (!s) return 'no-mode'; s.value = 'draw'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'draw'; })()" >/dev/null
sleep 2.5
ev "(() => { const s = document.querySelector('#dsc-page'); if (!s) return 'no-sel'; s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'page1'; })()" >/dev/null
sleep 2
# aim at the CANVAS middle — the stage's top edge can sit under the sticky
# modal header depending on scroll position (elementFromPoint = .modal-head)
BOX=$(ev "(() => { document.querySelector('.dsc-stage')?.scrollIntoView({ block: 'center' }); return 'scrolled'; })()" >/dev/null; sleep 0.5; "$AB" set viewport 1280 950 >/dev/null 2>&1; ev "(() => { const c = document.querySelector('.dsc-stage canvas'); const r = c?.getBoundingClientRect(); return r ? Math.round(r.x) + ' ' + Math.round(r.y) + ' ' + Math.round(r.width) + ' ' + Math.round(r.height) : 'null'; })()")
echo "stage box: $BOX"
BX=$(echo "$BOX" | awk '{print $1}'); BY=$(echo "$BOX" | awk '{print $2}')
if echo "$BOX" | grep -qE '^[0-9]+ [0-9]+ [0-9]+ [0-9]+$'; then
  CW=$(echo "$BOX" | awk '{print $3}'); CH=$(echo "$BOX" | awk '{print $4}')
  X1=$((BX + CW / 5)); Y1=$((BY + CH * 35 / 100))
  X2=$((BX + CW * 6 / 10)); Y2=$((BY + CH * 6 / 10))
  "$AB" mouse move $X1 $Y1 >/dev/null 2>&1
  "$AB" mouse down left >/dev/null 2>&1
  "$AB" mouse move $X2 $Y2 >/dev/null 2>&1
  "$AB" mouse up left >/dev/null 2>&1
  sleep 0.5
  sleep 0.4
  RECTL=$(ev "(() => { const r = document.querySelector('.dsc-rect'); if (!r) return 'no-rect-el'; return 'rect ' + Math.round(r.getBoundingClientRect().width) + 'x' + Math.round(r.getBoundingClientRect().height); })()")
  HINT=$(ev "(document.querySelector('.dsc-stage')?.parentElement?.querySelector('.hint')?.textContent || '')")
  echo "rect probe: $RECTL"
  echo "$HINT" | grep -q "Signature area" && ok "C7 drag created signature area" || bad "C7 hint='$HINT'"
else
  bad "C7 stage box=$BOX"
fi

echo "== C8 second signature (incremental) =="
capture_download /tmp/e2e-dsc-2.pdf && {
  S2=$(pdfsig /tmp/e2e-dsc-2.pdf 2>/dev/null | grep -c "Signature Validation: Signature is Valid")
  [ "$S2" = "2" ] && ok "C8 TWO signatures valid (Acrobat sequential signing in browser)" || bad "C8 valid=$S2"
} || bad "C8 no download captured"

echo "== C9 console/page errors =="
ERRS=$("$AB" errors 2>/dev/null | grep -vc "^$" || true)
echo "page errors: $ERRS"
"$AB" close >/dev/null 2>&1
echo "----------------------------------------"
echo "E2E RESULT: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] || exit 1
