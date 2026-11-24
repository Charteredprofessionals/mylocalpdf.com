#!/bin/bash
# Invoice OCR end-to-end coverage run — pivot_address proof.pdf → image-only
# 200-DPI scan fixture → REAL engine (debugAdvancedOcr('all'), same path as the
# Advanced OCR modal) → export the searchable copy → per-page burned text.
set -u
AB="agent-browser --session ocrinv"
cd /home/z/my-project
SCRATCH=/home/z/my-project/scratch
mkdir -p "$SCRATCH"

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

echo "=== boot ==="
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 3
$AB reload >/dev/null   # HMR settle
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

echo "=== 1) open scan fixture ==="
ev "(async () => { const res = await fetch('/pivot-scan-fixture.pdf'); const file = new File([await res.arrayBuffer()], 'pivot-scan.pdf', { type: 'application/pdf' }); await window.__pdfedit.store.openFile(file); return 'opened'; })()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.5
PAGES=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
MODAL=$(evj "window.__pdfedit.store.getSnapshot().modal")
echo "pages=$PAGES scanNotice=$MODAL (expect 5 + scanned)"
$AB find text "Got it" click >/dev/null 2>&1; sleep 0.6

echo "=== 2) kick REAL engine: debugAdvancedOcr('all') ==="
ev "(() => { window.__ocrState='running'; window.__ocrResult=null; window.__pdfedit.debugAdvancedOcr('all','eng').then(r=>{window.__ocrResult=JSON.stringify(r);window.__ocrState='done';}).catch(e=>{window.__ocrResult='ERR '+(e&&e.message||e);window.__ocrState='done';}); return 'kicked'; })()" >/dev/null

START=$(date +%s)
STATE=""
for i in $(seq 1 84); do
  sleep 10
  STATE=$(evj "window.__ocrState || ''" 2>/dev/null || echo '')
  EL=$(( $(date +%s) - START ))
  if [ "$STATE" = "done" ]; then echo "OCR done after ${EL}s"; break; fi
  if [ $((i % 3)) = 0 ]; then echo "  ...${EL}s state=${STATE:-<no-answer>}"; fi
done

RESULT=$(evj "window.__ocrResult || 'none'")
echo "OCR_RESULT=$RESULT" | tee "$SCRATCH/ocr_stats.json"

echo "=== 3) export searchable copy ==="
SLEN=$(evj "(window.__lastSearchableBytes && window.__lastSearchableBytes.length) || 0")
echo "searchable bytes: $SLEN"
if [ "${SLEN:-0}" -gt 0 ] 2>/dev/null; then
  ev "(() => { const u = new Uint8Array(window.__lastSearchableBytes); let s=''; for (let i=0;i<u.length;i+=0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i+0x8000)); window.__b64 = btoa(s); return window.__b64.length; })()" >/dev/null
  B64LEN=$(evj "window.__b64.length")
  rm -f /tmp/searchable.b64
  STEP=700000   # multiple of 4 — keeps base64 groups aligned across chunks
  for ((a=0; a<B64LEN; a+=STEP)); do
    b=$((a+STEP)); [ $b -gt $B64LEN ] && b=$B64LEN
    $AB eval "window.__b64.slice($a,$b)" | python3 -c "import json,sys; sys.stdout.write(json.loads(sys.stdin.read()))" >> /tmp/searchable.b64
  done
  base64 -d /tmp/searchable.b64 > "$SCRATCH/pivot-scan-searchable.pdf" 2>/dev/null
  echo "--- searchable.pdf info ---"
  pdfinfo "$SCRATCH/pivot-scan-searchable.pdf" 2>&1 | head -6
  echo "--- burned text words per page ---"
  for p in 1 2 3 4 5; do
    W=$(pdftotext -f $p -l $p "$SCRATCH/pivot-scan-searchable.pdf" - 2>/dev/null | wc -w)
    echo "page $p: $W words"
  done
fi

echo "=== 4) reopen searchable copy in editor (user flow cross-check) ==="
REOPEN=$(ev "(async () => { if (!window.__lastSearchableBytes) return 'no-bytes'; const f = new File([window.__lastSearchableBytes], 'pivot-scan-searchable.pdf', { type: 'application/pdf' }); await window.__pdfedit.store.openFile(f); return 'opened'; })()" 2>&1)
echo "reopen: $REOPEN"
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 2
RP=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
MOD=$(evj "window.__pdfedit.store.getSnapshot().modal")
echo "reopened pages=$RP modal=$MOD"
for p in 0 1 2 3 4; do
  L=$(evj "(async () => { const r = await window.__pdfedit.debugTextLines($p); return r && r.count != null ? r.count : 'err'; })()")
  echo "editor text-lines page $((p+1)): $L"
done

echo "=== 5) console errors ==="
$AB errors 2>/dev/null | head -5
echo "=== DONE ==="
