#!/bin/bash
# Phase 1: boot → open scan fixture → confirm scan notice → kick REAL engine → poll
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

$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
sleep 3
$AB reload >/dev/null   # HMR settle
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null; $AB console --clear >/dev/null

echo "--- open scan fixture ---"
ev "(async () => { const res = await fetch('/pivot-scan-fixture.pdf'); const file = new File([await res.arrayBuffer()], 'pivot-scan.pdf', { type: 'application/pdf' }); await window.__pdfedit.store.openFile(file); return 'opened'; })()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.5
PAGES=$(evj "window.__pdfedit.store.getSnapshot().pages.length")
MODAL=$(evj "window.__pdfedit.store.getSnapshot().modal")
echo "pages=$PAGES scanNotice=$MODAL (expect 5 + scanned)"
$AB find text "Got it" click >/dev/null 2>&1; sleep 0.6

echo "--- kick REAL engine: debugAdvancedOcr('all') ---"
ev "(() => { window.__ocrState='running'; window.__ocrResult=null; window.__pdfedit.debugAdvancedOcr('all','eng').then(r=>{window.__ocrResult=JSON.stringify(r);window.__ocrState='done';}).catch(e=>{window.__ocrResult='ERR '+(e&&e.message||e);window.__ocrState='done';}); return 'kicked'; })()" >/dev/null

START=$(date +%s)
STATE=""
for i in $(seq 1 40); do
  sleep 10
  STATE=$(evj "window.__ocrState || ''" 2>/dev/null || echo '')
  EL=$(( $(date +%s) - START ))
  if [ "$STATE" = "done" ]; then echo "OCR done after ${EL}s"; break; fi
  if [ $((i % 3)) = 0 ]; then echo "  ...${EL}s state=${STATE:-<no-answer>}"; fi
done
RESULT=$(evj "window.__ocrResult || 'none'")
echo "OCR_RESULT=$RESULT" | tee "$SCRATCH/ocr_stats.json"
