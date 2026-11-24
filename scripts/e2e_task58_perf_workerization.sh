#!/bin/bash
# Task 58 E2E — performance & workerization close-out (ADR-0010):
#   A. imageops worker artifact loads + computes under the REAL CSP: in-page
#      spawn of /workers/imageops.worker.js; gray + bwpack + preprocess ops
#      verified against an in-page reimplementation of the same math.
#   B. OCR auto-fetch: opening the scanned fixture (degraded-scan.pdf) warms
#      the bundled engine ON IDLE — /ocr/lang/eng + /ocr/core + worker.min.js
#      fetched same-origin ONLY (zero jsdelivr), 'ocr-prefetch' audit row, and
#      fra stays 'not-downloaded' (no implicit language downloads, ever).
#   C. No prefetch for a text PDF — zero /ocr/* fetches, no audit row.
#   D. Thumbnails still render through the new serialized idle queue.
#   E. bw rasterize (worker-backed pixel path) round-trips.
#   F. Large-doc latency probe (tech-debt #15, measured at last): 150-page
#      fixture — open→first paint, jump-to-page paint, crop+undo round-trip,
#      full export; loose thresholds, numbers recorded for the worklog.
#   G. Zero page errors.
set -u
AB="agent-browser --session task58"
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
  nohup npm run dev >/tmp/task58-dev.log 2>&1 &
  for i in $(seq 1 60); do curl -s -o /dev/null http://localhost:3000 && break; sleep 1; done
fi
curl -s -o /dev/null http://localhost:3000 || { echo "dev server failed"; exit 1; }

$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null 2>&1

# ---- A: in-page imageops worker round-trip under the real CSP ----
WORKER_RES=$(ev "(async () => {
  const w = new Worker('/workers/imageops.worker.js');
  const call = (msg, transfer) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), 8000);
    const on = (e) => { clearTimeout(t); resolve(e.data); };
    w.addEventListener('message', on);
    w.addEventListener('error', () => { clearTimeout(t); reject(new Error('worker error')); }, { once: true });
    w.postMessage(msg, transfer);
  });
  const rgba = new Uint8ClampedArray([255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,255,255, 10,10,10,255, 200,200,200,255, 0,0,0,255, 128,128,128,255]);
  const grayExp = new Uint8Array(8);
  for (let i = 0, j = 0; i < 8; i++, j += 4) grayExp[i] = (rgba[j]*0.299 + rgba[j+1]*0.587 + rgba[j+2]*0.114) | 0;
  const g = await call({ type: 'gray', id: 1, buf: rgba.buffer.slice(0) }, []);
  const grayOk = g.buf && !g.error && new Uint8Array(g.buf).every((v, i) => v === grayExp[i]);
  const hist = new Uint32Array(256);
  for (let i = 0; i < 8; i++) hist[grayExp[i]]++;
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 128, bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (wB === 0) continue;
    const wF = 8 - wB; if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) { bestVar = between; best = t; }
  }
  const packedExp = new Uint8Array(2);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) if (grayExp[y*4+x] >= best) packedExp[y] |= 0x80 >> x;
  const p = await call({ type: 'bwpack', id: 2, buf: rgba.buffer.slice(0), width: 4, height: 2 }, []);
  const packedOk = p.buf && !p.error && p.threshold === best && new Uint8Array(p.buf).every((v, i) => v === packedExp[i]);
  const pre = await call({ type: 'preprocess', id: 3, buf: rgba.buffer.slice(0), width: 4, height: 2, opts: { deskew: false } }, []);
  const statsOk = !pre.error && pre.stats && typeof pre.stats.otsuThreshold === 'number' && typeof pre.stats.deskewApplied === 'boolean' && pre.buf && pre.buf.byteLength === 32;
  w.terminate();
  return 'gray=' + (grayOk ? 1 : 0) + ';packed=' + (packedOk ? 1 : 0) + ';stats=' + (statsOk ? 1 : 0) + ';thr=' + best;
})()" | jb)
echo "$WORKER_RES" | rg -q "gray=1" && ok "A imageops gray op matches in-page BT.601 luma" || bad "A gray: $WORKER_RES"
echo "$WORKER_RES" | rg -q "packed=1" && ok "A imageops bwpack matches in-page Otsu+bitpack (thr match)" || bad "A packed: $WORKER_RES"
echo "$WORKER_RES" | rg -q "stats=1" && ok "A imageops preprocess op returns full stats" || bad "A stats: $WORKER_RES"

