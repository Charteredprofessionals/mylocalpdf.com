// Process-wide ring diagnostics logger — spec: docs/ARCHITECTURE.md §7
// Backs Settings → Bug & Crash Capture tab. Local-only, never transmitted.

import type { AuditEntry } from '@/state/types';

const MAX_ENTRIES = 250;

let entries: AuditEntry[] = [];
// E-02 (Bug-Hunt v3.16.0) — absolute count of rows that have LEFT the ring
// through the MAX_ENTRIES trim (or a clearLogs). entries[i] therefore sits at
// absolute sequence number `evicted + i`, and `evicted + entries.length` is
// the sequence the NEXT row will get. Monotonic for the whole session, so a
// cross-realm consumer holding a stale drain mark (the export worker's
// auditMark) can always translate it into the current array's window — a trim
// can never silently slide the mark past unreported rows.
let evicted = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function logAction(action: string, target = '', detail?: string) {
  entries.push({ ts: new Date().toISOString(), action, target, detail });
  if (entries.length > MAX_ENTRIES) {
    // E-02 — count the evicted rows so seq-based drains (drainLogsSince) can
    // translate a stale mark into the trimmed array's window instead of
    // slicing past rows nobody has reported yet.
    evicted += entries.length - MAX_ENTRIES;
    entries = entries.slice(-MAX_ENTRIES);
  }
  emit();
}

export function logCrash(scope: string, error: unknown) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  logAction('crash', scope, message);
}

export function getLogs(): AuditEntry[] {
  return [...entries];
}

/** Result of a trim-safe drain: the fresh rows plus the sequence to hand back
 *  on the next drain (see drainLogsSince). */
export interface AuditDrain {
  rows: AuditEntry[];
  nextSeq: number;
}

/**
 * E-02 — trim-safe drain for cross-realm consumers (the export worker drains
 * its audit ring into each op response, matched by request id). `sinceSeq` is
 * the absolute row sequence returned by the previous drain (0 initially).
 * The mark is CLAMPED into the current array's window before slicing:
 *   - below the window (a trim raced the consumer) → slice from 0: better a
 *     duplicated replay than a silent drop;
 *   - beyond the window (fresh ring after clearLogs) → slice from length:
 *     nothing to give yet, and `nextSeq` re-syncs the consumer.
 * Because evictions are tracked, a trim can never silently drop unreported
 * rows and drained rows stay attributed to the op that produced them.
 */
export function drainLogsSince(sinceSeq: number): AuditDrain {
  const start = Math.min(Math.max(sinceSeq - evicted, 0), entries.length);
  return { rows: entries.slice(start), nextSeq: evicted + entries.length };
}

export function clearLogs() {
  // E-02 — fold the cleared rows into the eviction count so the sequence base
  // stays monotonic: a worker holding a drain mark from before the clear must
  // re-sync onto NEW rows (drainLogsSince clamps it to the fresh window),
  // never silently skip them.
  evicted += entries.length;
  entries = [];
  emit();
}

export function exportLogsJson(): string {
  return JSON.stringify({ app: 'PdfEditor', exportedAt: new Date().toISOString(), entries }, null, 2);
}

export function subscribeAudit(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
