// HistoryManager — spec: docs/invariants-and-gotchas.md invariant #1
// Every snapshot pushed/restored MUST be deep-cloned to prevent
// shared-reference mutations. All mutating actions flow through here.
//
// CLONE MECHANISM (task 28-c): snapshots were previously ALWAYS cloned via a
// JSON round-trip (JSON.stringify → JSON.parse). Measured probes (bun/JSC and
// node/V8, scripts/bench_history.ts) show NEITHER mechanism wins universally:
//   - string-dominated snapshots (image/signature dataUrls, 0.5–4 MB each)
//     clone 3–6× faster with native structuredClone() — JSON re-serializes
//     and re-parses every dataUrl byte on every push/undo/redo;
//   - object-graph-dominated snapshots (draw/shape annotations = tens of
//     thousands of tiny {x,y} points) clone 1.2–2.4× SLOWER with
//     structuredClone — JSON.parse is extremely optimized for plain objects.
// So the clone is ADAPTIVE: a fast estimator walk measures a snapshot's shape
// (mass + string bytes per object/array node) and picks structuredClone for
// string-dominated payloads, the JSON round-trip otherwise. The crossover
// constant sits comfortably on the winning side of BOTH engines (~90
// string-bytes/node on V8/Chromium — the production target, ~190 on JSC/bun).
//
// The decision is cached and lazily re-validated (see cloneDecisions): the
// JSON path needs no walk at all (json.length IS the exact old measurement),
// so each clone-site kind (whole snapshot / annotations array / pages / misc
// bookkeeping arrays) re-walks only every REFRESH_JSON_DECISION_EVERY clone
// calls of its own kind — a push issues ~5 of those, so a decision goes
// stale for at most ~3 pushes after the document shape changes (e.g. an
// image annotation inserted/removed — the exact moment the better mechanism
// may flip). A stale decision can
// therefore only ever pick the *slower* mechanism for a few clones, never
// produce wrong output; structuredClone failures (DataCloneError) fall back
// to the JSON path, so worst-case behavior is identical to the pre-28-c code.
// HistorySnapshot holds ONLY JSON-safe plain data (src/state/types.ts:
// strings, numbers, booleans, arrays, nested plain objects — no Functions,
// class instances, Dates or Maps), so both mechanisms are fidelity-equivalent
// on every input the type model allows.
//
// R5 (audit §9.1): memory budget. Stored clones hold image annotations
// (image/signature dataUrls, often 0.5–4 MB each); when the combined mass of
// the undo+redo stacks exceeds MAX_MASS, the OLDEST snapshots are dropped
// (same policy as the length limit) until back under budget. Policy unchanged:
// JSON-path snapshots are measured EXACTLY as before (json.length); only
// structuredClone-path snapshots carry the estimator's approximation.
//
// BYTE ESTIMATOR (task 28-c) — estimateBytes()/measureShape():
// structuredClone yields no size, so those snapshots are measured by a fast
// recursive ESTIMATOR that models the JSON serialization the old accounting
// used:
//   string            → char count + 2 quotes (dataUrls are ASCII ≈ 1
//                       byte/char, matching the old JSON length there;
//                       CJK/emoji text under-counts UTF-8 up to ~3× — the
//                       SAME bias the old JSON-length measure had, so trim
//                       behavior relative to the old accounting is unchanged)
//   number            → 3 integer / 5 float (typical JSON text + separator)
//   boolean/null      → 5 / 4 (literal text)
//   undefined/bigint  → 0 (JSON drops the key / throws — never in snapshots)
//   array             → 2 brackets + 1 comma per entry + element estimates
//   plain object      → 2 braces + per key: key.length + 4 (quotes, colon,
//                       comma) + value estimates
//   Map/Set/Date/TypedArray/ArrayBuffer → coarse robustness estimates (the
//                       old accounting never met these; the schema cannot
//                       produce them)
// ACCURACY: on the bench documents this tracks the true JSON length within a
// few percent on string-dominated snapshots (residual error = number-text
// variance and string escaping; it deliberately counts structural syntax at
// JSON-text rates rather than V8 heap rates). NOTE: the initially sketched
// "heap-style" model (40 B per key, 8 B per array slot) measured +90.8% /
// +396.4% vs the JSON baseline on the bench docs (tiny {x,y} point objects
// dominate) — it would silently shrink achievable undo depth 2–5×, so the
// calibrated model above is shipped instead; scripts/bench_history.ts prints
// both so the calibration stays reproducible. Assumes acyclic JSON-safe data
// — the same precondition the JSON round-trip required (it threw on cycles);
// nesting depth is capped at 100 (the schema nests ≤ 3 levels).

