// Unit checks for the drawboard ink engine (stylize + erase geometry).
import { stylizeInk, eraseInkPass, type Pt } from '../src/engine/ink';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, name: string, detail = '') => {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${detail}`);
  }
};

const line = (n: number): Pt[] => Array.from({ length: n }, (_, i) => ({ x: i * 10, y: 50 }));

console.log('== stylize: solid ==');
{
  const s = stylizeInk(line(11), 'solid', 2.5);
  ok(s.polyline.length >= 11, 'solid keeps point density', `len=${s.polyline.length}`);
  ok(s.segments.length === 0, 'solid has no dash segments');
  ok(s.polyline[0].x === 0 && Math.abs(s.polyline[s.polyline.length - 1].x - 100) < 1e-6, 'solid endpoints preserved');
  ok(Math.abs(s.polyline[5].y - 50) < 2, 'straight line stays straight (±2)', `y=${s.polyline[5].y}`);
}

console.log('== stylize: dashed ==');
{
  const s = stylizeInk(line(21), 'dashed', 2.5);
  ok(s.segments.length >= 3, 'dashed produces multiple runs', `runs=${s.segments.length}`);
  ok(s.polyline.length === 0, 'dashed has no continuous polyline');
  const first = s.segments[0];
  ok(Math.abs(first[0].x - 0) < 1e-6, 'dash starts at path start', `x=${first[0].x}`);
  // gaps: consecutive segments must not touch
  let gaps = 0;
  for (let i = 1; i < s.segments.length; i++) {
    if (s.segments[i][0].x > s.segments[i - 1][1].x + 0.5) gaps++;
  }
  ok(gaps >= 2, 'dashed runs separated by gaps', `gaps=${gaps}`);
}

console.log('== stylize: wavy ==');
{
  const s = stylizeInk(line(21), 'wavy', 4);
  ok(s.polyline.length > 21, 'wavy densifies the polyline', `len=${s.polyline.length}`);
  ok(s.segments.length === 0, 'wavy has no dash segments');
  const ys = s.polyline.map((p) => p.y);
  const amp = Math.max(...ys) - Math.min(...ys);
  ok(amp > 1.5 && amp < 8, 'wavy amplitude sane (~strokeWidth*0.7)', `amp=${amp.toFixed(2)}`);
  ok(Math.abs(s.polyline[0].x) < 1e-6 && Math.abs(s.polyline[s.polyline.length - 1].x - 200) < 1e-6, 'wavy endpoints preserved');
}

console.log('== erase: full removal ==');
{
  const stroke = { id: 'a', points: line(11), strokeWidth: 2 };
  const path = [{ x: 50, y: 50 }, { x: 60, y: 50 }]; // dead-center vertical sweep
  const r = eraseInkPass([stroke], path, 8);
  ok(r.erasedCount === 1, 'center sweep counts the stroke');
  ok(r.added.length === 2, 'center sweep SPLITS into two runs (drawboard behavior)', `runs=${r.added.length}`);
  // now a sweep that covers the whole stroke → outright removal
  const r2 = eraseInkPass([stroke], [{ x: 0, y: 50 }, { x: 100, y: 50 }], 8);
  ok(r2.removedIds.includes('a') && r2.added.length === 0, 'fully-covered stroke removed');
}

console.log('== erase: middle split ==');
{
  const stroke = { id: 'a', points: line(21), strokeWidth: 2 }; // 0..200 at y=50
  const path = [{ x: 90, y: 50 }, { x: 110, y: 50 }]; // erase 90..110
  const r = eraseInkPass([stroke], path, 4);
  ok(r.erasedCount === 1, 'middle sweep counts');
  ok(r.added.length === 2, 'stroke splits into two runs', `runs=${r.added.length}`);
  if (r.added.length === 2) {
    const [l, rr] = r.added;
    ok(l.points[l.points.length - 1].x < 90 && rr.points[0].x > 110, 'runs end/start around the eraser');
    ok(Math.abs(l.points[0].x) < 1e-6 && Math.abs(rr.points[rr.points.length - 1].x - 200) < 1e-6, 'outer endpoints preserved');
  }
}

console.log('== erase: miss ==');
{
  const stroke = { id: 'a', points: line(11), strokeWidth: 2 };
  const r = eraseInkPass([stroke], [{ x: 5, y: 200 }], 8);
  ok(r.erasedCount === 0 && r.kept.length === 1 && r.added.length === 0, 'distant path touches nothing');
}

console.log('== erase: single dot survives unless hit ==');
{
  const dot = { id: 'd', points: [{ x: 100, y: 100 }], strokeWidth: 3 };
  const r1 = eraseInkPass([dot], [{ x: 300, y: 300 }], 10);
  ok(r1.kept.length === 1, 'dot untouched by far path');
  const r2 = eraseInkPass([{ id: 'd', points: [{ x: 100, y: 100 }], strokeWidth: 3 }], [{ x: 100, y: 100 }], 10);
  ok(r2.removedIds.length === 1 && r2.added.length === 0, 'dot removed when hit');
}

console.log(`INK UNIT: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
