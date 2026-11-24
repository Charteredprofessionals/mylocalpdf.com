#!/bin/bash
# Phase 2: export __lastSearchableBytes → searchable PDF → per-page text; reopen in editor.
set -u
AB="agent-browser --session ocrinv"
cd /home/z/my-project
SCRATCH=/home/z/my-project/scratch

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

echo "--- export searchable copy ---"
SLEN=$(evj "(window.__lastSearchableBytes && window.__lastSearchableBytes.length) || 0")
echo "searchable bytes: $SLEN"
if [ "${SLEN:-0}" -gt 0 ] 2>/dev/null; then
  ev "(() => { const u = new Uint8Array(window.__lastSearchableBytes); let s=''; for (let i=0;i<u.length;i+=0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i+0x8000)); window.__b64 = btoa(s); return window.__b64.length; })()" >/dev/null
  B64LEN=$(evj "window.__b64.length")
  echo "b64 length: $B64LEN"
  rm -f /tmp/searchable.b64
  STEP=700000
  for ((a=0; a<B64LEN; a+=STEP)); do
    b=$((a+STEP)); [ $b -gt $B64LEN ] && b=$B64LEN
    $AB eval "window.__b64.slice($a,$b)" | python3 -c "import json,sys; sys.stdout.write(json.loads(sys.stdin.read()))" >> /tmp/searchable.b64
  done
  base64 -d /tmp/searchable.b64 > "$SCRATCH/pivot-scan-searchable.pdf" 2>/dev/null
  echo "--- searchable.pdf info ---"
  pdfinfo "$SCRATCH/pivot-scan-searchable.pdf" 2>&1 | head -5
  echo "--- burned text words per page ---"
  for p in 1 2 3 4 5; do
    W=$(pdftotext -f $p -l $p "$SCRATCH/pivot-scan-searchable.pdf" - 2>/dev/null | wc -w)
    echo "page $p: $W words"
  done
fi

echo "--- reopen searchable copy in editor (user flow) ---"
REOPEN=$(ev "(async () => { if (!window.__lastSearchableBytes) return 'no-bytes'; const f = new File([window.__lastSearchableBytes], 'pivot-scan-searchable.pdf', { type: 'application/pdf' }); await window.__pdfedit.store.openFile(f); return 'opened'; })()" 2>&1)
echo "reopen: $REOPEN"
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 2
RP=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
MOD=$(evj "window.__pdfedit.store.getSnapshot().modal")
FNM=$(evj "window.__pdfedit.store.getSnapshot().fileName")
echo "reopened: name=$FNM pages=$RP modal=$MOD"
for p in 0 1 2 3 4; do
  L=$(evj "(async () => { const r = await window.__pdfedit.debugTextLines($p); return r && r.count != null ? r.count : 'err'; })()")
  echo "editor text-lines page $((p+1)): $L"
done
echo "--- console errors ---"
$AB errors 2>/dev/null | head -5
echo "=== PHASE2 DONE ==="
