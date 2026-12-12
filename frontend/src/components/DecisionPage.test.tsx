import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimView, RequestSummary, TaskDetail, User } from '../api';
import { UsersProvider } from '../users';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      task: vi.fn(), claimTask: vi.fn(), assignTask: vi.fn(), completeTask: vi.fn(), requests: vi.fn(),
      notifications: vi.fn(), tasks: vi.fn(),
    },
  };
});

const { api, ApiError } = await import('../api');
const { TaskPage } = await import('./TaskPage');
const { ToastProvider } = await import('./ui');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const handler: User = { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' };
const handler2: User = { username: 'handler2', displayName: 'Drew Handler', role: 'HANDLER' };
const users = [admin, handler, handler2];

const claim = (id: number, over: Partial<ClaimView> = {}): ClaimView => ({
  id, claimNumber: `CN-${id}`, claimType: 'GENERIC', claimantName: `Claimant ${id}`, claimantRef: 'POL-77', amount: 1450,
  currency: 'EUR', incidentDate: '2026-12-09', description: 'Hotel, two nights', status: 'ROUTED', duplicateOf: null,
  routingMode: 'MANUAL', assignee: 'handler1', slaBreached: false, decision: null, decisionReason: null, decidedBy: null,
  defaultSla: 'PT4H', ...over,
});

const detail = (assignee: string, elementId = 'Task_verifyClaim', claims: ClaimView[] = [claim(1)]): TaskDetail => ({
  task: {
    key: 9, elementId, name: elementId === 'Task_reviewClaim' ? 'Review claim manually' : 'Verify claim', assignee,
    candidateGroups: [], processInstanceKey: 1, createdAt: '2026-12-12T10:00:00Z', requestId: 'REQ-1', claimId: '1',
  },
  request: {
    referenceNo: 'REQ-1', channel: 'UPLOAD', sender: 'admin1', subject: null, status: 'IN_VERIFICATION',
    needsReview: false, triagedBy: 'admin1', approvedCount: null, rejectedCount: null,
  },
  claims,
});

const summary: RequestSummary = {
  referenceNo: 'REQ-1', channel: 'UPLOAD', sender: 'admin1', subject: null, status: 'IN_VERIFICATION', needsReview: false,
  receivedAt: '2026-12-12T09:00:00Z', claimCount: 1, triagedBy: 'admin1', approvedCount: null, rejectedCount: null,
};

function show(me: User, d: TaskDetail) {
  vi.mocked(api.task).mockResolvedValue(d);
  render(
    <UsersProvider value={users}>
      <ToastProvider><TaskPage taskKey={9} me={me} users={users} settleDelayMs={1} /></ToastProvider>
    </UsersProvider>,
  );
}

describe('Verify claim / Review claim manually (UI-SPEC 5.4, slice 6)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.requests).mockResolvedValue([summary]);
    window.location.hash = '#/task/9';
  });

  it('R-5.2: the header names the task and claim, its type, and who routed it', async () => {
    show(handler, detail('handler1'));
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Verify claim');
    expect(within(heading).getByText('CN-1')).toHaveClass('mono-id');
    expect(screen.getByText('GENERIC')).toBeInTheDocument();
    expect(screen.getByText('Hotel, two nights', { selector: '.task-subtitle' })).toBeInTheDocument();
    expect(screen.getByText('Routed by Avery Admin')).toBeInTheDocument();
    expect(screen.getByText('Assignee: Casey Handler')).toBeInTheDocument();
  });

  it('R-5.2: submit stays disabled, with the reason shown, until a decision and a reason are given', async () => {
    const user = userEvent.setup();
    show(handler, detail('handler1'));
    const submit = await screen.findByRole('button', { name: 'Submit decision' });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription('Choose Approve or Reject, and enter a reason.');

    await user.click(screen.getByRole('radio', { name: /Approve/ }));
    expect(screen.getByRole('button', { name: 'Submit approval' })).toHaveAccessibleDescription('Enter a reason.');
    await user.click(screen.getByRole('radio', { name: /Reject/ }));
    expect(screen.getByRole('button', { name: 'Submit rejection' })).toBeDisabled();
    await user.type(screen.getByLabelText('Reason'), '   ');
    expect(screen.getByRole('button', { name: 'Submit rejection' })).toBeDisabled();
    await user.type(screen.getByLabelText('Reason'), 'No receipt');
    expect(screen.getByRole('button', { name: 'Submit rejection' })).toBeEnabled();
  });

  it('R-5.2: submitting sends the decision and trimmed reason, then returns to My tasks with a toast', async () => {
    const user = userEvent.setup();
    vi.mocked(api.completeTask).mockResolvedValue(undefined);
    show(handler, detail('handler1'));
    await user.click(await screen.findByRole('radio', { name: /Approve/ }));
    await user.type(screen.getByLabelText('Reason'), '  Receipt matches  ');
    await user.click(screen.getByRole('button', { name: 'Submit approval' }));
    expect(api.completeTask).toHaveBeenCalledWith(9, { decision: 'APPROVED', reason: 'Receipt matches' });
    expect(await screen.findByText('Approval submitted for CN-1.')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/tasks');
  });

  it('R-5.2: the reason helper and the footnote say when the decision counts and who signs off', async () => {
    show(handler, detail('handler1'));
    expect(await screen.findByText('Required. Shown in the audit log and to the admin.')).toBeInTheDocument();
    expect(screen.getByText(
      'Your decision is recorded when the whole request finishes verification, then Avery Admin signs off the outcome.',
    )).toBeInTheDocument();
  });

  it('R-6: someone who is not the assignee sees who can complete it, not the decision form', async () => {
    show(admin, detail('handler1'));
    expect(await screen.findByText('Only Casey Handler can complete this task.')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Reassign to')).toBeInTheDocument(); // admins can move it
  });

  it('R-7: an SLA banner appears only when the claim is breached, in calm wording', async () => {
    show(handler, detail('handler1', 'Task_verifyClaim', [claim(1, { slaBreached: true })]));
    const banner = await screen.findByRole('status', { name: 'SLA breached' });
    expect(banner).toHaveTextContent(
      'SLA breached. You and the admin who assigned it were notified. You can still decide; it stays marked as SLA breached.',
    );
  });

  it('R-7: no SLA banner when the claim is on time', async () => {
    show(handler, detail('handler1'));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('status', { name: 'SLA breached' })).not.toBeInTheDocument();
  });

  it('R-5.1: manual review says the rules were inconclusive for the claim type', async () => {
    show(admin, detail('admin1', 'Task_reviewClaim'));
    expect(await screen.findByText('Rules result: inconclusive for GENERIC')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review claim manually');
  });

  it('UI-SPEC 5.4: the claim panel shows the amount, the incident date and how long before the request it was', async () => {
    show(handler, detail('handler1'));
    const panel = await screen.findByRole('region', { name: 'Claim' });
    expect(panel).toHaveTextContent('1,450.00 EUR');
    await waitFor(() => expect(panel).toHaveTextContent('9 Dec 2026 · 3 days before the request'));
    expect(within(panel).getByText('POL-77')).toHaveClass('mono-id');
  });

  it('UI-SPEC 5.4: the request panel lists the other claims with who has them and their SLA state', async () => {
    show(handler, detail('handler1', 'Task_verifyClaim', [
      claim(1),
      claim(2, { routingMode: 'AUTO', assignee: null }),
      claim(3, { assignee: 'handler2', slaBreached: true }),
      claim(4, { status: 'CANCELLED', routingMode: null, assignee: null }),
    ]));
    const panel = await screen.findByRole('region', { name: 'Request' });
    expect(within(panel).getByText('REQ-1')).toHaveClass('mono-id');
    const item = (n: string) => within(panel).getByText(n).closest('li')!;
    expect(item('CN-1')).toHaveTextContent('This claim');
    expect(item('CN-2')).toHaveTextContent('Rules');
    expect(item('CN-3')).toHaveTextContent('Drew Handler');
    expect(item('CN-3')).toHaveTextContent('SLA breached');
    expect(item('CN-4')).toHaveTextContent('Not routed');
  });

  it('UI-SPEC 5.4: a 409 shows a banner with a way back to My tasks', async () => {
    const user = userEvent.setup();
    vi.mocked(api.completeTask).mockRejectedValue(new ApiError(409, 'Task 9 is not assigned to handler1, but to handler2'));
    show(handler, detail('handler1'));
    await user.click(await screen.findByRole('radio', { name: /Reject/ }));
    await user.type(screen.getByLabelText('Reason'), 'No receipt');
    await user.click(screen.getByRole('button', { name: 'Submit rejection' }));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Task 9 is not assigned to Casey Handler, but to Drew Handler');
    expect(within(banner).getByRole('link', { name: 'Back to my tasks' })).toBeInTheDocument();
  });
});
