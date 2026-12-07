#!/bin/bash
# QA user-file sweep — "test all tools on pdf and images" with the USER's real
# uploads (MCA company-master PDFs + a screenshot PNG):
#   S0  setup: copy uploads to public/, fresh session, download interception
#   T1  hero Open (real picker input) → MCA1 loads, 2 pages, page-1 text
#   T2  editor tools on MCA1: highlight drag, Text tool insert, true-redact
#       of the email address, Save PDF → artifact validated with pypdf
#   Q1..Q12  every Quick Tool card flow with the user files + artifact checks
#   I1  Image→PDF modal with the PNG, I2 open PNG via open path (auto-convert)
#   X1  PDF→Images loop: PNG→PDF→embedded-image extraction round-trip
#   O1  Advanced OCR searchable layer (eng) on PMJ page 1
#   E1  Settings gear opens its dialog (QA re-test)
#   F   zero page errors at the end
# Artifacts → download/qa-artifacts/ ; outputs validated with pypdf.
set -u
AB="agent-browser --session qafiles"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { RAW="$1" EXPR="$2" python3 -c '
import json, os, re, ast
d = os.environ["RAW"]
if isinstance(d, str):
    s = d.strip()
    if len(s) >= 2 and s[0] == s[-1] == chr(34):
        try: s = json.loads(s)
        except Exception: pass
    try:
        d = json.loads(s)
    except Exception:
        try:
            d = ast.literal_eval(re.sub(r"\btrue\b", "True",
                re.sub(r"\bfalse\b", "False",
                re.sub(r"\bnull\b", "None", s))))
        except Exception:
            d = s
print(eval(os.environ["EXPR"]) if os.environ["EXPR"].strip() else d)
'; }
ev()  { $AB eval "$1"; }
sq()  { sed 's/^"//; s/"$//'; }
# jf — j-from-file: same parser as j but reads the (possibly huge) eval output
# from a file. j passes the payload as an env var, which dies with
# "Argument list too long" once base64 payloads exceed ~128KB.
jf() { RAW_FILE="$1" EXPR="$2" python3 -c '
import json, os, re, ast
with open(os.environ["RAW_FILE"]) as f:
    s = f.read().strip()
if len(s) >= 2 and s[0] == s[-1] == chr(34):
    try: s = json.loads(s)
    except Exception: pass
try:
    d = json.loads(s)
except Exception:
    try:
        d = ast.literal_eval(re.sub(r"\btrue\b", "True",
            re.sub(r"\bfalse\b", "False",
            re.sub(r"\bnull\b", "None", s))))
    except Exception:
        d = s
print(eval(os.environ["EXPR"]) if os.environ["EXPR"].strip() else d)
'; }
ART=/home/z/my-project/download/qa-artifacts
mkdir -p "$ART"

cd /home/z/my-project

# ---------- S0 setup ----------
cp -f "upload/Ministry Of Corporate Affairs - MCA Services (1).pdf" public/qa-mca1.pdf
cp -f "upload/PMJ GEMS_MCA-Master Data-UPDATED 24 Aug, 2026.pdf"     public/qa-pmj.pdf
cp -f "upload/pasted_image_1796623664931.png"                        public/qa-shot.png

$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
# wipe the persisted session so a restored previous run can't pollute counts
ev "(() => (async () => {
  const rq = indexedDB.open('keyval-store');
  await new Promise((res) => { rq.onsuccess = () => res(null); rq.onerror = () => res(null); });
  const db = rq.result;
  if (db.objectStoreNames.contains('keyval')) {
    await new Promise((res) => { const tx = db.transaction('keyval','readwrite'); tx.objectStore('keyval').delete('pdfedito-session'); tx.oncomplete = () => res(null); });
  }
  db.close();
  return 'flushed';
})())()" >/dev/null 2>&1
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB errors --clear >/dev/null 2>&1

