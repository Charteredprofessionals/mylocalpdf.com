// Process-wide ring diagnostics logger — spec: docs/ARCHITECTURE.md §7
// Backs Settings → Bug & Crash Capture tab. Local-only, never transmitted.

import type { AuditEntry } from '@/state/types';

const MAX_ENTRIES = 250;

let entries: AuditEntry[] = [];
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function logAction(action: string, target = '', detail?: string) {
  entries.push({ ts: new Date().toISOString(), action, target, detail });
  if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  emit();
}

export function logCrash(scope: string, error: unknown) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  logAction('crash', scope, message);
}

export function getLogs(): AuditEntry[] {
  return [...entries];
}

export function clearLogs() {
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