import type { AnyAnnotation, HistorySnapshot, PageInfo } from '@/state/types';

/**
 * Approximate byte ceiling for stored history (undo + redo stacks combined).
 * The estimator below is calibrated to the JSON-length proxy the budget was
 * originally tuned against: dataUrls are ASCII, so 1 char ≈ 1 byte.
 */
const MAX_MASS = 64 * 1024 * 1024; // 64 MB

/** Depth cap for the estimator — the snapshot schema nests ≤ 3 levels. */
const ESTIMATOR_MAX_DEPTH = 100;

/**
 * Adaptive-clone crossover: use structuredClone when a snapshot carries more
 * than this many string bytes per object/array node (≈ dataUrl-dominated
 * documents). Probed crossovers: ~90 string-bytes/node (V8/Chromium — the
 * production target), ~190 (JSC/bun); 256 keeps both engines on the winning
 * side, and the JSON fallback keeps the other side at pre-28-c parity.
 */
const SC_MIN_STRING_BYTES_PER_NODE = 256;

/** Re-validate the cached clone decision after this many JSON-path clones. */
const REFRESH_JSON_DECISION_EVERY = 16;

/** Mass + shape statistics gathered by one estimator walk. */
interface ShapeStats {
  bytes: number; // calibrated byte estimate (≈ old JSON-length measure)
  stringChars: number; // total string payload chars (drives clone choice)
  nodes: number; // objects + arrays (drives clone choice)
}

/** Fast recursive walk. See file header for the cost model + accuracy. */
function walkShape(value: unknown, depth: number, s: ShapeStats): void {
  if (value === null) {
    s.bytes += 4; // "null"
    return;
  }
  switch (typeof value) {
    case 'string':
      s.bytes += value.length + 2; // chars + quotes
      s.stringChars += value.length;
      return;
    case 'number':
      // JSON text + separator: small ints are short ("35,"), floats longer
      s.bytes += Number.isInteger(value) ? 3 : 5;
      return;
    case 'boolean':
      s.bytes += 5; // "true," / "false,"
      return;
    case 'object':
      break; // handled below
    default:
      return; // undefined / symbol / bigint: JSON drops or rejects them
  }
  if (depth >= ESTIMATOR_MAX_DEPTH) return;
  s.nodes++;
  // Robustness escapes — never produced by the snapshot schema, but cheap:
  if (value instanceof Date) {
    s.bytes += 26; // ISO string
    s.stringChars += 24;
    return;
  }
  if (value instanceof Map || value instanceof Set) {
    s.bytes += 64;
    for (const entry of value instanceof Map ? value.entries() : value.values()) {
      s.bytes += 16;
      walkShape(entry, depth + 1, s); // Map entry = [key, value] array
    }
    return;
  }
  if (value instanceof ArrayBuffer) {
    s.bytes += value.byteLength;
    return;
  }
  if (ArrayBuffer.isView(value)) {
    s.bytes += value.byteLength;
    return;
  }
  if (Array.isArray(value)) {
    s.bytes += 2 + value.length; // brackets + one comma per entry
    for (let i = 0; i < value.length; i++) walkShape(value[i], depth + 1, s);
    return;
  }
  // Plain object: braces + per key (key text + quotes/colon/comma) + values.
  s.bytes += 2;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    s.bytes += key.length + 4;
    walkShape((value as Record<string, unknown>)[key], depth + 1, s);
  }
}

