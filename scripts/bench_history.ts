// bench_history.ts — micro-benchmark for the HistoryManager clone mechanism
// (task 28-c). Run: bun scripts/bench_history.ts
//
// Builds synthetic annotation-rich document snapshots (2000 annotations mixing
// text/shape/draw/sticky-like objects; the "heavy" variant also carries four
// 1 MB ASCII dataUrl strings like real image/signature annotations), then
// times, for BOTH mechanisms:
//   (a) OLD — JSON.stringify → JSON.parse round-trip with exact JSON-length
//       mass accounting (verbatim re-implementation of the pre-28-c
//       HistoryManager, inlined below for comparison);
//   (b) NEW — adaptive clone (structuredClone for string-dominated snapshots,
//       JSON round-trip otherwise) + estimator mass accounting, i.e. the real
//       class imported from src/engine/historyManager.ts;
// the sequences: push × 50 (heavy doc), push × 20 (image-dominated doc), and
// undo × 20 / redo × 20 (light doc).
//
// Why the variants differ: MAX_MASS is a 64 MB soft ceiling — with ~1 MB
// dataUrls a full snapshot is far too heavy for 20 restorable undo entries to
// fit in the budget (R5 trimming would empty the stack and most timed undo
// calls would be no-ops), so undo/redo runs on the dataUrl-free doc. The
// image-dominated doc isolates the structuredClone win case (dataUrl-heavy,
// annotation-light — the exact profile that motivated R5).
//
// The 28-c brief sketched a "heap-style" estimator (40 B/key, 8 B/array slot,
// 8 B/number). missionModelBytes() below implements that sketch for
// comparison only: measured against the old JSON-length baseline it deviates
// +90.8% / +396.4% on these docs (tiny {x,y} point objects dominate), which
// would silently shrink achievable undo depth 2–5×. The shipped estimator is
// calibrated to the old JSON-length baseline instead; the accuracy section
// prints both so the calibration decision is reproducible.


import { estimateBytes, HistoryManager, measureShape } from '../src/engine/historyManager';

// ---------------------------------------------------------------------------
// Local structural snapshot types (kept bench-local on purpose: the bench must
// not depend on src/state/types.ts, which is being edited in parallel; values
// are cast at the HistoryManager boundary instead).
// ---------------------------------------------------------------------------
interface Pt { x: number; y: number }
interface Snap {
  annotations: object[];
  pages: object[];
  textEdits?: object[];
  formValues?: object[];
  insertedAssets?: object[];
}
type PushInput = Pick<Snap, 'annotations' | 'pages'> & Partial<Snap>;

// ---------------------------------------------------------------------------
// Synthetic document builders
// ---------------------------------------------------------------------------
const ANN_COUNT = 2000;
const PAGE_COUNT = 60;
const IMG_COUNT = 4; // heavy doc: 4 × 1 MB dataUrls
const DATAURL_CHARS = 1_000_000; // 1 MB ASCII ≈ real base64 image dataUrl

function fakeDataUrl(chars: number): string {
  return `data:image/png;base64,${'A'.repeat(chars)}`;
}

function buildPages(): object[] {
  const pages: object[] = [];
  for (let i = 0; i < PAGE_COUNT; i++) {
    pages.push({
      index: i, originalIndex: i, width: 612, height: 792,
      rotation: 0, baseRotation: 0, isBlank: false,
    });
  }
  return pages;
}