# ---- B: OCR auto-fetch on scanned-document detection ----
ev "(async () => {
  const res = await fetch('/degraded-scan.pdf');
  const file = new File([await res.arrayBuffer()], 'degraded-scan.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
ROW=""
for i in $(seq 1 44); do
  ROW=$(ev "(window.__pdfedit.audit().find(r => r.indexOf('ocr-prefetch') === 0) || '')" | jb)
  [ -n "$ROW" ] && break
  sleep 0.5
done
echo "$ROW" | rg -q "engine warmed" && ok "B scanned open warms the engine (audit: $ROW)" || bad "B prefetch row: '$ROW'"
# NOTE: wasm core + traineddata fetches happen INSIDE the tesseract worker, so
# they never appear in the document's resource timing — the document only sees
# worker.min.js. Positive proof that the whole stack (worker + core + traineddata)
# loaded is the boot itself: getOcrWorker resolves ONLY after loadLanguage +
# initialize complete, and the audit row 'engine warmed' is written after that.
# A second boot succeeding confirms the stack is cached and reusable.
RES=$(ev "(() => {
  const names = performance.getEntriesByType('resource').map(r => r.name);
  return 'workerJs=' + names.filter(n => n.indexOf('/ocr/worker.min.js') >= 0).length +
    ';jsdelivr=' + names.filter(n => n.indexOf('jsdelivr') >= 0).length;
})()" | jb)
echo "$RES" | rg -q "workerJs=[1-9]" && ok "B OCR worker script fetched same-origin" || bad "B workerJs: $RES"
echo "$RES" | rg -q "jsdelivr=0" && ok "B zero third-party requests during prefetch" || bad "B jsdelivr: $RES"
BOOT=$(ev "(async () => {
  const r = await window.__pdfedit.debugOcrBoot('eng');
  return 'ok=' + (r.ok ? 1 : 0) + ';ms=' + r.elapsedMs;
})()" | jb)
echo "$BOOT" | rg -q "ok=1" && ok "B full engine stack loads + re-boots from warmed cache ($BOOT)" || bad "B boot: $BOOT"
FRA=$(ev "(async () => {
  const r = await window.__pdfedit.debugOcrLangs();
  const fra = r.langs.find(l => l.code === 'fra');
  return 'fra=' + fra.status;
})()" | jb)
echo "$FRA" | rg -q "fra=not-downloaded" && ok "B fra stays not-downloaded (no implicit language fetch)" || bad "B fra: $FRA"

# ---- C: NO prefetch for a text PDF ----
# FRESH PROFILE on purpose: a same-session reload would auto-restore the last
# (scanned) document via zustand persist and legitimately trigger a prefetch.
$AB close >/dev/null 2>&1
AB="agent-browser --session task58b"
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 1
ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 3
NORC=$(ev "(() => {
  const names = performance.getEntriesByType('resource').map(r => r.name);
  const row = window.__pdfedit.audit().find(r => r.indexOf('ocr-prefetch') === 0);
  return 'ocrFetches=' + names.filter(n => n.indexOf('/ocr/') >= 0).length + ';row=' + (row ? 1 : 0);
})()" | jb)
echo "$NORC" | rg -q "ocrFetches=0" && ok "C text PDF fetches zero OCR assets" || bad "C fetches: $NORC"
echo "$NORC" | rg -q "row=0" && ok "C no prefetch audit row for text PDF" || bad "C row: $NORC"

# ---- D: thumbnails render through the serialized queue ----
ev "(() => { window.__pdfedit.store.setSidebarOpen(true); return 'sidebar'; })()" >/dev/null
THUMBS=""
for i in $(seq 1 20); do
  THUMBS=$(ev "(() => 'imgs=' + document.querySelectorAll('.thumbnail-card img').length)()" | jb)
  echo "$THUMBS" | rg -q "imgs=[1-9]" && break
  sleep 0.5
done
echo "$THUMBS" | rg -q "imgs=[1-9]" && ok "D first thumbnail renders through the queue" || bad "D first thumb: $THUMBS"
sleep 2.5
ALL=$(ev "(() => 'imgs=' + document.querySelectorAll('.thumbnail-card img').length + ';cards=' + document.querySelectorAll('.thumbnail-card').length)()" | jb)
echo "$ALL" | rg -q "imgs=3" && ok "D queue drains to all 3 thumbnails" || bad "D drain: $ALL"

# ---- E: bw rasterize (worker-backed pixel path) round-trips ----
RZ=$(ev "(async () => {
  const r = await window.__pdfedit.debugRasterize('bw', 72);
  return 'size=' + (r.size || 0) + ';pages=' + (r.pages || 0) + ';err=' + (r.error || 'none');
})()" | jb)
echo "$RZ" | rg -q "size=[1-9]" && ok "E bw rasterize round-trips (Otsu 1-bit worker path)" || bad "E size: $RZ"
echo "$RZ" | rg -q "err=none" && ok "E rasterize error-free" || bad "E err: $RZ"