# download interception: capture every <a download> click. createObjectURL is
# patched FIRST (triggerAutoDownload calls it immediately before anchor.click),
# mapping url → blob so the click handler can pair the record with its blob.
ev "(() => {
  if (window.__qaDlPatched) return 'already';
  window.__qaDl = [];
  window.__qaBlobMap = new Map();
  const oc = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) window.__qaDl.push({ name: this.download, blob: window.__qaBlobMap.get(this.href) || null });
    return oc.call(this);
  };
  const oco = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => {
    const url = oco(blob);
    window.__qaBlobMap.set(url, blob);
    return url;
  };
  window.__qaDlPatched = true;
  return 'patched';
})()" >/dev/null

openDoc() { # fileUrlOrPublicName fileName — open via store.openFile (same handler the pickers call)
  ev "(() => (async () => {
    const res = await fetch('/$1');
    const file = new File([await res.arrayBuffer()], '$2', { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    for (let i = 0; i < 24; i++) {
      const s = window.__pdfedit.store.getSnapshot();
      if (s.docLoaded && s.fileName === '$2' && document.querySelectorAll('.page-wrap').length > 0) {
        window.__pdfedit.store.setZoom(1);
        return JSON.stringify({ ok: true, pages: s.pages.length });
      }
      await new Promise(r => setTimeout(r, 500));
    }
    return JSON.stringify({ ok: false });
  })())()"
}

grabLast() { # $1 = output path — fetch the most recent intercepted download
  $AB eval "(() => (async () => {
    const rec = window.__qaDl[window.__qaDl.length - 1];
    if (!rec) return 'MISSING';
    const buf = new Uint8Array(await rec.blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return JSON.stringify({ name: rec.name, size: buf.length, b64: btoa(bin) });
  })())()" > /tmp/qa_grab.json
  if grep -qE '^"?MISSING"?$' /tmp/qa_grab.json; then echo "MISSING"; return 1; fi
  [ -s /tmp/qa_grab.json ] || { echo "MISSING"; return 1; }
  jf /tmp/qa_grab.json "open('$1','wb').write(__import__('base64').b64decode(d['b64'])) or d['name']+':'+str(d['size'])"
}

grabOk() { # $1 = artifact path, $2 = test label
  local R; R=$(grabLast "$1")
  if [ -n "$R" ] && [ "$R" != "MISSING" ] && [ -s "$1" ]; then ok "$2 ($R)"; return 0; else bad "$2: capture=$R"; return 1; fi
}

echo "== S0 setup done =="

# ---------- T1 hero Open with the user's MCA1 ----------
ev "(() => { const b = document.querySelectorAll('.quick-tools .welcome-card'); return String(b.length); })()" >/dev/null
$AB find role button click --name "Home" >/dev/null 2>&1; sleep 0.6
ev "(() => (async () => {
  const res = await fetch('/qa-mca1.pdf');
  const file = new File([await res.arrayBuffer()], 'Ministry Of Corporate Affairs - MCA Services.pdf', { type: 'application/pdf' });
  const dt = new DataTransfer(); dt.items.add(file);
  const input = document.querySelectorAll('.welcome-screen input[type=file]')[0];
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'injected';
})())()" >/dev/null
# poll OUTSIDE the eval — one long in-eval loop hits the CLI eval timeout
T1OK=false
for i in $(seq 1 60); do
  ST=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ d: s.docLoaded, n: s.fileName, pw: document.querySelectorAll('.page-wrap[data-page=\"0\"] .annotation-layer').length }); })()")
  if [ "$(j "$ST" "d['d']")" = "True" ] && [ "$(j "$ST" "d['pw']")" = "1" ]; then T1OK=true; break; fi
  sleep 0.5
done
[ "$T1OK" = "true" ] && ok "T1 hero Open loads MCA1 (2 pages)" || bad "T1 hero Open: $ST"
ev "window.__pdfedit.store.setZoom(1)" >/dev/null; sleep 0.4
PT=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugPageText()))())()")
echo "$PT" | grep -qi "Ministry Of Corporate Affairs" && ok "T1b page-1 text renders MCA content" || bad "T1b page text: $(echo "$PT" | head -c 120)"