function buildAnnotations(withImages: boolean): object[] {
  const anns: object[] = [];
  let n = 0;
  const addImage = () => {
    anns.push({
      id: `a-img-${n}`, pageIndex: n % PAGE_COUNT, type: 'image',
      x: 40 + (n % 300), y: 60 + (n % 400), width: 240, height: 160,
      dataUrl: fakeDataUrl(DATAURL_CHARS), mimeType: 'image/png',
    });
    n++;
  };
  if (withImages) for (let i = 0; i < IMG_COUNT; i++) addImage();

  const body = ANN_COUNT - anns.length;
  const lorem = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '; // ~84 chars
  for (let i = 0; i < body; i++) {
    const bucket = i % 4;
    const base = {
      id: `a-${n}`, pageIndex: n % PAGE_COUNT,
      x: 20 + (i % 500), y: 30 + (i % 700), width: 120 + (i % 90), height: 24 + (i % 60),
    };
    if (bucket === 0) {
      // text-like annotation (~15 scalar fields)
      anns.push({
        ...base, type: 'text', text: lorem, fontSize: 14, fontFamily: 'arial',
        color: '#111111', bold: i % 2 === 0, italic: false, align: 'left',
      });
    } else if (bucket === 1) {
      // shape with a 30-point polyline
      const points: Pt[] = [];
      for (let p = 0; p < 30; p++) points.push({ x: p * 2.5, y: (p * 7) % 40 });
      anns.push({
        ...base, type: 'shape', shape: 'polyline', strokeColor: '#e11d48',
        strokeWidth: 2, fillColor: 'transparent', opacity: 1, points,
      });
    } else if (bucket === 2) {
      // freehand draw stroke with 60 points
      const points: Pt[] = [];
      for (let p = 0; p < 60; p++) points.push({ x: p * 1.75, y: (p * 11) % 55 });
      anns.push({
        ...base, type: 'draw', tool: 'pen', color: '#0ea5e9',
        strokeWidth: 3, style: 'solid', points,
      });
    } else {
      // sticky-like annotation
      anns.push({
        ...base, type: 'sticky', text: lorem, color: '#fde047',
      });
    }
    n++;
  }
  return anns;
}

/** Image-DOMINATED doc: few annotations, most carrying a 1 MB dataUrl. */
function buildImageDominated(imgCount: number): object[] {
  const anns: object[] = [];
  for (let i = 0; i < imgCount; i++) {
    anns.push({
      id: `a-img-${i}`, pageIndex: i % PAGE_COUNT, type: 'signature',
      x: 60 + i, y: 80 + i, width: 300, height: 120,
      dataUrl: fakeDataUrl(DATAURL_CHARS), mimeType: 'image/png',
    });
  }
  const lorem = 'signed on this page ';
  for (let i = 0; i < 500; i++) {
    anns.push({
      id: `a-${i}`, pageIndex: i % PAGE_COUNT, type: 'text', text: lorem,
      x: 30 + i, y: 40 + i, width: 200, height: 30,
      fontSize: 12, fontFamily: 'arial', color: '#111111',
      bold: false, italic: false, align: 'left',
    });
  }
  return anns;
}

/** One cheap shallow edit per push input (mimics a committed mutation). */
function pushInputs(baseAnnotations: object[], pages: object[], count: number): PushInput[] {
  const inputs: PushInput[] = [];
  for (let i = 0; i < count; i++) {
    const idx = i % baseAnnotations.length;
    const edited = baseAnnotations.slice();
    edited[idx] = { ...baseAnnotations[idx], x: 111 + i };
    inputs.push({ annotations: edited, pages });
  }
  return inputs;
}

// ---------------------------------------------------------------------------
// OLD mechanism — verbatim re-implementation of the pre-28-c HistoryManager
// (JSON round-trip clones + exact JSON-length mass accounting).
// ---------------------------------------------------------------------------
class OldHistoryManager {
  private undoStack: Snap[] = [];
  private redoStack: Snap[] = [];
  private undoMass: number[] = [];
  private redoMass: number[] = [];
  private undoTotal = 0;
  private redoTotal = 0;
  private current: Snap;
  private readonly limit = 100;
  private readonly massLimit = 64 * 1024 * 1024;

  constructor(initial: PushInput) {
    this.current = {
      annotations: this.clone(initial.annotations),
      pages: this.clone(initial.pages),
      textEdits: [],
      formValues: [],
      insertedAssets: [],
    };
  }

