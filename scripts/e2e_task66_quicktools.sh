#!/bin/bash
# Task 66 E2E — Quick Tools expansion + NO-REPEATS policy (v3.18.0):
#   A. Grid structure: exactly 13 cards in .quick-tools (DSC card added v3.21.0), all labels unique.
#   B. Hero/grid dedup: "Image → PDF" and "Create Blank" appear in the hero
#      buttons but NEVER as grid cards; "Open" likewise hero-only.
#   C. Headless path: clicking "Merge PDFs" opens the quickmerge modal.
#   D. Picker wiring: clicking a document-bound card ("Organize Pages") sets
#      pendingModal AND triggers the shared PDF picker input.
#   E. Document-bound path for EVERY new tool: openFileThen(fixture, modal)
#      lands in the editor with the tool modal open (reorganizer, textextract,
#      headerfooter, bates, signature, preflight) — each modal id asserted in
#      the snapshot and a [role=dialog] present (WCAG Task 40 pattern).
#   F. Zero page errors.
set -u
AB="agent-browser --session task66"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
ev() { $AB eval "$1"; }
# agent-browser eval prints strings QUOTED ("quickmerge") — strip wrapping quotes
sq() { sed 's/^"//; s/"$//'; }

cd /home/z/my-project

# ---- dev server (start if not up) ----
if ! curl -s -o /dev/null http://localhost:3000; then
  echo "starting dev server..."
  nohup npm run dev >/tmp/task66-dev.log 2>&1 &
  for i in $(seq 1 120); do curl -s -o /dev/null http://localhost:3000 && break; sleep 1; done
fi
curl -s -o /dev/null http://localhost:3000 || { echo "dev server failed"; exit 1; }

# ---- fixture: small 3-page PDF (generated once, reused) ----
if [ ! -f public/task66-fixture.pdf ]; then
  python3 - <<'PYEOF'
from pypdf import PdfWriter
w = PdfWriter()
for i in range(3):
    w.add_blank_page(width=612, height=792)
with open('public/task66-fixture.pdf', 'wb') as f:
    w.write(f)
print('fixture written')
PYEOF
fi

$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB wait --fn "!!window.__pdfedit" >/dev/null
$AB errors --clear >/dev/null 2>&1

# ---- A: grid structure — 13 cards (DSC card added v3.21.0), unique labels ----
N=$(ev "document.querySelectorAll('.quick-tools .welcome-card').length" | tail -1)
[ "$N" = "13" ] && ok "A1 grid has exactly 13 cards (got $N)" || bad "A1 grid card count = $N, want 13"

LABELS=$(ev "JSON.stringify(Array.from(document.querySelectorAll('.quick-tools .welcome-card b')).map(e => e.textContent))")
A2=$(python3 - "$LABELS" <<'PYEOF'
import json, sys
try:
    labels = json.loads(json.loads(sys.argv[1]))
except Exception:
    labels = []
expected = {"Merge PDFs","Split PDF","Organize Pages","Compress","Extract Text","PDF → Images",
            "Header & Footer","Bates Numbers","Watermark","Signature","Digital Signature","Protect PDF","Check PDF/A"}
ok = len(labels) == 13 and len(set(labels)) == 13 and not (expected - set(labels))
print("OK" if ok else f"BAD uniq={len(set(labels))}/{len(labels)} missing={expected - set(labels)}")
PYEOF
)
[ "$A2" = "OK" ] && ok "A2 labels unique + all 13 expected tools present" || bad "A2 labels check: $A2"