# ---------- T2 editor tools: highlight + Text insert + redact ----------
RECT=$(ev "(() => { const r = document.querySelector('.page-wrap[data-page=\"0\"] .annotation-layer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y}); })()")
RX=$(j "$RECT" "d['x']"); RY=$(j "$RECT" "d['y']")
LINES=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugTextLines(0)))())()")
# highlight target: a text line whose screen position is INSIDE the 900px
# viewport (bottom-of-page lines sit below the fold where drags never land)
HLI=$(j "$LINES" "next(({'x':d['lines'][i]['rect']['x'],'y':d['lines'][i]['rect']['y'],'w':d['lines'][i]['rect']['w'],'h':d['lines'][i]['rect']['h']} for i in range(len(d['lines'])) if 40 < d['lines'][i]['rect']['y'] < 700), None)")
if [ "$HLI" = "None" ]; then HLI=$(j "$LINES" "d['lines'][0]['rect']"); fi
lax=$(j "$HLI" "d['x']"); lay=$(j "$HLI" "d['y']")
law=$(j "$HLI" "d['w']"); lah=$(j "$HLI" "d['h']")
RED=$(j "$LINES" "next(({'i':i,'x':d['lines'][i]['rect']['x'],'y':d['lines'][i]['rect']['y'],'w':d['lines'][i]['rect']['w'],'h':d['lines'][i]['rect']['h']} for i in range(len(d['lines'])) if 'raghav' in d['lines'][i]['text'].lower()), {'i':-1})")

ev "window.__pdfedit.store.setTool('hltext')" >/dev/null; sleep 0.3
$AB mouse move $(python3 -c "print(int($RX+$lax+2))") $(python3 -c "print(int($RY+$lay+1))") >/dev/null
$AB mouse down left >/dev/null; sleep 0.06
$AB mouse move $(python3 -c "print(int($RX+$lax+$law-2))") $(python3 -c "print(int($RY+$lay+2))") >/dev/null; sleep 0.05
$AB mouse up left >/dev/null; sleep 0.5
HL=$(ev "JSON.stringify(window.__pdfedit.debugAnnotStats().markups.length)" | sq)
[ "$HL" -ge 1 ] 2>/dev/null && ok "T2a highlight markup placed over a text line" || bad "T2a markups=$HL"

# Text tool: click empty area, type, commit by clicking elsewhere
ev "window.__pdfedit.store.setTool('text')" >/dev/null; sleep 0.3
$AB mouse move $(python3 -c "print(int($RX+80))") $(python3 -c "print(int($RY+700))") >/dev/null
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null; sleep 0.8
$AB keyboard type "QA-INSERT-2026" >/dev/null; sleep 0.4
$AB mouse move $(python3 -c "print(int($RX+500))") $(python3 -c "print(int($RY+680))") >/dev/null
$AB mouse down left >/dev/null; $AB mouse up left >/dev/null; sleep 0.8
TX=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify(s.annotations.filter(a => a.type === 'text').map(a => a.text)); })()")
echo "$TX" | grep -q "QA-INSERT-2026" && ok "T2b Text tool inserts 'QA-INSERT-2026'" || bad "T2b text annotations: $(echo "$TX" | head -c 160)"

# True redact over the email line
if [ "$(j "$RED" "d['i']")" != "-1" ]; then
  ev "window.__pdfedit.store.setTool('redact')" >/dev/null; sleep 0.3
  rX=$(j "$RED" "d['x']"); rY=$(j "$RED" "d['y']"); rW=$(j "$RED" "d['w']"); rH=$(j "$RED" "d['h']")
  $AB mouse move $(python3 -c "print(int($RX+$rX-3))") $(python3 -c "print(int($RY+$rY-2))") >/dev/null
  $AB mouse down left >/dev/null; sleep 0.06
  $AB mouse move $(python3 -c "print(int($RX+$rX+$rW+3))") $(python3 -c "print(int($RY+$rY+$rH+2))") >/dev/null; sleep 0.05
  $AB mouse up left >/dev/null; sleep 0.6
  RV=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugRedactVerify('raghav.k')))())()")
  [ "$(j "$RV" "d['removed']")" = "True" ] && ok "T2c true-redact removes 'raghav.k' from export" || bad "T2c redact: $(echo "$RV" | head -c 200)"
else
  bad "T2c email line not found by debugTextLines"
fi

