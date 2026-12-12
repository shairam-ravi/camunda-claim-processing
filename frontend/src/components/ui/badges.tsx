import type { ReactNode } from 'react';
import { slaLabel } from '../../sla';

export type Tone = 'info' | 'warn' | 'danger' | 'success' | 'review' | 'neutral';

/** A pill with text; the tone is only a colour and never the only signal (UI-SPEC 8). */
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className="badge" data-tone={tone}>{children}</span>;
}

const STATUS: Record<string, [string, Tone]> = {
  RECEIVED: ['Triage', 'warn'],
  TRIAGE: ['Triage', 'warn'],
  // No "n/N": decisions are recorded only after every verification finishes (DEC-20).
  IN_VERIFICATION: ['Verifying', 'info'],
  AWAITING_APPROVAL: ['Awaiting approval', 'review'],
  COMPLETED: ['Completed', 'success'],
  REJECTED: ['Rejected', 'danger'],
  CANCELLED: ['Cancelled', 'neutral'],
};

/** Request status (UI-SPEC 2). */
export function StatusBadge({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status, 'neutral'];
  return <Badge tone={tone}>{label}</Badge>;
}

/** Text of a request status, for summaries ("Completed · 2 approved, 1 rejected"). */
export function statusLabel(status: string): string {
  return (STATUS[status] ?? [status])[0];
}

/**
 * SLA state (UI-SPEC 2, DEC-20): only breaches, since the API has no due times (DEC-21).
 * `late` marks a claim decided after its breach.
 */
export function SlaBadge({ breached, breachedAt, late = false, now }: {
  breached: boolean;
  breachedAt?: string;
  late?: boolean;
  now?: Date;
}) {
  if (!breached) return null;
  if (late) return <span className="late" data-tone="danger">Late</span>;
  return <Badge tone="danger">{slaLabel({ breached, breachedAt }, now)}</Badge>;
}

const DECISION: Record<string, [string, Tone]> = {
  APPROVED: ['Approved', 'success'],
  REJECTED: ['Rejected', 'danger'],
  // Never stored by this system (it routes to manual review), kept for completeness (DEC-20).
  INCONCLUSIVE: ['Needs review', 'warn'],
};

/** A claim decision (UI-SPEC 2). */
export function DecisionBadge({ decision }: { decision: string | null }) {
  if (!decision) return null;
  const [label, tone] = DECISION[decision] ?? [decision, 'neutral'];
  return <Badge tone={tone}>{label}</Badge>;
}

/** A small warn label inside a row: "Possible duplicate" (UI-SPEC 4). */
export function Flag({ children }: { children: ReactNode }) {
  return <span className="flag-label" data-tone="warn">{children}</span>;
}
