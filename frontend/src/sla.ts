import type { Notification } from './api';
import { timeAgo } from './format';

/**
 * SLA state the UI can know (DEC-20, DEC-21). The API has no due times, so only breaches show.
 * Claims carry `slaBreached`; for tasks, the viewer's own SLA_BREACH / TRIAGE_OVERDUE
 * notifications (which carry the task key) say whether and when the task breached.
 */
export interface Breach {
  breached: boolean;
  breachedAt?: string;
}

const BREACH_TYPES = new Set(['SLA_BREACH', 'TRIAGE_OVERDUE']);

/** Breach state of a task from the viewer's notifications; the earliest one gives the time. */
export function breachForTask(taskKey: number, notifications: Notification[]): Breach {
  const first = notifications
    .filter((n) => n.taskKey === taskKey && BREACH_TYPES.has(n.type))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  return first ? { breached: true, breachedAt: first.createdAt } : { breached: false };
}

/** "SLA breached 2h ago", "SLA breached", or null when not breached. */
export function slaLabel(breach: Breach, now: Date = new Date()): string | null {
  if (!breach.breached) return null;
  return breach.breachedAt ? `SLA breached ${timeAgo(breach.breachedAt, now)}` : 'SLA breached';
}

/** A decided claim whose SLA breached was decided late: the timer stops when the task completes. */
export function decidedLate(claim: { decision: string | null; slaBreached: boolean }): boolean {
  return claim.decision !== null && claim.slaBreached;
}