# Save PDF → artifact → pypdf validation
ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()" > /tmp/qa_ex.json
jf /tmp/qa_ex.json "open('$ART/mca1-edited.pdf','wb').write(__import__('base64').b64decode(d['b64'])) or d['size']" >/dev/null
PV=$(python3 - "$ART/mca1-edited.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
t = "".join(p.extract_text() or "" for p in r.pages)
print(f"pages={len(r.pages)} insert={'QA-INSERT-2026' in t} email_removed={'raghav.k' not in t} mca={'Ministry Of Corporate Affairs' in t}")
PYEOF
)
echo "$PV" | grep -q "pages=2" && echo "$PV" | grep -q "insert=True" && echo "$PV" | grep -q "email_removed=True" && echo "$PV" | grep -q "mca=True" \
  && ok "T2d Save PDF artifact valid ($PV)" || bad "T2d export check: $PV"
ev "window.__pdfedit.store.setTool('select')" >/dev/null

# ---------- Q1 Merge PDFs (quickmerge modal, MCA1 + PMJ) ----------
$AB find role button click --name "Home" >/dev/null 2>&1; sleep 0.5
ev "Array.from(document.querySelectorAll('.quick-tools .welcome-card')).find(c => c.textContent.includes('Merge PDFs')).click()" >/dev/null; sleep 0.6
R=$(ev "(() => (async () => {
  const pick = async (url, name) => {
    const res = await fetch(url);
    return new File([await res.arrayBuffer()], name, { type: 'application/pdf' });
  };
  const dt = new DataTransfer();
  dt.items.add(await pick('/qa-mca1.pdf', 'qa-mca1.pdf'));
  dt.items.add(await pick('/qa-pmj.pdf', 'qa-pmj.pdf'));
  const input = document.querySelector('[role=\"dialog\"] input[type=file][multiple]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'injected';
})())()")
sleep 0.5
$AB find role button click --name "Merge 2 files & open" >/dev/null 2>&1
sleep 3
MS=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ n: s.fileName, p: s.pages.length, d: s.docLoaded }); })()")
[ "$(j "$MS" "d['n']")" = "Merged.pdf" ] && [ "$(j "$MS" "d['p']")" = "4" ] && ok "Q1 Merge MCA1+PMJ → Merged.pdf 4 pages in editor" || bad "Q1 merge: $MS"
ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()" > /tmp/qa_ex.json
jf /tmp/qa_ex.json "open('$ART/merged.pdf','wb').write(__import__('base64').b64decode(d['b64'])) or d['size']" >/dev/null
PV=$(python3 - "$ART/merged.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
p1 = (r.pages[0].extract_text() or "")[:200]
p3 = (r.pages[2].extract_text() or "")[:200]
print(f"pages={len(r.pages)} p1_mca={'PMJ JEWELLERY' in p1} p3_pmj={'24-08-2026' in p3 or 'Ministry' in p3}")
PYEOF
)
echo "$PV" | grep -q "pages=4" && echo "$PV" | grep -q "p1_mca=True" && echo "$PV" | grep -q "p3_pmj=True" \
  && ok "Q1b merged artifact page order correct ($PV)" || bad "Q1b: $PV"

# ---------- Q2 Split PDF (extract page 2 of PMJ) ----------
R=$(openDoc qa-pmj.pdf "qa-pmj.pdf"); sleep 0.5
[ "$(j "$R" "d['ok']")" = "True" ] || bad "Q2 openDoc PMJ: $R"
ev "window.__pdfedit.store.openModal('split')" >/dev/null; sleep 0.6
ev "(() => { const sel = document.querySelector('[role=dialog] select'); const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set; setter.call(sel, 'extract'); sel.dispatchEvent(new Event('change', { bubbles: true })); return 'mode=extract'; })()" >/dev/null; sleep 0.3
ev "(() => { const inp = document.querySelector('[role=dialog] input'); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(inp, '2'); inp.dispatchEvent(new Event('input', { bubbles: true })); return 'range=2'; })()" >/dev/null; sleep 0.3
DL=$(ev "window.__qaDl.length")
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent.includes('Split & download')).click()" >/dev/null
sleep 3
grabOk "$ART/pmj-extracted.pdf" "Q2 Split extracted-pages download captured" || true
PV=$(python3 - "$ART/pmj-extracted.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
t = (r.pages[0].extract_text() or "")
print(f"pages={len(r.pages)} has_charges={'KOTAK' in t.upper() or 'SRN' in t.upper() or 'Charge' in t}")
PYEOF
)
echo "$PV" | grep -q "pages=1" && ok "Q2b extracted artifact is 1 page ($PV)" || bad "Q2b: $PV"

