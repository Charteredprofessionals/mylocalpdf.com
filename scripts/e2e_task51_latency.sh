#!/bin/bash
# Task 51 E2E — latency probe: first-load JS weight, openFile→first canvas,
# page navigation, tool switch, crop-drag→confirm-bar. Run against :3000.
# Usage: bash scripts/e2e_task51_latency.sh   (prints labeled metrics)
set -u
AB="agent-browser --session lat51"
ev() { $AB eval "$1"; }

cd /home/z/my-project
$AB close >/dev/null 2>&1
$AB set viewport 1400 1100 >/dev/null
$AB open http://localhost:3000 >/dev/null
$AB wait --load networkidle >/dev/null
sleep 1.0

# ---- M0: first-load JS transfer weight (sum of script transferSize) ----
M0=$(ev "(function(){
  const rs = performance.getEntriesByType('resource').filter(r => r.name.endsWith('.js') || r.name.endsWith('.css'));
  const js = performance.getEntriesByType('resource').filter(r => r.name.endsWith('.js'));
  const sum = (a) => a.reduce((t, r) => t + (r.transferSize || 0), 0);
  return JSON.stringify({ jsKb: Math.round(sum(js)/1024), allKb: Math.round(sum(rs)/1024), nJs: js.length });
})()")
echo "M0 first_load_js: $M0"

# ---- M1: openFile → first page canvas rendered ----
M1=$(ev "(async () => {
  const res = await fetch('/test-doc.pdf');
  const file = new File([await res.arrayBuffer()], 'test-doc.pdf', { type: 'application/pdf' });
  const t0 = performance.now();
  await window.__pdfedit.store.openFile(file);
  const t1 = await (async () => {
    for (let i = 0; i < 600; i++) {
      const c = document.querySelector('.page-wrap[data-page=\"0\"] canvas');
      if (c && c.width > 0) return performance.now();
      await new Promise(r => setTimeout(r, 10));
    }
    return -1;
  })();
  return JSON.stringify({ openToCanvasMs: Math.round(t1 - t0) });
})()")
echo "M1 open_to_first_canvas: $M1"
sleep 0.5

# ---- M2: page navigation latency (setCurrentPage → new page-wrap rendered) ----
M2=$(ev "(async () => {
  const t0 = performance.now();
  window.__pdfedit.store.setCurrentPage(2);
  for (let i = 0; i < 600; i++) {
    const c = document.querySelector('.page-wrap[data-page=\"2\"] canvas');
    if (c && c.width > 0) return JSON.stringify({ navMs: Math.round(performance.now() - t0) });
    await new Promise(r => setTimeout(r, 10));
  }
  return JSON.stringify({ navMs: -1 });
})()")
echo "M2 page_nav: $M2"

# ---- M3: tool switch latency (setTool → store + toolbar active class) ----
M3=$(ev "(async () => {
  const t0 = performance.now();
  window.__pdfedit.store.setTool('crop');
  for (let i = 0; i < 300; i++) {
    if (window.__pdfedit.store.getSnapshot().activeTool === 'crop') return JSON.stringify({ toolMs: Math.round(performance.now() - t0) });
    await new Promise(r => setTimeout(r, 5));
  }
  return JSON.stringify({ toolMs: -1 });
})()")
echo "M3 tool_switch: $M3"

# ---- M4: crop drag → confirm bar visible ----
GEO=$(ev "(function(){
  const layer = document.querySelector('.page-wrap[data-page=\"2\"] .annotation-layer');
  const r = layer.getBoundingClientRect();
  const x1 = Math.round(r.left + r.width * 0.25), y1 = Math.round(r.top + r.height * 0.30);
  const x2 = Math.round(r.left + r.width * 0.75), y2 = Math.round(r.top + r.height * 0.70);
  return JSON.stringify({ x1, y1, x2, y2 });
})()")
X1=$(echo "$GEO" | python3 -c "import json,sys; d=json.loads(json.loads(sys.stdin.read())); print(d['x1'])")
Y1=$(echo "$GEO" | python3 -c "import json,sys; d=json.loads(json.loads(sys.stdin.read())); print(d['y1'])")
X2=$(echo "$GEO" | python3 -c "import json,sys; d=json.loads(json.loads(sys.stdin.read())); print(d['x2'])")
Y2=$(echo "$GEO" | python3 -c "import json,sys; d=json.loads(json.loads(sys.stdin.read())); print(d['y2'])")
ev "(function(){
  window.__dragT = 0;
  const layer = document.querySelector('.page-wrap[data-page=\"2\"] .annotation-layer');
  layer.addEventListener('pointerdown', () => { window.__dragT = performance.now(); }, { once: true, capture: true });
  return 'armed';
})()" >/dev/null
$AB mouse move "$X1" "$Y1" >/dev/null
$AB mouse down left >/dev/null
$AB mouse move "$X2" "$Y1" >/dev/null
$AB mouse move "$X2" "$Y2" >/dev/null
$AB mouse up left >/dev/null
M4=$(ev "(async () => {
  const t0 = window.__dragT;
  for (let i = 0; i < 300; i++) {
    if (document.querySelector('.crop-confirm')) return JSON.stringify({ barMs: Math.round(performance.now() - t0) });
    await new Promise(r => setTimeout(r, 5));
  }
  return JSON.stringify({ barMs: -1 });
})()")
echo "M4 drag_to_confirm_bar: $M4"

# ---- M5: Escape/cancel + undo to leave clean state ----
ev "(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'esc'; })()" >/dev/null
sleep 0.2

# ---- M6: render a heavy interaction — undo round-trip (store→canvas) ----
M6=$(ev "(async () => {
  window.__pdfedit.store.setAllPagesCrop({ x: 50, y: 50, width: 400, height: 500 });
  await new Promise(r => setTimeout(r, 150));
  const t0 = performance.now();
  window.__pdfedit.store.undo();
  for (let i = 0; i < 300; i++) {
    if (!window.__pdfedit.store.getSnapshot().pages.some(p => p.crop)) return JSON.stringify({ undoMs: Math.round(performance.now() - t0) });
    await new Promise(r => setTimeout(r, 5));
  }
  return JSON.stringify({ undoMs: -1 });
})()")
echo "M6 undo_roundtrip: $M6"

$AB close >/dev/null 2>&1
echo "PROBE DONE"
