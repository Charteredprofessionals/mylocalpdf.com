#!/bin/bash
# Task 95 E2E — font heal through the REAL app save path.
# Journey = the user's own: open the broken SWACHH authority letter (Acrobat:
# "Cannot extract the embedded font 'Carlito-Bold'"), export through
# debugExportFull (identical pipeline to the Save-PDF button incl. the export
# worker), then validate the downloaded bytes with the fontTools validator.
# The input PDF is copied to public/ for same-origin fetch and removed at exit.
set -u
cd /home/z/my-project
AB="agent-browser --session task95"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }

cleanup() { rm -f public/user-swachh-broken.pdf; }
trap cleanup EXIT

cp "upload/SWACCH BIOSOLUTIONS-searchable-edited-edited.pdf" "public/user-swachh-broken.pdf"

$AB close >/dev/null 2>&1
$AB set viewport 1280 900 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
$AB errors --clear >/dev/null 2>&1

ev() { $AB eval "$1"; }

ev "(async () => {
  const res = await fetch('/user-swachh-broken.pdf');
  const file = new File([await res.arrayBuffer()], 'SWACCH BIOSOLUTIONS-searchable-edited-edited.pdf', { type: 'application/pdf' });
  await window.__pdfedit.store.openFile(file);
  return 'opened';
})()" >/dev/null
$AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null
sleep 1.0

# E1: document is open with its broken embedded font
PAGES=$(ev "(() => { const s = window.__pdfedit.store.getSnapshot(); return JSON.stringify({n: s.pages.length, name: s.fileName}); })()")
CLEAN=$(echo "$PAGES" | tr -d '\\')
if echo "$CLEAN" | grep -q '"n":1' && echo "$CLEAN" | grep -q 'SWACCH'; then ok "E1 broken authority letter opened (1 page)"; else bad "E1 open state: $PAGES"; fi

# E2: export through the REAL pipeline (worker) — stash b64 on window, pull in
# chunks streamed to a file (a single 416 KB argv would exceed MAX_ARG_STRLEN)
ev "(async () => { const r = await window.__pdfedit.debugExportFull(); window.__task95b64 = r.b64; return r.b64.length; })()" >/dev/null
LEN=$(ev "(() => window.__task95b64.length)()" | tail -1 | tr -d '"')
rm -f /tmp/task95.b64
OFF=0
while [ "$OFF" -lt "$LEN" ]; do
  CHUNK=$(ev "(() => window.__task95b64.slice($OFF, $((OFF + 50000))))()" | tail -1 | tr -d '"')
  printf '%s' "$CHUNK" >> /tmp/task95.b64
  OFF=$((OFF + 50000))
done
[ "$LEN" -gt 1000 ] && ok "E2 export produced base64 payload ($LEN chars)" || bad "E2 export b64 missing (len=$LEN)"
[ "$(wc -c < /tmp/task95.b64)" -ge "$LEN" ] && ok "E2b streamed full payload ($(wc -c < /tmp/task95.b64)/$LEN)" || bad "E2b payload short ($(wc -c < /tmp/task95.b64)/$LEN)"
python3 -c "import base64; data = base64.b64decode(open('/tmp/task95.b64').read()); open('/tmp/e2e-healed.pdf','wb').write(data); print('decoded', len(data), 'bytes')" && ok "E2c decoded to /tmp/e2e-healed.pdf" || bad "E2c decode failed"

# E3: output parses as PDF and differs from the (broken) input
[ "$(head -c 5 /tmp/e2e-healed.pdf)" = "%PDF-" ] && ok "E3 output is a real PDF" || bad "E3 not a PDF"

# E4/E5: the fontTools validator — font tables + checksums + qpdf
if python3 scripts/validate_healed_fonts.py /tmp/e2e-healed.pdf > /tmp/e2e-healed.log 2>&1; then
  ok "E4 fontTools validation of app-path output (V1-V5) all green"
  grep -E "PASS|FAIL" /tmp/e2e-healed.log | sed 's/^/    /'
else
  bad "E4 fontTools validation failed"
  grep -E "PASS|FAIL" /tmp/e2e-healed.log | sed 's/^/    /'
fi

# E6: healed output differs structurally from the broken input (cmap present now)
if python3 scripts/diff_font_tables.py "upload/SWACCH BIOSOLUTIONS-searchable-edited-edited.pdf" /tmp/e2e-healed.pdf > /tmp/e2e-diff.log 2>&1; then
  ok "E6 input broken (no cmap/post/name) → output healed (tables added)"
  sed 's/^/    /' /tmp/e2e-diff.log
else
  bad "E6 table delta wrong"
  sed 's/^/    /' /tmp/e2e-diff.log
fi

echo "----------------------------------------"
echo "RESULT: $PASS PASS / $FAIL FAIL"
exit $([ "$FAIL" = "0" ] && echo 0 || echo 1)
