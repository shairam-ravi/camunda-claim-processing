import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ClaimView, User } from '../api';
import { TriageForm } from './TriageForm';

const claim = (id: number, over: Partial<ClaimView> = {}): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: 'Ann', claimantRef: null, amount: 10,
  currency: 'EUR', incidentDate: null, description: null, status: 'RECEIVED', duplicateOf: null,
  routingMode: null, assignee: null, slaBreached: false, decision: null, decisionReason: null, decidedBy: null,
  defaultSla: 'PT4H', ...over,
});

const users: User[] = [
  { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' },
  { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' },
];

describe('TriageForm (R-3)', () => {
  it('R-3: AUTO hides the assignee picker; MANUAL shows it', async () => {
    render(<TriageForm claims={[claim(1)]} users={users} onSubmit={vi.fn()} />);

    expect(screen.queryByLabelText('Assignee for CN-1')).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Route for CN-1'), 'MANUAL');
    expect(screen.getByLabelText('Assignee for CN-1')).toBeInTheDocument();
  });

  it('R-3: MANUAL without an assignee blocks submit and says why', async () => {
    const onSubmit = vi.fn();
    render(<TriageForm claims={[claim(1)]} users={users} onSubmit={onSubmit} />);

    await userEvent.selectOptions(screen.getByLabelText('Route for CN-1'), 'MANUAL');
    await userEvent.click(screen.getByRole('button', { name: 'Complete triage' }));

    expect(screen.getByText('Choose who verifies this claim')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('R-3: a valid form submits the routes', async () => {
    const onSubmit = vi.fn();
    render(<TriageForm claims={[claim(1), claim(2)]} users={users} onSubmit={onSubmit} />);

    await userEvent.selectOptions(screen.getByLabelText('Route for CN-2'), 'MANUAL');
    await userEvent.selectOptions(screen.getByLabelText('Assignee for CN-2'), 'handler1');
    await userEvent.type(screen.getByLabelText('SLA for CN-2'), 'PT2H');
    await userEvent.click(screen.getByRole('button', { name: 'Complete triage' }));

    expect(onSubmit).toHaveBeenCalledWith([
      { claimId: 1, mode: 'AUTO' },
      { claimId: 2, mode: 'MANUAL', assignee: 'handler1', slaDuration: 'PT2H' },
    ]);
  });

  it('R-3.2: routing nothing turns the action into rejecting the request', async () => {
    const onSubmit = vi.fn();
    render(<TriageForm claims={[claim(1)]} users={users} onSubmit={onSubmit} />);

    await userEvent.selectOptions(screen.getByLabelText('Route for CN-1'), 'SKIP');
    await userEvent.click(screen.getByRole('button', { name: 'Reject request' }));

    expect(onSubmit).toHaveBeenCalledWith([]);
  });

  it('R-1.3, R-7: shows the duplicate flag and the type default SLA', () => {
    render(<TriageForm claims={[claim(1, { duplicateOf: 7, defaultSla: 'PT8H' })]} users={users} onSubmit={vi.fn()} />);

    expect(screen.getByText('possible duplicate of claim 7')).toBeInTheDocument();
    expect(screen.getByLabelText('SLA for CN-1')).toHaveAttribute('placeholder', 'PT8H');
  });
});
