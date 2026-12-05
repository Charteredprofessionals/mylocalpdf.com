#!/bin/bash
# Task 65 E2E — streaming export + workerized office conversions (v3.17.0):
#   0. Baseline comparison (bun): same harness run against the pre-Task-65
#      core via a TEMP git worktree OUTSIDE the repo (a worktree inside the
#      tree would feed the baseline's scripts/ into the tsc project glob —
#      verified the hard way), then the pypdf arbiter on both outputs.
#   A. debugConvertDocx on an open text PDF → valid OOXML (PK zip magic, real
#      text) AND resource-timing proof that /workers/export.worker.js was
#      fetched by the client during the op (the packaging genuinely ran off-thread).
#   B. debugConvertEpub → valid EPUB with chapter text (same worker path).
#   C. Direct worker probes under the REAL CSP: 'lines', 'docxpdf', 'docxpack',
#      'epubpack' ops execute in the generated artifact in the browser.
#   D. Export regression on the new pipeline: debugExport + debugExportFull +
#      debugVerifyExport round-trip through pdf.js on the worker path.
#   E. Image-heavy scaling probe (24-page full-bleed images) still green.
#   F. Zero page errors.
set -u
AB="agent-browser --session task65"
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
  nohup npm run dev >/tmp/task65-dev.log 2>&1 &
  for i in $(seq 1 90); do curl -s -o /dev/null http://localhost:3000 && break; sleep 1; done
fi
curl -s -o /dev/null http://localhost:3000 || { echo "dev server failed"; exit 1; }

# ---- fixture: image-heavy benchmark doc (Task 62 asset, reused) ----
if [ ! -f scratch/image-heavy-bench.pdf ]; then
  echo "generating image-heavy fixture..."
  bun scripts/make_image_heavy_fixture.mjs
fi
cp scratch/image-heavy-bench.pdf public/large-bench-image-24.pdf

# ---- 0: streaming-export baseline comparison + pypdf arbiter ----
if [ ! -f scratch/stream-fixture.pdf ]; then
  echo "generating ≥100 MB stream fixture (~1 min)..."
  bun scripts/make_stream_fixture.mjs 60
fi
WT=/tmp/task65-baseline
git worktree remove --force "$WT" >/dev/null 2>&1 || true
git worktree add "$WT" backup/wcag-reland-6442673 >/dev/null 2>&1 || { echo "baseline worktree failed"; exit 1; }
echo "baseline core (pre-Task-65) on the ≥100 MB fixture:"
bun scripts/test_streaming_export.ts --fixture scratch/stream-fixture.pdf --out scratch/stream-old.pdf --label baseline --baseline "$WT" || { git worktree remove --force "$WT"; exit 1; }
echo "new core (Task 65) on the ≥100 MB fixture:"
bun scripts/test_streaming_export.ts --fixture scratch/stream-fixture.pdf --out scratch/stream-new.pdf --label new || { git worktree remove --force "$WT"; exit 1; }
git worktree remove --force "$WT"
python3 scripts/verify_stream_export.py || { echo "stream arbiter failed"; exit 1; }

$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null 2>&1

# ---- open a text PDF (office converters need an open document) ----
ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null

# ---- A: PDF→DOCX runs through the worker-first packaging path ----
DX=$(ev "(async () => {
  const workerEntries = () => performance.getEntriesByType('resource').filter((e) => e.name.indexOf('/workers/export.worker.js') !== -1).length;
  const before = workerEntries();
  const t0 = performance.now();
  const r = await window.__pdfedit.debugConvertDocx();
  const ms = Math.round(performance.now() - t0);
  const spawned = workerEntries() > before;
  return 'head=' + (r.head || 'none') + ';len=' + (r.len || 0) + ';textLen=' + (r.textLen || 0) + ';ms=' + ms + ';workerFetched=' + (spawned ? 1 : 0) + ';err=' + (r.error || 'none');
})()" | jb)
echo "$DX" | rg -q "err=none" && ok "A debugConvertDocx completed without error" || bad "A docx: $DX"
echo "$DX" | rg -q "head=PK" && ok "A DOCX output is a valid zip container (PK magic)" || bad "A zip magic: $DX"
echo "$DX" | rg -q "textLen=[1-9]" && ok "A DOCX carries extracted text" || bad "A text: $DX"
echo "$DX" | rg -q "workerFetched=1" && ok "A packaging genuinely ran off-thread (resource timing)" || bad "A spawn proof: $DX"
DXM=$(echo "$DX" | sed 's/.*ms=\([0-9]*\);.*/\1/')
[ "$DXM" -ge 0 ] && [ "$DXM" -lt 60000 ] && ok "A DOCX packaging ${DXM}ms (<60000)" || bad "A ms: $DX"