  private deepClone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
  }

  private cloneMeasured(value: unknown): { clone: unknown; bytes: number } {
    const json = JSON.stringify(value);
    return { clone: JSON.parse(json) as unknown, bytes: json.length };
  }

  private clone(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value));
  }

  private trimToBudget() {
    while (this.undoTotal + this.redoTotal > this.massLimit && this.undoStack.length > 0) {
      this.undoStack.shift();
      this.undoTotal -= this.undoMass.shift() ?? 0;
    }
    while (this.undoTotal + this.redoTotal > this.massLimit && this.redoStack.length > 0) {
      this.redoStack.shift();
      this.redoTotal -= this.redoMass.shift() ?? 0;
    }
  }

  private pushStack(stack: Snap[], mass: number[], entry: { clone: unknown; bytes: number }) {
    stack.push(entry.clone as Snap);
    mass.push(entry.bytes);
    if (stack === this.undoStack) this.undoTotal += entry.bytes;
    else this.redoTotal += entry.bytes;
    if (stack.length > this.limit) {
      stack.shift();
      const dropped = mass.shift() ?? 0;
      if (stack === this.undoStack) this.undoTotal -= dropped;
      else this.redoTotal -= dropped;
    }
  }

  private clearRedo() {
    this.redoStack = [];
    this.redoMass = [];
    this.redoTotal = 0;
  }

  push(snapshot: PushInput) {
    this.pushStack(this.undoStack, this.undoMass, this.cloneMeasured(this.current));
    this.clearRedo();
    this.current = {
      annotations: this.deepClone(snapshot.annotations),
      pages: this.deepClone(snapshot.pages),
      textEdits: this.deepClone(snapshot.textEdits ?? []),
      formValues: this.deepClone(snapshot.formValues ?? []),
      insertedAssets: this.deepClone(snapshot.insertedAssets ?? []),
    };
    this.trimToBudget();
  }

  undo(): Snap | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.undoTotal -= this.undoMass.pop() ?? 0;
    this.pushStack(this.redoStack, this.redoMass, this.cloneMeasured(this.current));
    this.current = this.deepClone(prev);
    return this.deepClone(this.current);
  }

  redo(): Snap | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.redoTotal -= this.redoMass.pop() ?? 0;
    this.pushStack(this.undoStack, this.undoMass, this.cloneMeasured(this.current));
    this.current = this.deepClone(next);
    return this.deepClone(this.current);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get approxBytes(): number {
    return this.undoTotal + this.redoTotal;
  }
}

// ---------------------------------------------------------------------------
// The 28-c brief's sketched "heap-style" estimator — comparison only (see
// file header): it deviates strongly from the old JSON-length baseline.
// ---------------------------------------------------------------------------
function missionModelBytes(value: unknown, depth = 0): number {
  if (value === null || value === undefined) return 0;
  const t = typeof value;
  if (t === 'string') return (value as string).length;
  if (t === 'number' || t === 'boolean' || t === 'bigint') return 8;
  if (t !== 'object') return 8;
  if (depth > 100) return 0;
  if (value instanceof Date) return 8;
  if (Array.isArray(value)) {
    let sum = 8 * value.length;
    for (let i = 0; i < value.length; i++) sum += missionModelBytes(value[i], depth + 1);
    return sum;
  }
  let sum = 0;
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) sum += 40 + missionModelBytes(rec[key], depth + 1);
  return sum;
}

// ---------------------------------------------------------------------------
// Bench harness
// ---------------------------------------------------------------------------
const PUSH_RUNS = 50;
const IMG_PUSH_RUNS = 20;
const UNDO_RUNS = 20;
const REDO_RUNS = 20;
const PRE_PUSHES = 25; // fill the undo stack before the undo/redo timing
const REPS = 2; // timed repetitions per scenario; best is reported

interface HistLike {
  push(s: PushInput): void;
  undo(): unknown;
  redo(): unknown;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly approxBytes: number;
}

function fmt(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function timePush(factory: () => HistLike, inputs: PushInput[], warmup: number, runs: number): number {
  const w = factory();
  for (let i = 0; i < warmup; i++) w.push(inputs[i % inputs.length]);
  let sink = 0;
  let best = Infinity;
  for (let rep = 0; rep < REPS; rep++) {
    const h = factory();
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) {
      h.push(inputs[i % inputs.length]);
      sink += i;
    }
    const ms = performance.now() - t0;
    if (ms < best) best = ms;
  }
  if (sink < 0) console.log(sink); // keep the loop observable
  return best;
}

function timeUndoRedo(
  factory: () => HistLike,
  inputs: PushInput[],
  warmup: number,
): { undoMs: number; redoMs: number } {
  // warmup instance (also proves 20 real undos are available)
  const w = factory();
  for (let i = 0; i < warmup; i++) w.push(inputs[i % inputs.length]);
  for (let i = 0; i < UNDO_RUNS; i++) w.undo();

  let sink = 0;
  let bestUndo = Infinity;
  let bestRedo = Infinity;
  for (let rep = 0; rep < REPS; rep++) {
    const h = factory();
    for (let i = 0; i < PRE_PUSHES; i++) h.push(inputs[i % inputs.length]);
    const t0 = performance.now();
    for (let i = 0; i < UNDO_RUNS; i++) {
      const back = h.undo() as Snap | null;
      if (back) sink += back.annotations.length;
    }
    const undoMs = performance.now() - t0;

    const t1 = performance.now();
    for (let i = 0; i < REDO_RUNS; i++) {
      const fwd = h.redo() as Snap | null;
      if (fwd) sink += fwd.annotations.length;
    }
    const redoMs = performance.now() - t1;

    if (undoMs < bestUndo) bestUndo = undoMs;
    if (redoMs < bestRedo) bestRedo = redoMs;
  }
  if (sink < 0) console.log(sink);
  return { undoMs: bestUndo, redoMs: bestRedo };
}

