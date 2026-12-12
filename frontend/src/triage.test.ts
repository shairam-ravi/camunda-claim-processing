import { describe, expect, it } from 'vitest';
import type { ClaimView } from './api';
import { initialDrafts, isIsoDuration, toRoutes, validateDrafts, type RouteDraft } from './triage';

const claim = (id: number, status = 'RECEIVED'): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: 'Ann', claimantRef: null, amount: 10,
  currency: 'EUR', incidentDate: null, description: null, status, duplicateOf: null, routingMode: null,
  assignee: null, slaBreached: false, decision: null, decisionReason: null, decidedBy: null, defaultSla: 'PT4H',
});

const draft = (over: Partial<RouteDraft>): RouteDraft => ({
  claimId: 1, mode: 'AUTO', assignee: '', slaDuration: '', ...over,
});

describe('triage rules (R-3)', () => {
  it('R-3: starts every open claim as AUTO with no assignee; closed claims are not routable', () => {
    expect(initialDrafts([claim(1), claim(2, 'CANCELLED')])).toEqual([
      { claimId: 1, mode: 'AUTO', assignee: '', slaDuration: '' },
    ]);
  });

  it('R-3: a MANUAL route needs an assignee', () => {
    expect(validateDrafts([draft({ mode: 'MANUAL' })])).toEqual({ 1: 'Choose who verifies this claim' });
    expect(validateDrafts([draft({ mode: 'MANUAL', assignee: 'handler1' })])).toEqual({});
  });

  it('R-3: AUTO and skipped claims need no assignee', () => {
    expect(validateDrafts([draft({ mode: 'AUTO' }), draft({ claimId: 2, mode: 'SKIP' })])).toEqual({});
  });

  it('R-7: the SLA is optional, but must be a positive ISO-8601 duration when given', () => {
    expect(validateDrafts([draft({ slaDuration: 'PT2H' })])).toEqual({});
    expect(validateDrafts([draft({ slaDuration: '2 hours' })])).toEqual({
      1: 'SLA must be an ISO-8601 duration such as PT4H',
    });
    expect(isIsoDuration('P1DT2H30M')).toBe(true);
    expect(isIsoDuration('PT0S')).toBe(false);
    expect(isIsoDuration('P')).toBe(false);
    expect(isIsoDuration('-PT1H')).toBe(false);
  });

  it('R-3, R-3.2: skipped claims are left out; AUTO drops the assignee; a blank SLA uses the type default', () => {
    expect(toRoutes([
      draft({ claimId: 1, mode: 'AUTO', assignee: 'handler1' }),
      draft({ claimId: 2, mode: 'MANUAL', assignee: 'handler2', slaDuration: 'PT1H' }),
      draft({ claimId: 3, mode: 'SKIP' }),
    ])).toEqual([
      { claimId: 1, mode: 'AUTO' },
      { claimId: 2, mode: 'MANUAL', assignee: 'handler2', slaDuration: 'PT1H' },
    ]);
  });
});
