import type { ClaimView, RouteInput } from './api';

// Triage form rules (R-3). The backend validates the same rules (TriageService); checking them
// here too gives the admin immediate feedback.

/** Route-to values besides a username: the rules decide, or the claim is not routed (cancelled, R-3.2). */
export const AUTO = 'AUTO';
export const SKIP = 'SKIP';

/** The admin enters an SLA as a number and a unit; the ISO-8601 duration is built from them (R-7). */
export type SlaUnit = 'MINUTES' | 'HOURS' | 'DAYS';

export const SLA_UNITS: { value: SlaUnit; label: string }[] = [
  { value: 'MINUTES', label: 'minutes' },
  { value: 'HOURS', label: 'hours' },
  { value: 'DAYS', label: 'days' },
];

export interface RouteDraft {
  claimId: number;
  /** AUTO, SKIP, or the username of the person who verifies the claim (a MANUAL route). */
  route: string;
  /** Empty: the claim type's default SLA applies. */
  slaAmount: string;
  slaUnit: SlaUnit;
}

export const isPerson = (route: string) => route !== AUTO && route !== SKIP;

/** One draft per open claim: Auto (rules), type default SLA. */
export function initialDrafts(claims: ClaimView[]): RouteDraft[] {
  return claims
    .filter((c) => c.status === 'RECEIVED')
    .map((c) => ({ claimId: c.id, route: AUTO, slaAmount: '', slaUnit: 'HOURS' }));
}

const WHOLE_NUMBER = /^[1-9]\d{0,5}$/;

/** Errors by claim id; empty when the form can be submitted. */
export function validateDrafts(drafts: RouteDraft[]): Record<number, string> {
  const errors: Record<number, string> = {};
  for (const d of drafts) {
    if (d.route === SKIP) continue;
    if (d.slaAmount.trim() && !WHOLE_NUMBER.test(d.slaAmount.trim())) {
      errors[d.claimId] = 'Enter the SLA as a whole number above zero';
    }
  }
  return errors;
}

/** Why Complete triage can't be pressed yet, or null when it can. */
export function completeBlocker(drafts: RouteDraft[]): string | null {
  if (drafts.length === 0) return 'This request has no claims to route. Use Reject whole request.';
  if (drafts.every((d) => d.route === SKIP)) return 'No claim is routed. To reject the request, use Reject whole request.';
  if (Object.keys(validateDrafts(drafts)).length > 0) return 'Fix the SLA marked below.';
  return null;
}

/** "8" + HOURS -> "PT8H"; "2" + DAYS -> "P2D". */
export function toIsoDuration(amount: string, unit: SlaUnit): string {
  const n = Number(amount.trim());
  return unit === 'DAYS' ? `P${n}D` : unit === 'HOURS' ? `PT${n}H` : `PT${n}M`;
}

/** The routes to send: unrouted claims left out, a person as MANUAL, blank SLA omitted (type default). */
export function toRoutes(drafts: RouteDraft[]): RouteInput[] {
  return drafts
    .filter((d) => d.route !== SKIP)
    .map((d) => {
      const route: RouteInput = isPerson(d.route)
        ? { claimId: d.claimId, mode: 'MANUAL', assignee: d.route }
        : { claimId: d.claimId, mode: 'AUTO' };
      if (d.slaAmount.trim()) route.slaDuration = toIsoDuration(d.slaAmount, d.slaUnit);
      return route;
    });
}

/** "2 to rules, 3 to people, 1 not routed · Casey Handler 2, Drew Handler 1 will be notified" */
export function summarize(drafts: RouteDraft[], nameOf: (username: string) => string): string {
  const auto = drafts.filter((d) => d.route === AUTO).length;
  const skipped = drafts.filter((d) => d.route === SKIP).length;
  const perPerson = new Map<string, number>();
  for (const d of drafts) if (isPerson(d.route)) perPerson.set(d.route, (perPerson.get(d.route) ?? 0) + 1);
  const people = [...perPerson.values()].reduce((a, b) => a + b, 0);

  const counts = [
    auto > 0 && `${auto} to rules`,
    people > 0 && `${people} to people`,
    skipped > 0 && `${skipped} not routed`,
  ].filter(Boolean).join(', ');
  if (perPerson.size === 0) return counts;
  const notified = [...perPerson].map(([u, n]) => `${nameOf(u)} ${n}`).join(', ');
  return `${counts} · ${notified} will be notified`;
}

/** Triage 400s about one claim start with "Claim <id>" (TriageService); others return null. */
export function parseClaimError(message: string): { claimId: number; text: string } | null {
  const m = /^Claim (\d+)(?::\s*|\s+)(.+)$/s.exec(message);
  return m ? { claimId: Number(m[1]), text: m[2] } : null;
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
