import type { ClaimView, RouteInput } from './api';

// Triage form rules (R-3). The backend validates the same rules (TriageService); checking them
// here too gives the admin immediate feedback.

/** SKIP = not routed: the claim is cancelled. Routing nothing rejects the request (R-3.2). */
export type Mode = 'AUTO' | 'MANUAL' | 'SKIP';

export interface RouteDraft { claimId: number; mode: Mode; assignee: string; slaDuration: string }

/** One draft per open claim: AUTO, no assignee, type default SLA. */
export function initialDrafts(claims: ClaimView[]): RouteDraft[] {
  return claims
    .filter((c) => c.status === 'RECEIVED')
    .map((c) => ({ claimId: c.id, mode: 'AUTO', assignee: '', slaDuration: '' }));
}

const ISO_DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** A positive ISO-8601 duration in days, hours, minutes and seconds, e.g. PT4H or P1DT2H. */
export function isIsoDuration(value: string): boolean {
  const m = ISO_DURATION.exec(value.trim());
  if (!m || value.trim().endsWith('T')) return false;
  return m.slice(1).some((part) => part !== undefined && Number(part) > 0);
}

/** Errors by claim id; empty when the form can be submitted. */
export function validateDrafts(drafts: RouteDraft[]): Record<number, string> {
  const errors: Record<number, string> = {};
  for (const d of drafts) {
    if (d.mode === 'SKIP') continue;
    if (d.mode === 'MANUAL' && !d.assignee.trim()) {
      errors[d.claimId] = 'Choose who verifies this claim';
    } else if (d.slaDuration.trim() && !isIsoDuration(d.slaDuration)) {
      errors[d.claimId] = 'SLA must be an ISO-8601 duration such as PT4H';
    }
  }
  return errors;
}

/** The routes to send: skipped claims left out, AUTO without assignee, blank SLA omitted. */
export function toRoutes(drafts: RouteDraft[]): RouteInput[] {
  return drafts
    .filter((d) => d.mode !== 'SKIP')
    .map((d) => {
      const route: RouteInput = { claimId: d.claimId, mode: d.mode as 'AUTO' | 'MANUAL' };
      if (d.mode === 'MANUAL') route.assignee = d.assignee.trim();
      if (d.slaDuration.trim()) route.slaDuration = d.slaDuration.trim();
      return route;
    });
}
