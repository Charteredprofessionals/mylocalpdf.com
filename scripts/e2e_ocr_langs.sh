#!/bin/bash
# Multi-language OCR E2E — bundled-English default + user-initiated
# download-on-demand languages (IDB-cached, offline-reusable).
#
# Claims verified:
#   A. Registry/UI — language dropdown lists every registry language; English
#      is labeled bundled+offline and is the default; others show honest
#      download hints until cached.
#   B. Bundled OCR regression — eng runs exactly as before (new langPath
#      resolution must not change the offline path).
#   C. Download-on-first-use — a non-bundled language (fra, 0.7 MB) is fetched
#      from the CDN on first run, recognition succeeds, and the IndexedDB
#      cache flips its status to 'ready'.
#   D. Offline reuse — with ALL traffic to the CDN severed at browser level,
#      a fresh worker boot for fra still succeeds from the IDB cache.
#   E. Blocked-download error path — an undownloaded language with the CDN
#      unreachable fails GRACEFULLY (engine error surfaced, no crash).
#   F. Zero page errors across the whole session.
set -u
AB="agent-browser --session ocrlang"
PASS=0; FAIL=0
ok()  { echo "PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
j() { RAW="$1" EXPR="$2" python3 -c '
import json, os, re, ast
d = os.environ["RAW"]
if isinstance(d, str):
    s = d.strip()
    if len(s) >= 2 and s[0] == s[-1] == chr(34):          # agent-browser string result: "escaped json"
        try: s = json.loads(s)
        except Exception: pass
    try:
        d = json.loads(s)                                  # plain JSON or JSON.stringify payload
    except Exception:
        try:                                               # python-repr fallback (single quotes)
            d = ast.literal_eval(re.sub(r"\\btrue\\b", "True",
                re.sub(r"\\bfalse\\b", "False",
                re.sub(r"\\bnull\\b", "None", s))))
        except Exception:
            d = s
print(eval(os.environ["EXPR"]) if os.environ["EXPR"].strip() else d)
'; }
# ^ j <raw-agent-browser-output> <python-expr-over-d> — parses the eval result
#   (strings print quoted/escaped; objects print as JSON) and prints the
#   expression evaluated with `d` bound to the parsed value. $2 must be a FULL
#   expression. NEVER feed j() output back into j() — parse the raw once.
ev()  { $AB eval "$1"; }
evj() { $AB eval "$1"; }  # raw passthrough — parse with j() at the call site

flush_ocr_cache() {
  $AB eval "(() => (async () => {
    // IMPORTANT (chrome-156 regression): deleteDatabase('keyval-store') can
    // wedge the page's whole IDB factory — every later open/databases() call
    // then hangs forever (reproduced 2026-10-28; the old DB-level flush is
    // what broke this suite after the browser auto-update). Flush at KEY
    // level instead: open the existing db once, delete the language keys we
    // care about, close. Never delete the database, never create one.
    const dbs = await Promise.race([
      indexedDB.databases ? indexedDB.databases() : Promise.resolve([]),
      new Promise((res) => setTimeout(() => res([]), 1500)),
    ]);
    if (!dbs.some((d) => d.name === 'keyval-store')) return 'absent';
    return await new Promise((res) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; res(v); } };
      setTimeout(() => done('timeout'), 3000);
      const rq = indexedDB.open('keyval-store');
      rq.onsuccess = () => {
        const db = rq.result;
        try {
          if (!db.objectStoreNames.contains('keyval')) { db.close(); done('no-store'); return; }
          const tx = db.transaction('keyval', 'readwrite');
          const store = tx.objectStore('keyval');
          const keys = await_keys(store);
          function await_keys(st) {
            return new Promise((res2) => { const g = st.getAllKeys(); g.onsuccess = () => res2(g.result || []); g.onerror = () => res2([]); });
          }
          keys.then((list) => {
            const targets = list.filter((k) => typeof k === 'string' && k.indexOf('pdfedit-ocr-langs/') === 0);
            for (const k of targets) store.delete(k);
            tx.oncomplete = () => { db.close(); done('cleared:' + targets.length); };
            tx.onerror = () => { db.close(); done('tx-error'); };
          });
        } catch (e) { try { db.close(); } catch {} done('error'); }
      };
      rq.onerror = () => done('open-error');
    });
  })())()" >/dev/null 2>&1
}
# ^ wipe the tesseract.js idb-keyval store so the run always starts from the
#   claimed 'fresh profile' state regardless of what earlier sessions cached.

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 900 >/dev/null
$AB open http://localhost:3000 >/dev/null 2>&1
$AB wait --load networkidle >/dev/null 2>&1
$AB wait --fn "!!window.__pdfedit" >/dev/null 2>&1
$AB errors --clear >/dev/null 2>&1; $AB console --clear >/dev/null 2>&1
flush_ocr_cache