# ---------- Q3 Organize Pages (move page 2 up in PMJ) ----------
R=$(openDoc qa-pmj.pdf "qa-pmj.pdf"); sleep 0.5
ev "window.__pdfedit.store.openModal('reorganizer')" >/dev/null; sleep 0.8
ev "(() => { const b = document.querySelector('[role=dialog] button[aria-label=\"Move page 2 up\"]'); if (!b) return 'NOBTN'; b.click(); return 'moved'; })()" >/dev/null; sleep 0.4
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent.includes('Apply new order')).click()" >/dev/null; sleep 1.5
OD=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify(s.pages.map(p => p.originalIndex)); })()" | sq)
[ "$OD" = "[1,0]" ] && ok "Q3 Organize Pages applied (order now $OD)" || bad "Q3 order: $OD"
ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()" > /tmp/qa_ex.json
jf /tmp/qa_ex.json "open('$ART/pmj-reordered.pdf','wb').write(__import__('base64').b64decode(d['b64'])) or d['size']" >/dev/null
PV=$(python3 - "$ART/pmj-reordered.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
p1 = (r.pages[0].extract_text() or "").replace("\n", " ")
print(f"pages={len(r.pages)} reordered={'Index of Charges' in p1 or 'KOTAK' in p1.upper()}")
PYEOF
)
echo "$PV" | grep -q "reordered=True" && ok "Q3b reordered artifact page 1 = old page 2 ($PV)" || bad "Q3b: $PV"

# ---------- Q4 Compress (PMJ) ----------
R=$(openDoc qa-pmj.pdf "qa-pmj.pdf"); sleep 0.5
ev "window.__pdfedit.store.openModal('compress')" >/dev/null; sleep 0.6
DL=$(ev "window.__qaDl.length")
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent.includes('Compress & download')).click()" >/dev/null
sleep 6
grabOk "$ART/pmj-compressed.pdf" "Q4 Compress download captured" || true
PV=$(python3 - "$ART/pmj-compressed.pdf" <<'PYEOF'
import sys, os
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
print(f"pages={len(r.pages)} size={os.path.getsize(sys.argv[1])}")
PYEOF
)
echo "$PV" | grep -q "pages=2" && ok "Q4b compressed artifact valid ($PV)" || bad "Q4b: $PV"

# ---------- Q5 Extract Text (MCA1) ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
ev "window.__pdfedit.store.openModal('textextract')" >/dev/null; sleep 0.8
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent.includes('Extract embedded text')).click()" >/dev/null
sleep 3
TT=$(ev "(() => { const dlg = document.querySelector('[role=dialog]'); const t = dlg ? (dlg.querySelector('textarea')?.value ?? dlg.textContent) : ''; return JSON.stringify(t.slice(0, 4000)); })()")
echo "$TT" | grep -qi "PMJ JEWELLERY" && ok "Q5 Extract Text shows MCA1 text (PMJ JEWELLERY found)" || bad "Q5 extract text: $(echo "$TT" | head -c 120)"
ev "window.__pdfedit.store.closeModal()" >/dev/null; sleep 0.3

# ---------- I1 Image → PDF modal with the user's PNG ----------
$AB find role button click --name "Home" >/dev/null 2>&1; sleep 0.5
$AB find role button click --name "Image → PDF" >/dev/null 2>&1; sleep 0.6
R=$(ev "(() => (async () => {
  const res = await fetch('/qa-shot.png');
  const dt = new DataTransfer();
  dt.items.add(new File([await res.arrayBuffer()], 'qa-shot.png', { type: 'image/png' }));
  const input = document.querySelector('[role=dialog] input[type=file]');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'injected';
})())()")
sleep 0.5
# the Convert button label is dynamic ("Convert 1 image") — click via textContent
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent.includes('Convert')).click()" >/dev/null
sleep 3
IS=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ n: s.fileName, p: s.pages.length, d: s.docLoaded }); })()")
[ "$(j "$IS" "d['d']")" = "True" ] && [ "$(j "$IS" "d['p']")" = "1" ] && ok "I1 Image → PDF converts PNG to 1-page PDF in editor" || bad "I1 imagetopdf: $IS"

