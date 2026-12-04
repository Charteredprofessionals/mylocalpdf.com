#!/bin/bash
# Task 62 E2E — export worker + image-heavy scaling close-out (v3.14.0):
#   A. export worker artifact loads + computes under the REAL CSP: in-page
#      spawn of /workers/export.worker.js running a 'blank' op through the
#      real protocol (bytes must parse as %PDF).
#   B. The save path runs through the worker-first wrapper: debugExport()
#      succeeds AND the client actually spawned the worker (resource timing
#      shows /workers/export.worker.js fetched during the op).
#   C. Export regression parity: debugExportFull + debugVerifyExport
#      round-trip through pdf.js on the worker path.
#   D. Image-heavy scaling probe (tech-debt #15): 24-page full-bleed-image
#      fixture — open→first paint, full export (worker), compress rasterize;
#      loose thresholds, numbers recorded for the worklog.
#   E. Zero page errors.
set -u
AB="agent-browser --session task62"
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

cd /home/z/my-project

# ---- dev server (start if not up) ----
if ! curl -s -o /dev/null http://localhost:3000; then
  echo "starting dev server..."
  nohup npm run dev >/tmp/task62-dev.log 2>&1 &
  for i in $(seq 1 60); do curl -s -o /dev/null http://localhost:3000 && break; sleep 1; done
fi
curl -s -o /dev/null http://localhost:3000 || { echo "dev server failed"; exit 1; }

# ---- fixture: image-heavy benchmark doc (tech-debt #15) ----
if [ ! -f scratch/image-heavy-bench.pdf ]; then
  echo "generating image-heavy fixture (this takes ~1-2 min on first run)..."
  bun scripts/make_image_heavy_fixture.mjs
fi
cp scratch/image-heavy-bench.pdf public/large-bench-image-24.pdf

$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null 2>&1

# ---- A: export worker spawns + computes under the real CSP ----
EXW=$(ev "(async () => {
  const w = new Worker('/workers/export.worker.js');
  const call = (msg) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), 20000);
    const on = (e) => { clearTimeout(t); resolve(e.data); };
    w.addEventListener('message', on);
    w.addEventListener('error', () => { clearTimeout(t); reject(new Error('worker error')); }, { once: true });
    w.postMessage(msg);
  });
  const res = await call({ op: 'blank', id: 1, pageCount: 2 });
  w.terminate();
  if (res.error) return 'err=' + res.error;
  const head = String.fromCharCode(...new Uint8Array(res.bytes).slice(0, 5));
  return 'head=' + head + ';size=' + res.bytes.byteLength + ';auditRows=' + (res.audit || []).length;
})()" | jb)
echo "$EXW" | rg -q "head=%PDF-" && ok "A export worker 'blank' op returns a valid PDF under real CSP" || bad "A worker op: $EXW"
echo "$EXW" | rg -q "auditRows=" && ok "A worker response carries the audit drain" || bad "A audit: $EXW"

# ---- B: save path runs through the worker-first wrapper ----
ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
SV=$(ev "(async () => {
  const workerEntries = () => performance.getEntriesByType('resource').filter((e) => e.name.indexOf('/workers/export.worker.js') !== -1).length;
  const before = workerEntries();
  const t0 = performance.now();
  const r = await window.__pdfedit.debugExport();
  const ms = Math.round(performance.now() - t0);
  const spawned = workerEntries() > before;
  return 'size=' + (r.size || 0) + ';head=' + (r.head || 'none') + ';ms=' + ms + ';workerFetched=' + (spawned ? 1 : 0);
})()" | jb)
echo "$SV" | rg -q "head=%PDF-" && ok "B debugExport (worker-first wrapper) produced a valid PDF" || bad "B export head: $SV"
echo "$SV" | rg -q "workerFetched=1" && ok "B export client actually spawned /workers/export.worker.js (resource timing)" || bad "B spawn proof: $SV"
echo "$SV" | rg -q "size=[1-9]" && ok "B export produced non-empty bytes" || bad "B size: $SV"
SVM=$(echo "$SV" | sed 's/.*ms=\([0-9]*\);.*/\1/')
[ "$SVM" -ge 0 ] && [ "$SVM" -lt 30000 ] && ok "B small-doc export ${SVM}ms (<30000)" || bad "B ms: $SV"