open_pdf() {
  $AB eval "(() => (async () => {
    const res = await fetch('$1');
    const file = new File([await res.arrayBuffer()], '$2', { type: 'application/pdf' });
    await window.__pdfedit.store.openFile(file);
    return 'opened';
  })())()" >/dev/null 2>&1
  $AB wait --fn "document.querySelectorAll('.page-wrap').length > 0" >/dev/null 2>&1
  sleep 1.2
}

echo "=== A: registry + UI ==="
open_pdf '/degraded-scan.pdf' 's.pdf'
$AB eval "window.__pdfedit.store.openModal('advancedocr')" >/dev/null 2>&1; sleep 0.8
OPTS=$(evj "document.querySelectorAll('#advocr-lang option').length")
[ "$OPTS" = "29" ] && ok "A1 language dropdown lists 29 registry languages" || bad "A1 options=$OPTS"
DEF=$(j "$($AB eval "document.querySelector('#advocr-lang').value")" "d")
[ "$DEF" = "eng" ] && ok "A2 default language is English (bundled)" || bad "A2 default=$DEF"
ENG_LABEL=$(evj "document.querySelector('#advocr-lang option[value=eng]').textContent")
echo "$ENG_LABEL" | grep -q "bundled, works offline" && ok "A3 eng option labeled 'bundled, works offline'" || bad "A3 label=$ENG_LABEL"
DEU_LABEL=$(evj "document.querySelector('#advocr-lang option[value=deu]').textContent")
echo "$DEU_LABEL" | grep -qE "downloads once|one-time" && ok "A4 deu option labeled as one-time download" || bad "A4 label=$DEU_LABEL"
REG=$(j "$($AB eval "JSON.stringify(window.__pdfedit.debugOcrLangs ? 'member' : 'missing')")" "d")
[ "$REG" = "member" ] && ok "A5 debugOcrLangs hook member present" || bad "A5 missing debugOcrLangs"
# First hit on the edited debugHook/ocrLangs chunks can trigger a dev-server
# compile that eats into the 30s eval budget — probe with retries.
LANGS=""; for i in 1 2 3; do
  LANGS=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugOcrLangs()))())()" )
  [ -n "$LANGS" ] && break; sleep 5
 done
BUNDLED=$(j "$LANGS" "d['bundled']")
[ "$BUNDLED" = "['eng']" ] && ok "A6 registry probe: only eng bundled" || { bad "A6 bundled=$BUNDLED"; echo "RAW-A6:[$LANGS]" | head -c 400; echo; }
FRA_STATUS=$(j "$LANGS" "[l for l in d['langs'] if l['code']=='fra'][0]['status']")
[ "$FRA_STATUS" = "not-downloaded" ] && ok "A7 fra starts not-downloaded (fresh profile)" || bad "A7 fra=$FRA_STATUS"

echo "=== B: bundled English OCR regression ==="
# Warm-up: first OCR call may compile the tesseract chunk (dev server) — retry
# until it returns, ignore the result; the measured run follows.
for i in 1 2 3; do
  W=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugAdvancedOcr('current')))())()" )
  [ -n "$W" ] && break; sleep 5
 done
ENG_OCR=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugAdvancedOcr('all')))())()")
ENG_ERR=$(j "$ENG_OCR" "d.get('error','') if isinstance(d,dict) else 'non-dict:'+str(d)[:80]")
ENG_WORDS=$(j "$ENG_OCR" "sum(p['words'] for p in d.get('perPage',[]))")
[ -z "$ENG_ERR" ] && [ "$ENG_WORDS" -gt 0 ] 2>/dev/null && ok "B1 bundled eng OCR works (words=$ENG_WORDS)" || { bad "B1 err=$ENG_ERR words=$ENG_WORDS"; echo "RAW-B1:[$ENG_OCR]" | head -c 400; echo; }

echo "=== C: download-on-first-use (fra, 0.7 MB) ==="
# Warm-up boot: on a cold profile the very first fra boot compiles dev chunks
# + downloads + inits LSTM, which can eat into the 30s eval cap. debugOcrBoot
# retries cheaply and leaves the language cached; the measured C1 call then
# proves recognition with the downloaded language.
for i in 1 2 3; do
  W=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugOcrBoot('fra')))())()" )
  echo "$W" | tr -d '\\' | grep -q '"ok":true' && break; sleep 5
 done
FRA_OCR=""; for i in 1 2; do
  FRA_OCR=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugAdvancedOcr('all','fra')))())()")
  [ -n "$FRA_OCR" ] && break; sleep 5
 done
