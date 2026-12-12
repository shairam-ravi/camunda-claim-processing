import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ClaimView, User } from '../api';
import { TriageForm } from './TriageForm';

const claim = (id: number, over: Partial<ClaimView> = {}): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: `Claimant ${id}`, claimantRef: null, amount: 10,
  currency: 'EUR', incidentDate: null, description: null, status: 'RECEIVED', duplicateOf: null,
  routingMode: null, assignee: null, slaBreached: false, decision: null, decisionReason: null, decidedBy: null,
  defaultSla: 'PT4H', ...over,
});

const users: User[] = [
  { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' },
  { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' },
  { username: 'handler2', displayName: 'Drew Handler', role: 'HANDLER' },
];

function form(claims: ClaimView[], over: Partial<Parameters<typeof TriageForm>[0]> = {}) {
  const onComplete = vi.fn();
  const onReject = vi.fn();
  render(<TriageForm requestRef="REQ-1" claims={claims} users={users} onComplete={onComplete} onReject={onReject} {...over} />);
  return { onComplete, onReject };
}

describe('TriageForm (R-3, UI-SPEC 5.3)', () => {
  it('R-3: one Route-to select per claim, starting on Auto (rules), listing every user and no way to leave a claim out', () => {
    form([claim(1)]);
    const select = screen.getByLabelText('Route CN-1 to');
    expect(select).toHaveValue('AUTO');
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(['Auto (rules)', 'Avery Admin', 'Casey Handler', 'Drew Handler']);
  });

  it('R-3, R-7: picking a person routes MANUAL to them; an edited SLA is sent with it', async () => {
    const user = userEvent.setup();
    const { onComplete } = form([claim(1), claim(2)]);
    await user.selectOptions(screen.getByLabelText('Route CN-2 to'), 'handler1');
    await user.click(screen.getByRole('button', { name: 'Edit SLA for CN-2' }));
    await user.type(screen.getByLabelText('SLA for CN-2'), '2');
    await user.selectOptions(screen.getByLabelText('SLA unit for CN-2'), 'DAYS');
    await user.click(screen.getByRole('button', { name: 'Complete triage' }));
    expect(onComplete).toHaveBeenCalledWith([
      { claimId: 1, mode: 'AUTO' },
      { claimId: 2, mode: 'MANUAL', assignee: 'handler1', slaDuration: 'P2D' },
    ]);
  });

  it('R-7: the default SLA shows in words; Auto rows say it applies if the rules need review; no ISO-8601 anywhere', async () => {
    const user = userEvent.setup();
    form([claim(1, { defaultSla: 'PT8H' }), claim(2)]);
    expect(within(screen.getByRole('row', { name: /CN-1/ })).getByText('If rules need review: 8 hours')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Route CN-2 to'), 'handler1');
    expect(within(screen.getByRole('row', { name: /CN-2/ })).getByText('4 hours')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bP(T?\d)/);
  });

  it('R-7: an invalid SLA is shown under its row and disables Complete triage with the reason', async () => {
    const user = userEvent.setup();
    const { onComplete } = form([claim(1)]);
    await user.click(screen.getByRole('button', { name: 'Edit SLA for CN-1' }));
    await user.type(screen.getByLabelText('SLA for CN-1'), '1.5');
    expect(within(screen.getByRole('row', { name: /CN-1/ })).getByText('Enter the SLA as a whole number above zero'))
      .toBeInTheDocument();
    const complete = screen.getByRole('button', { name: 'Complete triage' });
    expect(complete).toBeDisabled();
    expect(complete).toHaveAccessibleDescription('Fix the SLA marked below.');
    await user.click(complete);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('R-3.2: Reject whole request asks first, then completes triage with no routes', async () => {
    const user = userEvent.setup();
    const { onReject } = form([claim(1)]);
    await user.click(screen.getByRole('button', { name: 'Reject whole request…' }));
    const dialog = screen.getByRole('dialog', { name: 'Reject request REQ-1?' });
    expect(dialog).not.toHaveTextContent(/sender/i); // the system never contacts the sender (DEC-20)
    expect(onReject).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Reject request' }));
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it('UI-SPEC 5.3: selecting rows shows the bulk strip; Apply routes all selected claims', async () => {
    const user = userEvent.setup();
    form([claim(1), claim(2), claim(3)]);
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Select CN-1'));
    await user.click(screen.getByLabelText('Select CN-3'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    const bulk = screen.getByLabelText('Route selected claims to');
    expect(Array.from(bulk.querySelectorAll('option')).map((o) => o.textContent)).not.toContain('Don\'t route (cancel claim)');
    await user.selectOptions(bulk, 'handler2');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByLabelText('Route CN-1 to')).toHaveValue('handler2');
    expect(screen.getByLabelText('Route CN-2 to')).toHaveValue('AUTO');
    expect(screen.getByLabelText('Route CN-3 to')).toHaveValue('handler2');
    await user.click(screen.getByLabelText('Select all claims'));
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it('UI-SPEC 5.3: the live summary follows the selections', async () => {
    const user = userEvent.setup();
    form([claim(1), claim(2)]);
    expect(screen.getByText('2 to rules')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Route CN-2 to'), 'handler1');
    expect(screen.getByText('1 to rules, 1 to people · Casey Handler 1 will be notified')).toBeInTheDocument();
  });

  it('UI-SPEC 5.3: the amount column names the currency when all claims share it', () => {
    form([claim(1, { amount: 1450 }), claim(2)]);
    expect(screen.getByRole('columnheader', { name: 'Amount (EUR)' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /CN-1/ })).toHaveTextContent('1,450.00');
  });

  it('R-1.3: a possible duplicate is flagged', () => {
    form([claim(1), claim(2, { duplicateOf: 1 }), claim(3, { duplicateOf: 99 })]);
    expect(within(screen.getByRole('row', { name: /CN-2/ })).getByText('Possible duplicate of CN-1')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /CN-3/ })).getByText('Possible duplicate')).toBeInTheDocument();
  });

  it('UI-SPEC 5.3: errors from the backend appear under the claim they are about', () => {
    form([claim(1)], { serverErrors: { 1: 'the SLA must be positive' } });
    expect(within(screen.getByRole('row', { name: /CN-1/ })).getByText('the SLA must be positive')).toBeInTheDocument();
  });

  it('R-6: read-only until the task is yours: nothing can be changed or submitted', () => {
    form([claim(1)], { readOnly: true });
    expect(screen.getByLabelText('Route CN-1 to')).toBeDisabled();
    expect(screen.getByLabelText('Select CN-1')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Complete triage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject whole request…' })).not.toBeInTheDocument();
  });

  it('slice 10: sorting the routing table keeps every choice already made', async () => {
    const user = userEvent.setup();
    form([claim(1, { amount: 300 }), claim(2, { amount: 20 }), claim(3, { amount: 1000 })]);
    await user.selectOptions(screen.getByLabelText('Route CN-1 to'), 'handler1');
    await user.click(screen.getByLabelText('Select CN-3'));
    await user.click(screen.getByRole('button', { name: /^Amount/ }));
    const order = () => screen.getAllByRole('row').slice(1).map((r) => /CN-\d/.exec(r.textContent ?? '')![0]);
    expect(order()).toEqual(['CN-2', 'CN-1', 'CN-3']);
    await user.click(screen.getByRole('button', { name: /^Amount/ }));
    expect(order()).toEqual(['CN-3', 'CN-1', 'CN-2']);
    expect(screen.getByLabelText('Route CN-1 to')).toHaveValue('handler1');
    expect(screen.getByLabelText('Select CN-3')).toBeChecked();
    await user.click(screen.getByRole('button', { name: /^Route to/ }));
    expect(order()[2]).toBe('CN-1'); // by route label: Auto (rules) before Casey Handler
  });
});
