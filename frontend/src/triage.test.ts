import { describe, expect, it } from 'vitest';
import type { ClaimView } from './api';
import { describeDuration, initialDrafts, toRoutes, validateDrafts, type RouteDraft } from './triage';

const claim = (id: number, status = 'RECEIVED'): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: 'Ann', claimantRef: null, amount: 10,
  currency: 'EUR', incidentDate: null, description: null, status, duplicateOf: null, routingMode: null,
  assignee: null, slaBreached: false, decision: null, decisionReason: null, decidedBy: null, defaultSla: 'PT4H',
});

const draft = (over: Partial<RouteDraft>): RouteDraft => ({
  claimId: 1, mode: 'AUTO', assignee: '', slaAmount: '', slaUnit: 'HOURS', ...over,
});

describe('triage rules (R-3)', () => {
  it('R-3: starts every open claim as AUTO with no assignee and the default SLA; closed claims are not routable', () => {
    expect(initialDrafts([claim(1), claim(2, 'CANCELLED')])).toEqual([
      { claimId: 1, mode: 'AUTO', assignee: '', slaAmount: '', slaUnit: 'HOURS' },
    ]);
  });

  it('R-3: a MANUAL route needs an assignee', () => {
    expect(validateDrafts([draft({ mode: 'MANUAL' })])).toEqual({ 1: 'Choose who verifies this claim' });
    expect(validateDrafts([draft({ mode: 'MANUAL', assignee: 'handler1' })])).toEqual({});
  });

  it('R-3: AUTO and skipped claims need no assignee', () => {
    expect(validateDrafts([draft({ mode: 'AUTO' }), draft({ claimId: 2, mode: 'SKIP' })])).toEqual({});
  });

  it('R-7: the SLA is optional, but must be a whole number above zero when given', () => {
    expect(validateDrafts([draft({ slaAmount: '2' })])).toEqual({});
    for (const bad of ['0', '-1', '1.5', 'two', '2h']) {
      expect(validateDrafts([draft({ slaAmount: bad })]), bad).toEqual({
        1: 'Enter the SLA as a whole number above zero',
      });
    }
  });

  it('R-7: the SLA is sent as an ISO-8601 duration built from the number and unit', () => {
    expect(toRoutes([
      draft({ claimId: 1, slaAmount: '30', slaUnit: 'MINUTES' }),
      draft({ claimId: 2, slaAmount: '8', slaUnit: 'HOURS' }),
      draft({ claimId: 3, slaAmount: ' 2 ', slaUnit: 'DAYS' }),
    ]).map((r) => r.slaDuration)).toEqual(['PT30M', 'PT8H', 'P2D']);
  });

  it('R-3, R-3.2: skipped claims are left out; AUTO drops the assignee; a blank SLA uses the type default', () => {
    expect(toRoutes([
      draft({ claimId: 1, mode: 'AUTO', assignee: 'handler1' }),
      draft({ claimId: 2, mode: 'MANUAL', assignee: 'handler2', slaAmount: '1', slaUnit: 'HOURS' }),
      draft({ claimId: 3, mode: 'SKIP' }),
    ])).toEqual([
      { claimId: 1, mode: 'AUTO' },
      { claimId: 2, mode: 'MANUAL', assignee: 'handler2', slaDuration: 'PT1H' },
    ]);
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