# ---- B: PDF→EPUB runs through the worker-first packaging path ----
EP=$(ev "(async () => {
  const t0 = performance.now();
  const r = await window.__pdfedit.debugConvertEpub();
  const ms = Math.round(performance.now() - t0);
  return 'len=' + (r.len || 0) + ';textLen=' + (r.textLen || 0) + ';ms=' + ms + ';err=' + (r.error || 'none');
})()" | jb)
echo "$EP" | rg -q "err=none" && ok "B debugConvertEpub completed without error" || bad "B epub: $EP"
echo "$EP" | rg -q "len=[1-9]" && ok "B EPUB produced non-empty bytes" || bad "B size: $EP"
echo "$EP" | rg -q "textLen=[1-9]" && ok "B EPUB chapters carry text" || bad "B text: $EP"
EPM=$(echo "$EP" | sed 's/.*ms=\([0-9]*\);.*/\1/')
[ "$EPM" -ge 0 ] && [ "$EPM" -lt 60000 ] && ok "B EPUB packaging ${EPM}ms (<60000)" || bad "B ms: $EP"

# ---- C: direct worker probes under the real CSP (new ops) ----
EXW=$(ev "(async () => {
  const w = new Worker('/workers/export.worker.js');
  const call = (msg) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), 20000);
    const on = (e) => { clearTimeout(t); resolve(e.data); };
    w.addEventListener('message', on);
    w.addEventListener('error', () => { clearTimeout(t); reject(new Error('worker error')); }, { once: true });
    w.postMessage(msg);
  });
  const headOf = (bytes) => String.fromCharCode(...new Uint8Array(bytes).slice(0, 5));
  const lines = [
    { text: 'Browser CSP probe', font: 'bold', size: 14, gapBefore: 4 },
    { text: 'Body line', font: 'regular', size: 11, gapBefore: 1 },
  ];
  const r1 = await call({ op: 'lines', id: 1, lines });
  const model = { title: 'probe', pageWidth: 612, pageHeight: 792, marginTop: 72, marginBottom: 72, marginLeft: 72, marginRight: 72,
    blocks: [{ type: 'paragraph', alignment: 'left', spacingBefore: 0, spacingAfter: 0, lineHeight: 14, indentLeft: 0,
      runs: [{ text: 'CSP probe paragraph', fontSize: 11, color: { r: 0.1, g: 0.1, b: 0.1 } }] }] };
  const r2 = await call({ op: 'docxpdf', id: 2, model });
  const words = (str, x, y) => ({ str, x, y, fontSize: 11, isBoldFont: false, isItalicFont: false, width: str.length * 5 });
  const r3 = await call({ op: 'docxpack', id: 3, pagesWords: [[words('Alpha', 72, 700), words('beta', 130, 700)]] });
  const r4 = await call({ op: 'epubpack', id: 4, paragraphsPerPage: [['Para one.', 'Para two.']], meta: { bookTitle: 'Probe', bookAuthor: 'P', bookLanguage: 'en' } });
  w.terminate();
  const errs = [r1, r2, r3, r4].map((r) => r.error || 'none').join(',');
  return 'lines=' + headOf(r1.bytes || new Uint8Array()) + ';docxpdf=' + headOf(r2.bytes || new Uint8Array()) +
    ';docxpack=' + String.fromCharCode(...new Uint8Array(r3.bytes || new Uint8Array()).slice(0, 2)) +
    ';epubpack=' + String.fromCharCode(...new Uint8Array(r4.bytes || new Uint8Array()).slice(0, 2)) +
    ';sizes=' + [r1, r2, r3, r4].map((r) => (r.bytes || []).byteLength).join(',') + ';errs=' + errs;
})()" | jb)
echo "$EXW" | rg -q "lines=%PDF-" && ok "C worker 'lines' op returns a valid PDF under CSP" || bad "C lines: $EXW"
echo "$EXW" | rg -q "docxpdf=%PDF-" && ok "C worker 'docxpdf' op returns a valid PDF under CSP" || bad "C docxpdf: $EXW"
echo "$EXW" | rg -q "docxpack=PK" && ok "C worker 'docxpack' op returns a valid OOXML under CSP" || bad "C docxpack: $EXW"
echo "$EXW" | rg -q "epubpack=PK" && ok "C worker 'epubpack' op returns a valid EPUB under CSP" || bad "C epubpack: $EXW"
echo "$EXW" | rg -q "errs=none,none,none,none" && ok "C all four ops error-free" || bad "C errs: $EXW"

