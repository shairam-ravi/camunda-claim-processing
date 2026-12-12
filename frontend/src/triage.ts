import type { ClaimView, RouteInput } from './api';

// Triage form rules (R-3). The backend validates the same rules (TriageService); checking them
// here too gives the admin immediate feedback.

/** SKIP = not routed: the claim is cancelled. Routing nothing rejects the request (R-3.2). */
export type Mode = 'AUTO' | 'MANUAL' | 'SKIP';

/** The admin enters an SLA as a number and a unit; the ISO-8601 duration is built from them (R-7). */
export type SlaUnit = 'MINUTES' | 'HOURS' | 'DAYS';

export const SLA_UNITS: { value: SlaUnit; label: string }[] = [
  { value: 'MINUTES', label: 'minutes' },
  { value: 'HOURS', label: 'hours' },
  { value: 'DAYS', label: 'days' },
];

export interface RouteDraft {
  claimId: number;
  mode: Mode;
  assignee: string;
  /** Empty: the claim type's default SLA applies. */
  slaAmount: string;
  slaUnit: SlaUnit;
}

/** One draft per open claim: AUTO, no assignee, type default SLA. */
export function initialDrafts(claims: ClaimView[]): RouteDraft[] {
  return claims
    .filter((c) => c.status === 'RECEIVED')
    .map((c) => ({ claimId: c.id, mode: 'AUTO', assignee: '', slaAmount: '', slaUnit: 'HOURS' }));
}

const WHOLE_NUMBER = /^[1-9]\d{0,5}$/;

/** Errors by claim id; empty when the form can be submitted. */
export function validateDrafts(drafts: RouteDraft[]): Record<number, string> {
  const errors: Record<number, string> = {};
  for (const d of drafts) {
    if (d.mode === 'SKIP') continue;
    if (d.mode === 'MANUAL' && !d.assignee.trim()) {
      errors[d.claimId] = 'Choose who verifies this claim';
    } else if (d.slaAmount.trim() && !WHOLE_NUMBER.test(d.slaAmount.trim())) {
      errors[d.claimId] = 'Enter the SLA as a whole number above zero';
    }
  }
  return errors;
}

/** "8" + HOURS -> "PT8H"; "2" + DAYS -> "P2D". */
export function toIsoDuration(amount: string, unit: SlaUnit): string {
  const n = Number(amount.trim());
  return unit === 'DAYS' ? `P${n}D` : unit === 'HOURS' ? `PT${n}H` : `PT${n}M`;
}

/** The routes to send: skipped claims left out, AUTO without assignee, blank SLA omitted (type default). */
export function toRoutes(drafts: RouteDraft[]): RouteInput[] {
  return drafts
    .filter((d) => d.mode !== 'SKIP')
    .map((d) => {
      const route: RouteInput = { claimId: d.claimId, mode: d.mode as 'AUTO' | 'MANUAL' };
      if (d.mode === 'MANUAL') route.assignee = d.assignee.trim();
      if (d.slaAmount.trim()) route.slaDuration = toIsoDuration(d.slaAmount, d.slaUnit);
      return route;
    });
}

const ISO_PARTS = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** "PT8H" -> "8 hours", "P1DT2H30M" -> "1 day 2 hours 30 minutes". Anything else is returned as is. */
export function describeDuration(iso: string): string {
  const m = ISO_PARTS.exec(iso);
  if (!m) return iso;
  const parts = (['day', 'hour', 'minute', 'second'] as const)
    .map((unit, i) => [Number(m[i + 1] ?? 0), unit] as const)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' ') : iso;
}
