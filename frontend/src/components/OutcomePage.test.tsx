import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimView, TaskDetail, User } from '../api';
import { UsersProvider } from '../users';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      task: vi.fn(), claimTask: vi.fn(), assignTask: vi.fn(), completeTask: vi.fn(), cancelRequest: vi.fn(),
      requests: vi.fn(), notifications: vi.fn(), tasks: vi.fn(),
    },
  };
});

const { api, ApiError } = await import('../api');
const { TaskPage } = await import('./TaskPage');
const { ToastProvider } = await import('./ui');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const admin2: User = { username: 'admin2', displayName: 'Blake Admin', role: 'ADMIN' };
const handler: User = { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' };
const users = [admin, admin2, handler];

const claim = (id: number, over: Partial<ClaimView> = {}): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: `Claimant ${id}`, claimantRef: null, amount: 100,
  currency: 'EUR', incidentDate: null, description: null, status: 'DECIDED', duplicateOf: null, routingMode: 'MANUAL',
  assignee: 'handler1', slaBreached: false, decision: 'APPROVED', decisionReason: 'Receipt matches',
  decidedBy: 'handler1', defaultSla: 'PT4H', ...over,
});

const claims = [
  claim(1, { amount: 865.5 }),
  claim(2, { amount: 10, currency: 'USD', routingMode: 'AUTO', assignee: null, decidedBy: 'system', decisionReason: 'Under limit' }),
  claim(3, { decision: 'REJECTED', decisionReason: 'No receipt', slaBreached: true }),
  claim(4, { routingMode: 'AUTO', assignee: null, decidedBy: 'admin1', decisionReason: 'Checked by hand' }),
  claim(5, { status: 'CANCELLED', routingMode: null, assignee: null, decision: null, decisionReason: null, decidedBy: null }),
];

const detail = (assignee = 'admin1'): TaskDetail => ({
  task: {
    key: 11, elementId: 'Task_approveOutcome', name: 'Approve request outcome', assignee, candidateGroups: [],
    processInstanceKey: 1, createdAt: '2026-12-12T10:00:00Z', requestId: 'REQ-1', claimId: null,
  },
  request: {
    referenceNo: 'REQ-1', channel: 'UPLOAD', sender: 'admin2', subject: null, status: 'AWAITING_APPROVAL',
    needsReview: false, triagedBy: 'admin1', approvedCount: null, rejectedCount: null,
  },
  claims,
});

function show(me: User = admin, d: TaskDetail = detail()) {
  vi.mocked(api.task).mockResolvedValue(d);
  render(
    <UsersProvider value={users}>
      <ToastProvider><TaskPage taskKey={11} me={me} users={users} settleDelayMs={1} /></ToastProvider>
    </UsersProvider>,
  );
}

const tile = (label: string) => screen.getByText(label, { selector: '.tile-label' }).closest('.tile')!;

describe('Approve request outcome (UI-SPEC 5.5, slice 7)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.location.hash = '#/task/11';
  });

  it('R-5.3: the header names the step, the request, who sent it and who triaged', async () => {
    show();
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Approve request outcome');
    expect(within(heading).getByText('REQ-1')).toHaveClass('mono-id');
    expect(screen.getByText('uploaded by Blake Admin · triaged by you · 5 claims')).toBeInTheDocument();
  });

  it('R-5.3: tiles count approvals and rejections, sum approved amounts per currency, and count late decisions', async () => {
    show();
    await screen.findByRole('heading', { level: 1 });
    expect(tile('Approved')).toHaveTextContent('3');
    expect(tile('Rejected')).toHaveTextContent('1');
    expect(tile('Approved amount')).toHaveTextContent('965.50 EUR · 10.00 USD');
    expect(tile('Decided late')).toHaveTextContent('1 of 4');
  });

  it('R-5.3: the table shows each decision, the reason, and who decided, with "Rules" for the rules', async () => {
    show();
    const table = await screen.findByRole('table', { name: 'Decisions' });
    const row = (n: string) => within(table).getByRole('row', { name: new RegExp(n) });
    expect(row('CN-1')).toHaveTextContent('Approved');
    expect(row('CN-1')).toHaveTextContent('Receipt matches');
    expect(row('CN-1')).toHaveTextContent('Casey Handler');
    expect(row('CN-1')).not.toHaveTextContent('handler1');
    expect(row('CN-2')).toHaveTextContent('Rules');
    expect(row('CN-3')).toHaveTextContent('Rejected');
    expect(row('CN-3')).toHaveTextContent('SLA breached');
    expect(row('CN-4')).toHaveTextContent('Avery AdminAfter rules were inconclusive');
    expect(within(table).queryByRole('row', { name: /CN-5/ })).not.toBeInTheDocument();
  });

  it('R-3.2: claims that were not routed are listed in one muted line', async () => {
    show();
    expect(await screen.findByText('Not routed at triage (cancelled): CN-5')).toBeInTheDocument();
  });

  it('R-3.3: the action bar warns that cancelling reverts the recorded decisions', async () => {
    show();
    expect(await screen.findByText(/Cancelling now reverts all 4 recorded decisions\./)).toBeInTheDocument();
    expect(screen.getByText(/Each claim returns to its earlier state and the revert is written to the audit log\./))
      .toBeInTheDocument();
  });

  it('R-3.3: Cancel request asks first, repeating the revert, and only then cancels', async () => {
    const user = userEvent.setup();
    vi.mocked(api.cancelRequest).mockResolvedValue(undefined);
    show();
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel request REQ-1?' });
    expect(dialog).toHaveTextContent('reverts all 4 recorded decisions');
    expect(api.cancelRequest).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    expect(api.cancelRequest).toHaveBeenCalledWith('REQ-1');
    expect(await screen.findByText(/Cancelling REQ-1\./)).toBeInTheDocument();
    expect(window.location.hash).toBe('#/tasks');
  });

  it('R-5.3: Approve outcome completes the task, then returns to My tasks with a toast', async () => {
    const user = userEvent.setup();
    vi.mocked(api.completeTask).mockResolvedValue(undefined);
    show();
    await user.click(await screen.findByRole('button', { name: 'Approve outcome' }));
    expect(api.completeTask).toHaveBeenCalledWith(11, {});
    expect(await screen.findByText('Outcome approved for REQ-1.')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/tasks');
  });

  it('DEC-20: the footnote does not promise to tell the sender', async () => {
    show();
    expect(await screen.findByText('Approving completes the request and records the outcome counts.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/sender is told/i);
  });

  it('R-6: someone who is not the assignee sees who can approve, and no actions', async () => {
    show(admin2, detail('admin1'));
    expect(await screen.findByText('Only Avery Admin can complete this task.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve outcome' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
  });

  it('UI-SPEC 6: a 409 on approve shows a banner with a way back', async () => {
    const user = userEvent.setup();
    vi.mocked(api.completeTask).mockRejectedValue(new ApiError(409, 'Task 11 is not assigned to admin1, but to admin2'));
    show();
    await user.click(await screen.findByRole('button', { name: 'Approve outcome' }));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Task 11 is not assigned to Avery Admin, but to Blake Admin');
    expect(within(banner).getByRole('link', { name: 'Back to my tasks' })).toBeInTheDocument();
  });
});
