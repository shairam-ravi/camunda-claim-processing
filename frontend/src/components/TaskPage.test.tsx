import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskDetail, User } from '../api';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { task: vi.fn(), claimTask: vi.fn(), assignTask: vi.fn(), completeTask: vi.fn() } };
});

const { api, ApiError } = await import('../api');
const { TaskPage } = await import('./TaskPage');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const users: User[] = [admin, { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' }];

const detail = (assignee: string | null, elementId = 'Task_triageClaims', claimId: string | null = null): TaskDetail => ({
  task: {
    key: 7, elementId, name: elementId === 'Task_verifyClaim' ? 'Verify claim' : 'Triage claims', assignee, candidateGroups: ['claims-admins'],
    processInstanceKey: 1, createdAt: null, requestId: 'REQ-1', claimId,
  },
  request: {
    referenceNo: 'REQ-1', channel: 'UPLOAD', sender: 'admin1', subject: null, status: 'TRIAGE', needsReview: false,
    triagedBy: null, approvedCount: null, rejectedCount: null,
  },
  claims: [{
    id: 1, claimNumber: 'CN-1', claimType: 'GENERIC', claimantName: 'Ann', claimantRef: null, amount: 10,
    currency: 'EUR', incidentDate: null, description: null, status: 'RECEIVED', duplicateOf: null, routingMode: null,
    assignee: null, slaBreached: false, decision: null, decisionReason: null, decidedBy: null, defaultSla: 'PT4H',
  }],
});

describe('TaskPage (R-3, R-6)', () => {
  beforeEach(() => vi.resetAllMocks());

  it('R-6: after claiming, waits until Camunda search shows the new assignee, then shows the form', async () => {
    // Camunda's search side lags behind its commands (DEC-18): the first reads still say unassigned.
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail(null)) // page load
      .mockResolvedValueOnce(detail(null)) // just after the claim: stale
      .mockRejectedValueOnce(new ApiError(404, 'No open task 7')) // briefly ASSIGNING (listener running)
      .mockResolvedValue(detail('admin1'));
    vi.mocked(api.claimTask).mockResolvedValue(undefined);

    render(<TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Claim task' }));

    expect(await screen.findByLabelText('Route for CN-1')).toBeInTheDocument();
    expect(screen.queryByText('Only the assignee can complete this task.')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Failed/)).not.toBeInTheDocument();
    expect(api.task).toHaveBeenCalledTimes(4);
  });

  it('R-2: the task page shows the assignee and the candidate group separately', async () => {
    vi.mocked(api.task).mockResolvedValue(detail(null));
    const { rerender } = render(<TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} />);

    expect(await screen.findByText('Assignee: unassigned')).toBeInTheDocument();
    expect(screen.getByText('Group: claims-admins')).toBeInTheDocument();

    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    rerender(<TaskPage key="again" taskKey={7} me={admin} users={users} settleDelayMs={1} />);
    expect(await screen.findByText('Assignee: Avery Admin')).toBeInTheDocument(); // name, not user id
    expect(screen.getByText('Group: claims-admins')).toBeInTheDocument();
  });

  it('U-1: people are shown by name: the sender, and who decided each claim', async () => {
    const d = detail('admin1', 'Task_approveOutcome');
    d.claims[0] = { ...d.claims[0], status: 'DECIDED', decision: 'APPROVED', decidedBy: 'handler1' };
    vi.mocked(api.task).mockResolvedValue(d);

    render(<TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} />);

    expect(await screen.findByText(/from Avery Admin via upload/)).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /CN-1/ });
    expect(row).toHaveTextContent('Casey Handler');
    expect(row).not.toHaveTextContent('handler1');
  });

  it('U-1: a sender who is not an app user, like an email address, is shown as is', async () => {
    const d = detail(null);
    d.request = { ...d.request, sender: 'claims@partner.example.com', channel: 'EMAIL' };
    vi.mocked(api.task).mockResolvedValue(d);

    render(<TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} />);

    expect(await screen.findByText(/from claims@partner\.example\.com via email/)).toBeInTheDocument();
  });

  it('R-3, R-5.3: an admin step can only be reassigned to admins', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    const admin2: User = { username: 'admin2', displayName: 'Blake Admin', role: 'ADMIN' };

    render(<TaskPage taskKey={7} me={admin} users={[...users, admin2]} settleDelayMs={1} />);

    const options = Array.from((await screen.findByLabelText('Reassign to')).querySelectorAll('option'))
      .map((o) => o.textContent);
    expect(options).toEqual(['Reassign to…', 'Blake Admin']);
  });

  it('R-3.1: after reassigning, waits for the new assignee before showing it', async () => {
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail('admin1', 'Task_verifyClaim', '1'))
      .mockResolvedValueOnce(detail('admin1', 'Task_verifyClaim', '1'))
      .mockResolvedValue(detail('handler1', 'Task_verifyClaim', '1'));
    vi.mocked(api.assignTask).mockResolvedValue(undefined);

    render(<TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} />);
    await userEvent.selectOptions(await screen.findByLabelText('Reassign to'), 'handler1');
    await userEvent.click(screen.getByRole('button', { name: 'Reassign' }));

    expect(await screen.findByText('Assignee: Casey Handler')).toBeInTheDocument();
    expect(screen.getByText('Reassigned to Casey Handler.')).toBeInTheDocument();
    expect(api.task).toHaveBeenCalledTimes(3);
  });
});
