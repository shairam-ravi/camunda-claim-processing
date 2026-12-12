import { describe, expect, it } from 'vitest';
import type { ClaimView } from './api';
import {
  AUTO, completeBlocker, describeDuration, initialDrafts, parseClaimError, SKIP, summarize, toRoutes, validateDrafts,
  type RouteDraft,
} from './triage';

const claim = (id: number, status = 'RECEIVED'): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: 'Ann', claimantRef: null, amount: 10,
  currency: 'EUR', incidentDate: null, description: null, status, duplicateOf: null, routingMode: null,
  assignee: null, slaBreached: false, decision: null, decisionReason: null, decidedBy: null, defaultSla: 'PT4H',
});

const draft = (over: Partial<RouteDraft>): RouteDraft => ({
  claimId: 1, route: AUTO, slaAmount: '', slaUnit: 'HOURS', ...over,
});

const names: Record<string, string> = { handler1: 'Casey Handler', handler2: 'Drew Handler' };
const nameOf = (u: string | null | undefined) => (u ? names[u] ?? u : '');

describe('triage rules (R-3)', () => {
  it('R-3: starts every open claim on Auto (rules) with the default SLA; closed claims are not routable', () => {
    expect(initialDrafts([claim(1), claim(2, 'CANCELLED')])).toEqual([
      { claimId: 1, route: AUTO, slaAmount: '', slaUnit: 'HOURS' },
    ]);
  });

  it('R-7: the SLA is optional, but must be a whole number above zero when given', () => {
    expect(validateDrafts([draft({ slaAmount: '2' })])).toEqual({});
    for (const bad of ['0', '-1', '1.5', 'two', '2h']) {
      expect(validateDrafts([draft({ slaAmount: bad })]), bad).toEqual({
        1: 'Enter the SLA as a whole number above zero',
      });
    }
  });

  it('R-3.2: a claim left unrouted needs no SLA, even a bad one', () => {
    expect(validateDrafts([draft({ route: SKIP, slaAmount: 'x' })])).toEqual({});
  });

  it('R-7: the SLA is sent as an ISO-8601 duration built from the number and unit', () => {
    expect(toRoutes([
      draft({ claimId: 1, slaAmount: '30', slaUnit: 'MINUTES' }),
      draft({ claimId: 2, slaAmount: '8', slaUnit: 'HOURS' }),
      draft({ claimId: 3, slaAmount: ' 2 ', slaUnit: 'DAYS' }),
    ]).map((r) => r.slaDuration)).toEqual(['PT30M', 'PT8H', 'P2D']);
  });

  it('R-3, R-3.2: a person means MANUAL with that assignee; unrouted claims are left out; a blank SLA uses the default', () => {
    expect(toRoutes([
      draft({ claimId: 1, route: AUTO }),
      draft({ claimId: 2, route: 'handler2', slaAmount: '1', slaUnit: 'HOURS' }),
      draft({ claimId: 3, route: SKIP }),
    ])).toEqual([
      { claimId: 1, mode: 'AUTO' },
      { claimId: 2, mode: 'MANUAL', assignee: 'handler2', slaDuration: 'PT1H' },
    ]);
  });

  it('UI-SPEC 5.3: the live summary counts routes and names who will be notified', () => {
    expect(summarize([
      draft({ claimId: 1 }), draft({ claimId: 2 }),
      draft({ claimId: 3, route: 'handler1' }), draft({ claimId: 4, route: 'handler1' }),
      draft({ claimId: 5, route: 'handler2' }), draft({ claimId: 6, route: SKIP }),
    ], nameOf)).toBe('2 to rules, 3 to people, 1 not routed · Casey Handler 2, Drew Handler 1 will be notified');
    expect(summarize([draft({ claimId: 1 })], nameOf)).toBe('1 to rules');
  });

  it('UI-SPEC 5.3: Complete triage is blocked, with a reason, when nothing can be routed or an SLA is invalid', () => {
    expect(completeBlocker([])).toBe('This request has no claims to route. Use Reject whole request.');
    expect(completeBlocker([draft({ route: SKIP })]))
      .toBe('No claim is routed. To reject the request, use Reject whole request.');
    expect(completeBlocker([draft({ slaAmount: '1.5' })])).toBe('Fix the SLA marked below.');
    expect(completeBlocker([draft({}), draft({ claimId: 2, route: SKIP })])).toBeNull();
  });

  it('UI-SPEC 5.3: a backend validation message is matched to its claim row', () => {
    expect(parseClaimError('Claim 12: the SLA must be positive')).toEqual({ claimId: 12, text: 'the SLA must be positive' });
    expect(parseClaimError('Claim 7 is routed more than once')).toEqual({ claimId: 7, text: 'is routed more than once' });
    expect(parseClaimError('Request REQ-1 is not in triage')).toBeNull();
  });

  it('R-7: type defaults are shown in words, not ISO-8601', () => {
    expect(describeDuration('PT8H')).toBe('8 hours');
    expect(describeDuration('PT1H')).toBe('1 hour');
    expect(describeDuration('PT30M')).toBe('30 minutes');
    expect(describeDuration('P1D')).toBe('1 day');
    expect(describeDuration('P1DT2H30M')).toBe('1 day 2 hours 30 minutes');
    expect(describeDuration('not-a-duration')).toBe('not-a-duration');
  });
});