# ---- B: hero/grid dedup ----
DUP=$(ev "
(() => {
  const gridLabels = Array.from(document.querySelectorAll('.quick-tools .welcome-card b')).map(e => e.textContent);
  const heroLabels = Array.from(document.querySelectorAll('.welcome-dropzone button')).map(e => e.textContent.trim());
  const heroOwned = ['Open','Create Blank','Image \u2192 PDF'];
  const repeats = heroOwned.filter(h => gridLabels.includes(h));
  const heroHasAll = heroOwned.every(h => heroLabels.some(t => t.includes(h)));
  return JSON.stringify({repeats, heroHasAll});
})()")
B1=$(python3 - "$DUP" <<'PYEOF'
import json, sys
s = sys.argv[1].strip()
try:
    d = json.loads(json.loads(s))  # eval may wrap the JSON in quotes
except Exception:
    d = {"repeats": ["?"], "heroHasAll": False}
print("OK" if (d["repeats"] == [] and d["heroHasAll"]) else f"BAD {d}")
PYEOF
)
[ "$B1" = "OK" ] && ok "B1 no grid card repeats a hero action; hero owns all three" || { bad "B1 hero/grid repeat check: $B1"; }

# ---- C: headless path — Merge PDFs opens quickmerge ----
ev "document.querySelectorAll('.quick-tools .welcome-card')[0].click()" >/dev/null
sleep 0.6
ev "window.__pdfedit.store.getSnapshot().modal" | sq > /tmp/task66-c1
M=$(cat /tmp/task66-c1)
[ "$M" = "quickmerge" ] && ok "C1 Merge PDFs card opens quickmerge modal" || bad "C1 modal=$M want quickmerge"
D=$(ev "!!document.querySelector('[role=\"dialog\"]')" | tail -1)
[ "$D" = "true" ] && ok "C2 quickmerge renders a [role=dialog]" || bad "C2 no dialog"
ev "window.__pdfedit.store.closeModal()" >/dev/null
sleep 0.3

# ---- D: FULL card flow — click card → shared picker receives a file →
#         editor loads with the promised modal. pickFor() keeps the modal in
#         local component state (store.pendingModal is only set once a file is
#         chosen), so the real proof is an in-page synthetic file pick on the
#         shared input (DataTransfer), exactly what the OS picker would do. ----
ev "window.__qtPickerFired = 0; const p = document.querySelector('input[accept=\"application/pdf,.pdf\"]'); p.addEventListener('click', () => window.__qtPickerFired++)" >/dev/null
ev "Array.from(document.querySelectorAll('.quick-tools .welcome-card')).find(c => c.textContent.includes('Organize Pages')).click()" >/dev/null
sleep 0.5
F=$(ev "window.__qtPickerFired" | tail -1)
[ "$F" -ge 1 ] 2>/dev/null && ok "D1 Organize Pages card triggered the shared PDF picker" || bad "D1 picker fired=$F"
R=$(ev "
  (async () => {
    const buf = await fetch('/task66-fixture.pdf').then(r => r.arrayBuffer());
    const file = new File([buf], 'task66-card-flow.pdf', { type: 'application/pdf' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector('input[accept=\"application/pdf,.pdf\"]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'picked';
  })()")
sleep 3.5
M=$(ev "window.__pdfedit.store.getSnapshot().modal" | sq)
L=$(ev "window.__pdfedit.store.getSnapshot().docLoaded" | sq)
D=$(ev "!!document.querySelector('[role=\"dialog\"]')" | sq)
FN=$(ev "window.__pdfedit.store.getSnapshot().fileName" | sq)
if [ "$M" = "reorganizer" ] && [ "$L" = "true" ] && [ "$D" = "true" ] && [ "$FN" = "task66-card-flow.pdf" ]; then
  ok "D2 card → picker → change flow lands in editor with Organize modal"
else
  bad "D2 card flow modal=$M docLoaded=$L dialog=$D file=$FN"
fi
ev "window.__pdfedit.store.closeModal()" >/dev/null
sleep 0.3

# ---- E: document-bound path for every new tool ----
for pair in "reorganizer:Organize" "textextract:ExtractText" "headerfooter:HeaderFooter" "bates:Bates" "signature:Signature" "preflight:Preflight"; do
  MID="${pair%%:*}"; TAG="${pair##*:}"
  R=$(ev "
    (async () => {
      const buf = await fetch('/task66-fixture.pdf').then(r => r.arrayBuffer());
      const file = new File([buf], 'task66-fixture.pdf', { type: 'application/pdf' });
      window.__pdfedit.store.openFileThen(file, '$MID');
      return 'dispatched';
    })()")
  sleep 3
  M=$(ev "window.__pdfedit.store.getSnapshot().modal" | sq)
  L=$(ev "window.__pdfedit.store.getSnapshot().docLoaded" | sq)
  D=$(ev "!!document.querySelector('[role=\"dialog\"]')" | sq)
  if [ "$M" = "$MID" ] && [ "$L" = "true" ] && [ "$D" = "true" ]; then
    ok "E $TAG ($MID) opens after document load"
  else
    bad "E $TAG modal=$M docLoaded=$L dialog=$D"
  fi
  ev "window.__pdfedit.store.closeModal()" >/dev/null
  sleep 0.3
done

# ---- F: zero page errors (agent-browser prints NOTHING when clean) ----
EOUT=$($AB errors 2>/dev/null)
[ -z "$EOUT" ] && ok "F zero page errors" || bad "F page errors: $EOUT"

echo "----"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "TASK66_E2E_OK" || echo "TASK66_E2E_FAILED"
$AB close >/dev/null 2>&1