/** One estimator walk over a snapshot-shaped value.
 *  Exported for scripts/bench_history.ts (mechanism-choice reporting). */
export function measureShape(value: unknown): ShapeStats {
  const s: ShapeStats = { bytes: 0, stringChars: 0, nodes: 0 };
  walkShape(value, 0, s);
  return s;
}

/**
 * Fast recursive byte estimate for JSON-safe snapshot data.
 * Exported for scripts/bench_history.ts accuracy measurement; the
 * HistoryManager class API itself is unchanged. See the file header for the
 * cost model and accuracy characteristics. (Note: snapshots cloned via the
 * JSON path are measured exactly — json.length — and never billed from this
 * estimate; the estimator only accounts structuredClone-path snapshots.)
 */
export function estimateBytes(value: unknown): number {
  return measureShape(value).bytes;
}

// Adaptive decision cache — module-level on purpose: all clones in a session
// belong to the same document lineage, the state only ever influences WHICH
// (always-correct) mechanism runs, and the JS runtime is single-threaded.
// Decisions are PER KIND (see CloneKind): the payloads cloned at each call
// site have systematically different shapes (the whole snapshot vs the
// annotations array vs the page list vs tiny bookkeeping arrays), so a single
// shared decision would oscillate — e.g. a pages-only re-walk would flip the
// dataUrl-heavy annotations array back onto the slow path. The JSON path
// never walks (json.length IS the exact old measurement), so each kind's
// cached decision is re-validated every REFRESH_JSON_DECISION_EVERY clone
// calls of that kind; each kind's first clone walks, so the decision is
// correct from the first push. A stale decision can only ever pick the
// slower mechanism briefly, never produce wrong output.
type CloneKind = 'snapshot' | 'annotations' | 'pages' | 'misc';

const cloneDecisions: Record<CloneKind, { sc: boolean; skipsLeft: number }> = {
  snapshot: { sc: false, skipsLeft: 0 },
  annotations: { sc: false, skipsLeft: 0 },
  pages: { sc: false, skipsLeft: 0 },
  misc: { sc: false, skipsLeft: 0 },
};

function refreshDecision(kind: CloneKind, s: ShapeStats): void {
  const d = cloneDecisions[kind];
  d.sc = s.stringChars > SC_MIN_STRING_BYTES_PER_NODE * Math.max(1, s.nodes);
  d.skipsLeft = REFRESH_JSON_DECISION_EVERY;
}

/**
 * The one clone entry point: measures/chooses/clones in a single pass.
 * structuredClone for string-dominated shapes (walked every time — it hides
 * its size), JSON round-trip otherwise (exact json.length accounting, walk
 * only for the periodic re-validation of that kind's cached decision).
 */
function chooseAndClone<T>(value: T, kind: CloneKind): { clone: T; bytes: number } {
  const d = cloneDecisions[kind];
  if (d.sc) {
    const s = measureShape(value);
    refreshDecision(kind, s);
    try {
      return { clone: structuredClone(value), bytes: s.bytes };
    } catch {
      // DataCloneError safety net: anything structuredClone refuses is handled
      // exactly as the pre-28-c implementation did (JSON round-trip below).
    }
  }
  const json = JSON.stringify(value);
  const bytes = json.length;
  if (d.skipsLeft-- <= 0) {
    refreshDecision(kind, measureShape(value));
  }
  return { clone: JSON.parse(json) as T, bytes };
}

function deepClone<T>(value: T, kind: CloneKind): T {
  return chooseAndClone(value, kind).clone;
}

