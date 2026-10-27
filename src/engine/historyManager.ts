// HistoryManager — spec: docs/invariants-and-gotchas.md invariant #1
// Every snapshot pushed/restored MUST be deep-cloned via JSON round-trip to
// prevent shared-reference mutations. All mutating actions flow through here.
//
// R5 (audit §9.1): memory budget. Snapshots are JSON clones, and image
// annotations (image/signature dataUrls, often 0.5–4 MB each) are cloned with
// every push — a session with many image edits previously kept ~100 full
// clones alive (limit=100) with no bound on actual bytes. Each stored
// snapshot now carries a measured JSON-size estimate; when the combined mass
// of the undo+redo stacks exceeds MAX_MASS, the OLDEST snapshots are dropped
// (same policy as the length limit) until back under budget.

import type { AnyAnnotation, HistorySnapshot, PageInfo } from '@/state/types';

/**
 * Approximate byte ceiling for stored history (undo + redo stacks combined).
 * JSON length is a close proxy for heap size: dataUrls are ASCII, so 1 char ≈ 1 byte.
 */
const MAX_MASS = 64 * 1024 * 1024; // 64 MB

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Clone via a single JSON round-trip that also yields the serialized size. */
function cloneMeasured<T>(value: T): { clone: T; bytes: number } {
  const json = JSON.stringify(value);
  return { clone: JSON.parse(json) as T, bytes: json.length };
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
      annotations: deepClone(initial.annotations),
      pages: deepClone(initial.pages),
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
    this.pushStack(this.undoStack, this.undoMass, cloneMeasured(this.current));
    this.clearRedo();
    this.current = {
      annotations: deepClone(snapshot.annotations),
      pages: deepClone(snapshot.pages),
      textEdits: deepClone(snapshot.textEdits ?? []),
      formValues: deepClone(snapshot.formValues ?? []),
      insertedAssets: deepClone(snapshot.insertedAssets ?? []),
    };
    this.trimToBudget();
  }

  undo(): HistorySnapshot | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.undoTotal -= this.undoMass.pop() ?? 0;
    this.pushStack(this.redoStack, this.redoMass, cloneMeasured(this.current));
    this.current = deepClone(prev);
    return deepClone(this.current);
  }

  redo(): HistorySnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.redoTotal -= this.redoMass.pop() ?? 0;
    this.pushStack(this.undoStack, this.undoMass, cloneMeasured(this.current));
    this.current = deepClone(next);
    return deepClone(this.current);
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
      annotations: deepClone(annotations),
      pages: deepClone(pages),
      textEdits: [],
      formValues: [],
      insertedAssets: [],
    };
  }
}
