#!/bin/bash
# Task 63 E2E — Bug-Hunt C5 close-out: the searchable-OCR invisible text layer
# must land ON the visible ink of a DESKEWED scan (inverse mapping), proven
# positionally by a pypdf arbiter against generator ground truth, plus a
# discrimination proof that the shipped bytes did NOT land at the pre-fix
# positions (the fixture really catches the bug).
#
# Fixture: public/fixtures/deskew-scan.pdf (page 1 = upright control, page 2 =
# 6° skewed scan) + scripts/fixtures/deskew-manifest.json — regenerate with
# python3 scripts/gen_deskew_fixture.py (marker-checked convention pin inside).
# Requires the dev server on localhost:3000.
set -u
AB="agent-browser --session t63"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { python3 -c "
import json,sys
d = json.loads(sys.argv[1])
if isinstance(d, str):
    try: d = json.loads(d)
    except Exception: pass
print(d$2)
" "$1"; }
ev()  { $AB eval "$1"; }
evj() { j "$($AB eval "$1")" ""; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --load networkidle >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1; $AB console --clear >/dev/null 2>&1

open_pdf() {
  ev "(async () => {
    const res = await fetch('$1');
    const file = new File([await res.arrayBuffer()], '$2', { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    return 'opened';
  })()" >/dev/null 2>&1
  $AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null 2>&1
  sleep 1.2
}

echo "=== A: fixture loads (2 pages, page 2 = 6deg skewed scan) ==="
open_pdf '/fixtures/deskew-scan.pdf' 'deskew-scan.pdf'
N=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
[ "$N" = "2" ] && ok "A1 fixture opened (2 pages)" || bad "A1 pages=$N"
P2W=$(evj "Math.round(window.__pdfedit.store.getSnapshot().pages[1].width * 10) / 10")
python3 -c "
import sys
w = float('$P2W' or 0)
sys.exit(0 if abs(w - 691.68) < 1.5 else 1)
" && ok "A2 page 2 dims = skewed expanded page (${P2W}pt)" || bad "A2 page-2 width=$P2W (expected ~691.68)"

echo "=== B: searchable OCR build (deskew fires on page 2) ==="
ev "window.__deskewOk = null; window.__deskewWords = 0; window.__deskewErr = null;
   window.__pdfedit.debugAdvancedOcr('all').then(r => {
     window.__deskewOk = !r.error;
     window.__deskewWords = (r.perPage || []).reduce((a, p) => a + p.words, 0);
     window.__deskewErr = r.error || null;
     return 'done';
   })" >/dev/null 2>&1
READY=""
for i in $(seq 1 50); do
  sleep 3
  D=$(evj "window.__deskewOk === null ? 'pending' : 'ready'" 2>/dev/null)
  if [ "$D" = "ready" ]; then READY=1; break; fi
done
if [ -z "$READY" ]; then bad "B1 searchable OCR build timed out (150s)"; else
  ERR=$(evj "window.__deskewErr || ''")
  if [ -z "$ERR" ]; then ok "B1 buildSearchableOcrPdf completed without error"; else bad "B1 error: $ERR"; fi
  W=$(evj "window.__deskewWords")
  [ "$W" -ge 40 ] 2>/dev/null && ok "B2 OCR produced $W positioned words (>=40)" || bad "B2 words=$W"
fi

echo "=== C: bytes out + positional arbiter (correctness + discrimination) ==="
LEN=$(evj "window.__lastSearchableBytes ? window.__lastSearchableBytes.length : 0")
if [ "$LEN" -gt 1000 ] 2>/dev/null; then
  ok "C1 searchable bytes present ($LEN B)"
  # build base64 once in the page, then read it back in chunks (robust against
  # eval-output size caps — a 157 KB source is ~210 KB of base64)
  ev "(() => { const b = window.__lastSearchableBytes; let bin=''; const ch=0x8000; for (let i=0;i<b.length;i+=ch) bin += String.fromCharCode.apply(null, b.subarray(i, i+ch)); window.__deskewB64 = btoa(bin); return window.__deskewB64.length; })()" >/dev/null 2>&1
  BLEN=$(evj "window.__deskewB64 ? window.__deskewB64.length : 0")
  : > /tmp/deskew-out.b64
  CH=48000
  for ((i = 0; i < BLEN; i += CH)); do
    CHUNK=$(evj "window.__deskewB64.slice($i, $i + $CH)" 2>/dev/null)
    printf '%s' "$CHUNK" >> /tmp/deskew-out.b64
  done
  python3 -c "
import base64
s = open('/tmp/deskew-out.b64').read().strip().strip('\"')
open('/tmp/deskew-out.pdf', 'wb').write(base64.b64decode(s))
"
  SZ=$(stat -c%s /tmp/deskew-out.pdf 2>/dev/null || echo 0)
  if [ "$SZ" -gt 1000 ]; then
    ok "C2 bytes transferred + decoded (${SZ}B of ${LEN})"
    if python3 scripts/verify_deskew_burn.py /tmp/deskew-out.pdf scripts/fixtures/deskew-manifest.json; then
      ok "C3 arbiter: control + deskewed pages aligned; pre-fix positions excluded"
    else
      bad "C3 arbiter failed (see output above)"
    fi
  else
    bad "C2 b64 transfer/decode failed (${SZ}B, expected ~$BLEN b64 chars)"
  fi
else
  bad "C1 no searchable bytes on window.__lastSearchableBytes (len=$LEN)"
fi

echo "=== D: page/console health ==="
PE=$($AB errors 2>/dev/null | grep -c "Error" || true)
CE=$($AB console 2>/dev/null | grep -ci "error" || true)
echo "  page-errors: $PE | console-error-lines: $CE"
[ "$PE" = "0" ] && ok "D1 zero page errors" || bad "D1 page errors present"

$AB close >/dev/null 2>&1
echo "=============================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ]