/** Clone a snapshot and report its mass (exact on the JSON path). */
function cloneMeasured<T>(value: T, kind: CloneKind): { clone: T; bytes: number } {
  return chooseAndClone(value, kind);
}

interface MeasuredSnapshot {
  clone: HistorySnapshot;
  bytes: number;
}

export class HistoryManager {
  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];
  private undoMass: number[] = []; // parallel to undoStack
  private redoMass: number[] = []; // parallel to redoStack
  private undoTotal = 0;
  private redoTotal = 0;
  private current: HistorySnapshot;
  private readonly limit = 100;
  private readonly massLimit = MAX_MASS;

  constructor(initial: {
    annotations: AnyAnnotation[];
    pages: PageInfo[];
  }) {
    this.current = {
      annotations: deepClone(initial.annotations, 'annotations'),
      pages: deepClone(initial.pages, 'pages'),
      textEdits: [],
      formValues: [],
      insertedAssets: [],
    };
  }

  /** Drop oldest undo entries, then redo entries, until back under budget. */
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

  /** Store a measured snapshot on a stack, enforcing the length limit. */
  private pushStack(
    stack: HistorySnapshot[],
    mass: number[],
    entry: MeasuredSnapshot,
  ) {
    stack.push(entry.clone);
    mass.push(entry.bytes);
    const total = stack === this.undoStack ? this.undoTotal : this.redoTotal;
    if (stack === this.undoStack) this.undoTotal = total + entry.bytes;
    else this.redoTotal = total + entry.bytes;
    if (stack.length > this.limit) {
      stack.shift();
      const dropped = mass.shift() ?? 0;
      if (stack === this.undoStack) this.undoTotal -= dropped;
      else this.redoTotal -= dropped;
    }
  }

  /** Clear a stack and its accounting (redo invalidation on push, reset). */
  private clearRedo() {
    this.redoStack = [];
    this.redoMass = [];
    this.redoTotal = 0;
  }

  /** Call after every committed mutation. Captures the NEW state. */
  push(snapshot: Pick<HistorySnapshot, 'annotations' | 'pages'> & Partial<HistorySnapshot>) {
    this.pushStack(this.undoStack, this.undoMass, cloneMeasured(this.current, 'snapshot'));
    this.clearRedo();
    this.current = {
      annotations: deepClone(snapshot.annotations, 'annotations'),
      pages: deepClone(snapshot.pages, 'pages'),
      textEdits: deepClone(snapshot.textEdits ?? [], 'misc'),
      formValues: deepClone(snapshot.formValues ?? [], 'misc'),
      insertedAssets: deepClone(snapshot.insertedAssets ?? [], 'misc'),
    };
    this.trimToBudget();
  }

  undo(): HistorySnapshot | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.undoTotal -= this.undoMass.pop() ?? 0;
    this.pushStack(this.redoStack, this.redoMass, cloneMeasured(this.current, 'snapshot'));
    this.current = deepClone(prev, 'snapshot');
    return deepClone(this.current, 'snapshot');
  }

  redo(): HistorySnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.redoTotal -= this.redoMass.pop() ?? 0;
    this.pushStack(this.undoStack, this.undoMass, cloneMeasured(this.current, 'snapshot'));
    this.current = deepClone(next, 'snapshot');
    return deepClone(this.current, 'snapshot');
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Estimated bytes currently held by stored history (undo + redo). */
  get approxBytes(): number {
    return this.undoTotal + this.redoTotal;
  }

  reset(annotations: AnyAnnotation[], pages: PageInfo[]) {
    this.undoStack = [];
    this.redoStack = [];
    this.undoMass = [];
    this.redoMass = [];
    this.undoTotal = 0;
    this.redoTotal = 0;
    this.current = {
      annotations: deepClone(annotations, 'annotations'),
      pages: deepClone(pages, 'pages'),
      textEdits: [],
      formValues: [],
      insertedAssets: [],
    };
  }
}