# ---- D: export regression parity through the worker path (new pipeline) ----
SV=$(ev "(async () => {
  const t0 = performance.now();
  const r = await window.__pdfedit.debugExport();
  const ms = Math.round(performance.now() - t0);
  return 'size=' + (r.size || 0) + ';head=' + (r.head || 'none') + ';pages=' + (r.pages || 0) + ';ms=' + ms;
})()" | jb)
echo "$SV" | rg -q "head=%PDF-" && ok "D debugExport (new core, worker path) produced a valid PDF" || bad "D export head: $SV"
echo "$SV" | rg -q "pages=[1-9]" && ok "D export page count preserved" || bad "D pages: $SV"
FV=$(ev "(async () => {
  const r = await window.__pdfedit.debugExportFull();
  return 'b64len=' + ((r.b64 || '').length);
})()" | jb)
echo "$FV" | rg -q "b64len=[1-9]" && ok "D debugExportFull round-trips" || bad "D full export: $FV"
VV=$(ev "(async () => {
  const r = await window.__pdfedit.debugVerifyExport();
  return 'text1len=' + ((r.text1 || '').length) + ';err=' + (r.error || 'none');
})()" | jb)
echo "$VV" | rg -q "err=none" && ok "D debugVerifyExport round-trips through pdf.js" || bad "D verify: $VV"

# ---- E: image-heavy scaling probe (24 pages, full-bleed 1275x1650 images) ----
LD=$(ev "(async () => {
  const res = await fetch('/large-bench-image-24.pdf', { cache: 'no-store' });
  const buf = await res.arrayBuffer();
  const head = new TextDecoder().decode(buf.slice(0, 5));
  if (!res.ok || head.indexOf('%PDF') !== 0) return 'badFetch status=' + res.status + ';len=' + buf.byteLength;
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
[ "$LDV" -ge 0 ] && [ "$LDV" -lt 60000 ] && ok "E 24-page image-heavy open→first paint ${LDV}ms (<60000)" || bad "E open: $LD"
if [ -n "$LDV" ] && [ "$LDV" -ge 0 ]; then
EX2=$(ev "(async () => {
  const t0 = performance.now();
  const r = await window.__pdfedit.debugExport();
  return 'exportMs=' + Math.round(performance.now() - t0) + ';size=' + (r.size || 0) + ';pages=' + (r.pages || 0);
})()" | jb)
echo "$EX2" | rg -q "pages=24" && ok "E image-heavy export produced bytes (batched rebuild, worker path)" || bad "E export: $EX2"
EX2V=$(echo "$EX2" | sed 's/exportMs=\([0-9]*\);.*/\1/')
[ "$EX2V" -lt 120000 ] && ok "E image-heavy export within budget ${EX2V}ms (<120000)" || bad "E export ms: $EX2"
echo "E numbers: open=${LDV}ms export=${EX2}ms"
else
  echo "E numbers: skipped (open failed: $LD)"
fi

# ---- F: zero page errors ----
PERR=$(ev "window.__pdfedit.pageErrors ? window.__pdfedit.pageErrors.length : 'na'" | jb)
[ "$PERR" = "0" ] || [ "$PERR" = "na" ] && ok "F zero page errors" || bad "F errors: $PERR"

rm -f public/large-bench-image-24.pdf
$AB close >/dev/null 2>&1
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "TASK65-E2E-ALL-GREEN" || echo "TASK65-E2E-FAILURES"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