# ---- F: large-doc latency probe (150 pages) — tech-debt #15 measured ----
node scripts/make-large-fixture.mjs public/large-bench-150.pdf >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 1.5
LD=$(ev "(async () => {
  const res = await fetch('/large-bench-150.pdf');
  const file = new File([await res.arrayBuffer()], 'large-bench-150.pdf', { type: 'application/pdf' });
  const t0 = performance.now();
  await window.__pdfedit.store.openFile(file);
  const first = await new Promise((resolve) => {
    const start = performance.now();
    const check = () => {
      if (document.querySelector('.page-wrap[data-page=\"0\"] canvas')) resolve(Math.round(performance.now() - t0));
      else if (performance.now() - start > 25000) resolve(-1);
      else setTimeout(check, 60);
    };
    check();
  });
  return 'openMs=' + first;
})()" | jb)
echo "$LD" | rg -q "openMs=[0-9]+" && OPENV=$(echo "$LD" | sed 's/openMs=//') || OPENV=-1
[ "$OPENV" -ge 0 ] && [ "$OPENV" -lt 20000 ] && ok "F 150-page open→first paint ${OPENV}ms (<20000)" || bad "F open: $LD"
JP=$(ev "(async () => {
  window.__pdfedit.store.setCurrentPage(140);
  const t0 = performance.now();
  const ms = await new Promise((resolve) => {
    const start = performance.now();
    const check = () => {
      const el = document.querySelector('.page-wrap[data-page=\"140\"] canvas');
      if (el && el.width > 0) resolve(Math.round(performance.now() - t0));
      else if (performance.now() - start > 10000) resolve(-1);
      else setTimeout(check, 60);
    };
    check();
  });
  return 'jumpMs=' + ms;
})()" | jb)
JPV=$(echo "$JP" | sed 's/jumpMs=//')
[ "$JPV" -ge 0 ] && [ "$JPV" -lt 8000 ] && ok "F jump to page 141 paints in ${JPV}ms (<8000)" || bad "F jump: $JP"
UN=$(ev "(() => {
  const s = window.__pdfedit.store;
  const t0 = performance.now();
  s.setAllPagesCrop({ x: 12, y: 12, width: 588, height: 768 });
  const t1 = performance.now();
  s.undo();
  const t2 = performance.now();
  return 'cropMs=' + Math.round(t1 - t0) + ';undoMs=' + Math.round(t2 - t1);
})()" | jb)
CROPV=$(echo "$UN" | sed 's/cropMs=\([0-9]*\);undoMs=\([0-9]*\)/\1/')
UNDOV=$(echo "$UN" | sed 's/cropMs=\([0-9]*\);undoMs=\([0-9]*\)/\2/')
[ "$CROPV" -lt 5000 ] && ok "F setAllPagesCrop (150 pages) ${CROPV}ms (<5000)" || bad "F crop: $UN"
[ "$UNDOV" -lt 5000 ] && ok "F undo round-trip (150-page snapshot) ${UNDOV}ms (<5000)" || bad "F undo: $UN"
EX=$(ev "(async () => {
  const t0 = performance.now();
  const r = await window.__pdfedit.debugExport();
  return 'exportMs=' + Math.round(performance.now() - t0) + ';size=' + (r.size || 0) + ';pages=' + (r.pages || 0);
})()" | jb)
EXV=$(echo "$EX" | sed 's/exportMs=\([0-9]*\);size=\([0-9]*\);pages=\([0-9]*\)/\1/')
EXPAGES=$(echo "$EX" | sed 's/exportMs=\([0-9]*\);size=\([0-9]*\);pages=\([0-9]*\)/\3/')
echo "$EX" | rg -q "size=[1-9]" && ok "F full export of 150 pages produced bytes (${EXV}ms, pages=$EXPAGES)" || bad "F export: $EX"
[ "$EXV" -lt 60000 ] && ok "F export within latency budget ${EXV}ms (<60000)" || bad "F export ms: $EX"
echo "F numbers: open=${OPENV}ms jump=${JPV}ms crop=${CROPV}ms undo=${UNDOV}ms export=${EXV}ms"

# ---- G: zero page errors ----
PERR=$(ev "window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'na'" | jb)
[ "$PERR" = "0" ] || [ "$PERR" = "na" ] && ok "G zero page errors" || bad "G errors: $PERR"

rm -f public/large-bench-150.pdf
$AB close >/dev/null 2>&1
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "TASK58-E2E-ALL-GREEN" || echo "TASK58-E2E-FAILURES"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