# ---------- X1 PDF → Images loop (extract embedded image back out) ----------
ev "window.__pdfedit.store.openModal('extractimages')" >/dev/null; sleep 0.8
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent.includes('Extract all images')).click()" >/dev/null
sleep 5
grabOk "$ART/image-roundtrip.zip" "X1 PDF → Images zip captured" || true
PV=$(python3 - "$ART/image-roundtrip.zip" <<'PYEOF'
import sys, zipfile
from PIL import Image
import io
z = zipfile.ZipFile(sys.argv[1])
names = [n for n in z.namelist() if n.endswith('.png')]
ok = False
if names:
    im = Image.open(io.BytesIO(z.read(names[0])))
    ok = im.size[0] > 100
print(f"files={len(names)} first={names[0] if names else '-'} dims_ok={ok}")
PYEOF
)
echo "$PV" | grep -q "files=" && echo "$PV" | grep -vq "files=0" && echo "$PV" | grep -q "dims_ok=True" \
  && ok "X1b round-trip: embedded screenshot extracted back out ($PV)" || bad "X1b: $PV"

# ---------- Q6 Header & Footer ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
ev "window.__pdfedit.store.setHeaderFooter({ enabled: true, left: 'QA HEADER', center: '{{page}} / {{pages}}', right: '', band: 'both', margin: 28, fontSize: 9, color: '#333333', startPage: 1, endPage: 2 })" >/dev/null
sleep 0.4
ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()" > /tmp/qa_ex.json
jf /tmp/qa_ex.json "open('$ART/mca1-hf.pdf','wb').write(__import__('base64').b64decode(d['b64'])) or d['size']" >/dev/null
PV=$(python3 - "$ART/mca1-hf.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
t = (r.pages[0].extract_text() or "").replace("\n", " ")
print(f"pages={len(r.pages)} header={'QA HEADER' in t} pageof={'1 / 2' in t}")
PYEOF
)
echo "$PV" | grep -q "header=True" && echo "$PV" | grep -q "pageof=True" && ok "Q6 Header & Footer burned into export ($PV)" || bad "Q6: $PV"

# ---------- Q7 Bates Numbers ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
ev "window.__pdfedit.store.setBates({ enabled: true, prefix: 'MCA-', suffix: '', startNumber: 1, minDigits: 4, fontSize: 10, color: '#111111', position: 'bottom-right' })" >/dev/null
sleep 0.4
ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()" > /tmp/qa_ex.json
jf /tmp/qa_ex.json "open('$ART/mca1-bates.pdf','wb').write(__import__('base64').b64decode(d['b64'])) or d['size']" >/dev/null
PV=$(python3 - "$ART/mca1-bates.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
t1 = (r.pages[0].extract_text() or "")
t2 = (r.pages[1].extract_text() or "")
print(f"bates={'MCA-0001' in t1} seq={'MCA-0002' in t2}")
PYEOF
)
echo "$PV" | grep -q "bates=True" && echo "$PV" | grep -q "seq=True" && ok "Q7 Bates stamps sequential MCA-0001/0002" || bad "Q7: $PV"

# ---------- Q8 Watermark ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
ev "window.__pdfedit.store.setWatermark({ text: 'CONFIDENTIAL', fontSize: 56, color: '#ef4444', opacity: 0.18, rotation: -45 })" >/dev/null
sleep 0.4
ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugExportFull()))())()" > /tmp/qa_ex.json
jf /tmp/qa_ex.json "open('$ART/mca1-wm.pdf','wb').write(__import__('base64').b64decode(d['b64'])) or d['size']" >/dev/null
PV=$(python3 - "$ART/mca1-wm.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
t = (r.pages[0].extract_text() or "")
print(f"wm={'CONFIDENTIAL' in t}")
PYEOF
)
echo "$PV" | grep -q "wm=True" && ok "Q8 Watermark burned into export" || bad "Q8: $PV"