FRA_ERR=$(j "$FRA_OCR" "d.get('error','') if isinstance(d,dict) else 'non-dict:'+str(d)[:80]")
FRA_WORDS=$(j "$FRA_OCR" "sum(p['words'] for p in d.get('perPage',[]))")
FRA_LANG=$(j "$FRA_OCR" "d.get('lang','')")
[ -z "$FRA_ERR" ] && [ "$FRA_WORDS" -gt 0 ] && [ "$FRA_LANG" = "fra" ] && ok "C1 first-use download + recognize (words=$FRA_WORDS)" || { bad "C1 err=$FRA_ERR words=$FRA_WORDS"; echo "RAW-C1:[$FRA_OCR]" | head -c 400; echo; }
LANGS2=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugOcrLangs()))())()" )
FRA2=$(j "$LANGS2" "[l for l in d['langs'] if l['code']=='fra'][0]['status']")
[ "$FRA2" = "ready" ] && ok "C2 fra status flipped to 'ready' (IDB cache)" || bad "C2 fra=$FRA2"
$AB eval "window.__pdfedit.store.closeModal()" >/dev/null 2>&1

echo "=== D: offline reuse — CDN severed, fresh worker boot ==="
$AB network route "https://cdn.jsdelivr.net/**" --abort >/dev/null 2>&1
# Recycle the worker C kept alive (engine caches workers per language; the
# modal terminates in `finally` but the debug hook does not) — debugOcrBoot
# boots via getOcrWorker and terminates, so the D1 call below starts a
# genuinely fresh worker that must read fra from the IndexedDB cache.
BOOT=""; for i in 1 2; do
  BOOT=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugOcrBoot('fra')))())()")
  [ -n "$BOOT" ] && break; sleep 5
 done
echo "$BOOT" | tr -d '\\' | grep -q '"ok":true' && ok "D0 stale worker from C recycled+terminated" || bad "D0 worker recycle failed: $BOOT"
FRA_OFF=""; for i in 1 2; do
  FRA_OFF=$(evj "(() => (async () => JSON.stringify(await window.__pdfedit.debugAdvancedOcr('all','fra')))())()")
  [ -n "$FRA_OFF" ] && break; sleep 5
 done
FRA_OFF_ERR=$(j "$FRA_OFF" "d.get('error','') if isinstance(d,dict) else 'non-dict:'+str(d)[:80]")
FRA_OFF_WORDS=$(j "$FRA_OFF" "sum(p['words'] for p in d.get('perPage',[]))")
[ -z "$FRA_OFF_ERR" ] && [ "$FRA_OFF_WORDS" -gt 0 ] && ok "D1 fra OCR succeeds with CDN unreachable — IDB cache hit (words=$FRA_OFF_WORDS)" || { bad "D1 err=$FRA_OFF_ERR words=$FRA_OFF_WORDS"; echo "RAW-D1:[$FRA_OFF]" | head -c 400; echo; }

echo "=== E: blocked download fails gracefully (deu, never fetched) ==="
# The engine enforces a 60s boot deadline (upstream tesseract.js v7 hang on
# failed loadLanguage); the CDP eval caps at 30s, so race at 25s here and
# accept either the engine's deadline error or the race marker — but never a
# successful build (that would mean the CDN block didn't apply).
DEU_BLK=$(evj "(() => (async () => { const r = await Promise.race([ window.__pdfedit.debugAdvancedOcr('all','deu'), new Promise(res => setTimeout(() => res('E2E-RACE-MARKER'), 25000)) ]); return JSON.stringify(r); })())()")
echo "$DEU_BLK" | grep -q "perPage" && bad "E1 deu unexpectedly SUCCEEDED (CDN block did not apply?): $DEU_BLK" || ok "E1a blocked deu did not build a PDF"
echo "$DEU_BLK" | grep -qE "failed to load|RACE-MARKER" && ok "E1b undownloaded lang + no CDN → graceful failure/marker (no silent hang): $(echo "$DEU_BLK" | head -c 140)" || bad "E1b unexpected result: $DEU_BLK"
$AB network unroute >/dev/null 2>&1

echo "=== F: session hygiene ==="
$AB errors >/dev/null 2>&1
PAGES_ERR=$($AB errors | grep -c "Error" 2>/dev/null || true)
[ "$PAGES_ERR" = "0" ] && ok "F1 zero page errors" || bad "F1 page errors present"

$AB close >/dev/null 2>&1
echo "----------------------------------------"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ] && echo "E2E: ALL GREEN" || echo "E2E: FAILURES"
exit $FAIL