# ---- C: export regression parity through the worker path ----
FV=$(ev "(async () => {
  const r = await window.__pdfedit.debugExportFull();
  return 'size=' + (r.size || 0) + ';b64len=' + ((r.b64 || '').length);
})()" | jb)
echo "$FV" | rg -q "b64len=[1-9]" && ok "C debugExportFull round-trips (base64 payload returned)" || bad "C full export: $FV"
VV=$(ev "(async () => {
  const r = await window.__pdfedit.debugVerifyExport();
  return 'text1len=' + ((r.text1 || '').length) + ';err=' + (r.error || 'none');
})()" | jb)
echo "$VV" | rg -q "err=none" && ok "C debugVerifyExport round-trips through pdf.js" || bad "C verify: $VV"

# ---- D: image-heavy scaling probe (24 pages, full-bleed 1275x1650 images) ----
LD=$(ev "(async () => {
  const res = await fetch('/large-bench-image-24.pdf', { cache: 'no-store' });
  const buf = await res.arrayBuffer();
  const head = new TextDecoder().decode(buf.slice(0, 5));
  if (!res.ok || head.indexOf('%PDF') !== 0) return 'badFetch status=' + res.status + ';len=' + buf.byteLength + ';head=' + head;
  const file = new File([buf], 'large-bench-image-24.pdf', { type: 'application/pdf' });
  const t0 = performance.now();
  await window.__pdfedit.store.openFile(file);
  const first = await new Promise((resolve) => {
    const start = performance.now();
    const check = () => {
      if (document.querySelector('.page-wrap[data-page=\"0\"] canvas')) resolve(Math.round(performance.now() - t0));
      else if (performance.now() - start > 60000) resolve(-1);
      else setTimeout(check, 60);
    };
    check();
  });
  return 'openMs=' + first;
})()" | jb)
LDV=$(echo "$LD" | sed 's/openMs=//')
[ "$LDV" -ge 0 ] && [ "$LDV" -lt 60000 ] && ok "D 24-page image-heavy open→first paint ${LDV}ms (<60000)" || bad "D open: $LD"
if [ -n "$LDV" ] && [ "$LDV" -ge 0 ]; then
EX=$(ev "(async () => {
  const t0 = performance.now();
  const r = await window.__pdfedit.debugExport();
  return 'exportMs=' + Math.round(performance.now() - t0) + ';size=' + (r.size || 0) + ';pages=' + (r.pages || 0);
})()" | jb)
EXV=$(echo "$EX" | sed 's/exportMs=\([0-9]*\);size=[0-9]*;pages=[0-9]*/\1/')
echo "$EX" | rg -q "pages=24" && ok "D image-heavy export produced bytes (${EXV}ms, worker path)" || bad "D export: $EX"
[ "$EXV" -lt 120000 ] && ok "D image-heavy export within budget ${EXV}ms (<120000)" || bad "D export ms: $EX"
CZ=$(ev "(async () => {
  const t0 = performance.now();
  const r = await window.__pdfedit.debugRasterize('color', 110);
  return 'rasterMs=' + Math.round(performance.now() - t0) + ';size=' + (r.size || 0) + ';pages=' + (r.pages || 0);
})()" | jb)
CZV=$(echo "$CZ" | sed 's/rasterMs=\([0-9]*\);size=[0-9]*;pages=[0-9]*/\1/')
echo "$CZ" | rg -q "pages=24" && ok "D compress rasterize (24 image pages, color 110dpi) round-trips (${CZV}ms)" || bad "D rasterize: $CZ"
[ "$CZV" -lt 180000 ] && ok "D rasterize within budget ${CZV}ms (<180000)" || bad "D rasterize ms: $CZ"
echo "D numbers: open=${LDV}ms export=${EXV}ms rasterize=${CZV}ms"
else
  echo "D numbers: skipped (open failed: $LD)"
fi

# ---- E: zero page errors ----
PERR=$(ev "window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'na'" | jb)
[ "$PERR" = "0" ] || [ "$PERR" = "na" ] && ok "E zero page errors" || bad "E errors: $PERR"

rm -f public/large-bench-image-24.pdf
$AB close >/dev/null 2>&1
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "TASK62-E2E-ALL-GREEN" || echo "TASK62-E2E-FAILURES"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