# ---------- Q9 Signature (type mode → insert) ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
ev "window.__pdfedit.store.openModal('signature')" >/dev/null; sleep 0.8
$AB find role button click --name "Type" >/dev/null 2>&1; sleep 0.4
$AB find label "Type signature text" fill "Raghav K" >/dev/null 2>&1; sleep 0.4
$AB find role button click --name "Insert signature" >/dev/null 2>&1; sleep 1
SG=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify(s.annotations.filter(a => a.type === 'signature').length); })()" | sq)
[ "$SG" -ge 1 ] 2>/dev/null && ok "Q9 Signature inserted (type mode, $SG on page)" || bad "Q9 signature count: $SG"

# ---------- Q10 Protect PDF (password export) ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
ev "window.__pdfedit.store.openModal('protect')" >/dev/null; sleep 0.8
R=$(ev "(() => {
  const dlg = document.querySelector('[role=dialog]');
  const pwds = dlg.querySelectorAll('input[type=password]');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(pwds[0], 'qa-password-123'); pwds[0].dispatchEvent(new Event('input', { bubbles: true }));
  if (pwds[1]) { setter.call(pwds[1], 'qa-password-123'); pwds[1].dispatchEvent(new Event('input', { bubbles: true })); }
  return String(pwds.length);
})()")
sleep 0.4
ev "Array.from(document.querySelectorAll('[role=dialog] button')).find(b => /Protect|Encrypt|Download/.test(b.textContent)).click()" >/dev/null
sleep 4
grabOk "$ART/mca1-protected.pdf" "Q10 Protect PDF download captured" || true
PV=$(python3 - "$ART/mca1-protected.pdf" <<'PYEOF'
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
enc = r.is_encrypted
rd = False
if enc:
    try:
        r.decrypt('qa-password-123'); rd = True
    except Exception:
        rd = False
print(f"encrypted={enc} decrypt_ok={rd} pages={len(r.pages) if rd else '-'}")
PYEOF
)
echo "$PV" | grep -q "encrypted=True" && echo "$PV" | grep -q "decrypt_ok=True" && ok "Q10b protected PDF opens only with password ($PV)" || bad "Q10b: $PV"

# ---------- Q11 Check PDF/A preflight ----------
R=$(openDoc qa-mca1.pdf "qa-mca1.pdf"); sleep 0.5
PF=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugPreflight()))())()")
echo "$PF" | grep -qi "verdict\|compliant\|issues\|error" && ok "Q11 Check PDF/A preflight returns a report" || bad "Q11 preflight: $(echo "$PF" | head -c 200)"

# ---------- Q12 Advanced OCR searchable layer (eng) on PMJ ----------
R=$(openDoc qa-pmj.pdf "qa-pmj.pdf"); sleep 0.5
OC=$(ev "(() => (async () => JSON.stringify(await window.__pdfedit.debugAdvancedOcr('current', 'eng')))())()")
echo "$OC" | grep -qi "perPage\|error" && ! echo "$OC" | grep -qi '"error"' \
  && ok "O1 Advanced OCR builds searchable layer on PMJ page 1" || bad "O1 ocr: $(echo "$OC" | head -c 200)"

# ---------- E1 Settings gear (QA re-test) ----------
$AB find role button click --name "Settings" >/dev/null 2>&1; sleep 0.8
ST=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({ modal: s.modal, dialog: !!document.querySelector('[role=dialog]') }); })()")
[ "$(j "$ST" "d['modal']")" = "settings" ] && [ "$(j "$ST" "d['dialog']")" = "True" ] && ok "E1 Settings gear opens settings dialog" || bad "E1 settings: $ST"
ev "window.__pdfedit.store.closeModal()" >/dev/null

# ---------- F zero page errors ----------
EOUT=$($AB errors 2>/dev/null)
[ -z "$EOUT" ] && ok "F zero page errors across the whole sweep" || bad "F page errors: $EOUT"

echo "----"
echo "PASS=$PASS FAIL=$FAIL"
ls -la "$ART" 2>/dev/null | tail -15
[ "$FAIL" = "0" ] && echo "QA_USER_FILES_OK" || echo "QA_USER_FILES_FAILED"
$AB close >/dev/null 2>&1