function report(oldMs: number, newMs: number, runs: number) {
  console.log(`  old JSON round-trip : ${fmt(oldMs).padStart(9)} ms  ${fmt(runs / (oldMs / 1000)).padStart(9)} ops/s`);
  console.log(`  new adaptive clone  : ${fmt(newMs).padStart(9)} ms  ${fmt(runs / (newMs / 1000)).padStart(9)} ops/s  →  ${fmt(oldMs / newMs)}× faster`);
}

// ---------------------------------------------------------------------------
// Correctness smoke test (fail fast if the new mechanism broke the contract)
// ---------------------------------------------------------------------------
function smokeTest(): void {
  const pages = buildPages();
  const anns = buildAnnotations(false).slice(0, 100);
  const edited = anns.slice();
  edited[0] = { ...anns[0], x: 999 };
  const expectedAfterUndo = {
    annotations: anns, pages, textEdits: [], formValues: [], insertedAssets: [],
  };

  const h = new HistoryManager({ annotations: anns, pages } as ConstructorParameters<typeof HistoryManager>[0]) as unknown as HistLike;
  h.push({ annotations: edited, pages });
  if (!h.canUndo || h.canRedo) throw new Error('smoke: canUndo/canRedo wrong after push');
  const back = h.undo() as Snap | null;
  if (!back) throw new Error('smoke: undo() returned null');
  if (JSON.stringify(back) !== JSON.stringify(expectedAfterUndo)) {
    throw new Error('smoke: undo() snapshot mismatch (clone fidelity)');
  }
  if (h.canUndo || !h.canRedo) throw new Error('smoke: canUndo/canRedo wrong after undo');
  const fwd = h.redo() as Snap | null;
  if (!fwd || JSON.stringify(fwd.annotations) !== JSON.stringify(edited)) {
    throw new Error('smoke: redo() snapshot mismatch');
  }
  if (h.approxBytes < 0) throw new Error('smoke: approxBytes negative');

  // dataUrl-heavy doc must route through structuredClone; the object-heavy
  // doc must stay on the JSON path (adaptive crossover sanity).
  const imgStats = measureShape({ annotations: buildImageDominated(20), pages });
  const lightStats = measureShape({ annotations: buildAnnotations(false), pages });
  const threshold = 256; // mirrors SC_MIN_STRING_BYTES_PER_NODE
  if (imgStats.stringChars / Math.max(1, imgStats.nodes) <= threshold) {
    throw new Error('smoke: image-dominated doc should exceed the structuredClone crossover');
  }
  if (lightStats.stringChars / Math.max(1, lightStats.nodes) > threshold) {
    throw new Error('smoke: object-heavy doc should stay below the structuredClone crossover');
  }
  console.log('Correctness smoke test: PASS\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main(): void {
  console.log(`══ HistoryManager clone-mechanism benchmark ══  (bun ${process.versions.bun ?? '?'})`);
  smokeTest();

  const pages = buildPages();
  const heavyAnns = buildAnnotations(true);
  const lightAnns = buildAnnotations(false);
  const imgAnns = buildImageDominated(20);

  const heavyInputs = pushInputs(heavyAnns, pages, PUSH_RUNS);
  const lightInputs = pushInputs(lightAnns, pages, Math.max(PRE_PUSHES, PUSH_RUNS));
  const imgInputs = pushInputs(imgAnns, pages, IMG_PUSH_RUNS);

  const heavyJsonBytes = JSON.stringify({ annotations: heavyAnns, pages }).length;
  const lightJsonBytes = JSON.stringify({ annotations: lightAnns, pages }).length;
  const imgJsonBytes = JSON.stringify({ annotations: imgAnns, pages }).length;
  console.log('Synthetic docs:');
  console.log(`  heavy : ${heavyAnns.length} annotations (4 × 1 MB dataUrls), ${pages.length} pages → JSON ${heavyJsonBytes.toLocaleString('en-US')} B/snapshot`);
  console.log(`  light : ${lightAnns.length} annotations (no dataUrls),        ${pages.length} pages → JSON ${lightJsonBytes.toLocaleString('en-US')} B/snapshot`);
  console.log(`  image : ${imgAnns.length} annotations (20 × 1 MB dataUrls),   ${pages.length} pages → JSON ${imgJsonBytes.toLocaleString('en-US')} B/snapshot`);

  const newHist = (): HistLike => new HistoryManager({ annotations: [], pages } as ConstructorParameters<typeof HistoryManager>[0]) as unknown as HistLike;
  const oldHist = (): HistLike => new OldHistoryManager({ annotations: [], pages });

  // Report which mechanism the adaptive clone picks per doc shape.
  for (const [name, anns] of [['heavy', heavyAnns], ['light', lightAnns], ['image', imgAnns]] as Array<[string, object[]]>) {
    const s = measureShape({ annotations: anns, pages });
    const scBytesPerNode = s.stringChars / Math.max(1, s.nodes);
    console.log(`  clone mechanism for ${name}: ${scBytesPerNode > 256 ? 'structuredClone' : 'JSON round-trip'} (${Math.round(scBytesPerNode)} string B/node)`);
  }
  console.log('');

  console.log(`[PUSH ×${PUSH_RUNS} — heavy doc (mixed; JSON path)]`);
  report(timePush(oldHist, heavyInputs, 5, PUSH_RUNS), timePush(newHist, heavyInputs, 5, PUSH_RUNS), PUSH_RUNS);
  console.log('');

  console.log(`[PUSH ×${IMG_PUSH_RUNS} — image-dominated doc (structuredClone path)]`);
  report(timePush(oldHist, imgInputs, 3, IMG_PUSH_RUNS), timePush(newHist, imgInputs, 3, IMG_PUSH_RUNS), IMG_PUSH_RUNS);
  console.log('');

  console.log(`[UNDO ×${UNDO_RUNS} — light doc, ${PRE_PUSHES} pre-pushes]`);
  const oldUR = timeUndoRedo(oldHist, lightInputs, 5);
  const newUR = timeUndoRedo(newHist, lightInputs, 5);
  report(oldUR.undoMs, newUR.undoMs, UNDO_RUNS);
  console.log('');

  console.log(`[REDO ×${REDO_RUNS} — light doc, follows the undo sequence]`);
  report(oldUR.redoMs, newUR.redoMs, REDO_RUNS);
  console.log('');

  // Estimator accuracy — the old mechanism measured exactly JSON length, so
  // deviation from it is the accounting error introduced by 28-c.
  console.log('[Estimator accuracy vs old JSON-length baseline]');
  for (const [name, docBytes, doc] of [
    ['heavy', heavyJsonBytes, { annotations: heavyAnns, pages }],
    ['light', lightJsonBytes, { annotations: lightAnns, pages }],
    ['image', imgJsonBytes, { annotations: imgAnns, pages }],
  ] as Array<[string, number, object]>) {
    const shipped = estimateBytes(doc);
    const mission = missionModelBytes(doc);
    const dev = ((shipped - docBytes) / docBytes) * 100;
    const devM = ((mission - docBytes) / docBytes) * 100;
    console.log(`  ${name}: JSON ${docBytes.toLocaleString('en-US')} B | shipped ${shipped.toLocaleString('en-US')} B (${dev >= 0 ? '+' : ''}${dev.toFixed(2)}%) | sketch model ${mission.toLocaleString('en-US')} B (${devM >= 0 ? '+' : ''}${devM.toFixed(2)}%)`);
  }
  console.log('');

  // approxBytes sanity: pushes must land the accounting at or below the
  // 64 MB soft ceiling (trim keeps it there).
  const h = new HistoryManager({ annotations: [], pages } as ConstructorParameters<typeof HistoryManager>[0]) as unknown as HistLike;
  for (let i = 0; i < PUSH_RUNS; i++) h.push(heavyInputs[i]);
  console.log(`[approxBytes sanity — new, ${PUSH_RUNS} heavy pushes]`);
  console.log(`  approxBytes = ${(h.approxBytes / 1024 / 1024).toFixed(1)} MB (soft ceiling 64 MB, should be ≤ it)`);
}

main();
