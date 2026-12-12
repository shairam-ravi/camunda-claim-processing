import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimView, Notification, RequestSummary, TaskDetail, User } from './api';
import { UsersProvider } from './users';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    api: {
      task: vi.fn(), tasks: vi.fn(), notifications: vi.fn(), requests: vi.fn(), claimTask: vi.fn(), assignTask: vi.fn(),
      completeTask: vi.fn(), upload: vi.fn(), simulateEmail: vi.fn(), cancelRequest: vi.fn(),
    },
  };
});

const { api, ApiError } = await import('./api');
const { TaskPage } = await import('./components/TaskPage');
const { RequestsPage } = await import('./components/RequestsPage');
const { LiveProvider } = await import('./live');
const { ToastProvider } = await import('./components/ui');
const { POLL_MS } = await import('./usePolling');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const handler: User = { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' };
const users = [admin, handler];

const claim = (over: Partial<ClaimView> = {}): ClaimView => ({
  id: 1, claimNumber: 'CN-1', claimType: 'GENERIC', claimantName: 'Ann', claimantRef: null, amount: 10, currency: 'EUR',
  incidentDate: null, description: 'Taxi', status: 'RECEIVED', duplicateOf: null, routingMode: null, assignee: null,
  slaBreached: false, decision: null, decisionReason: null, decidedBy: null, defaultSla: 'PT4H', ...over,
});

const detail = (elementId: string, assignee: string, c: ClaimView): TaskDetail => ({
  task: {
    key: 7, elementId, name: elementId === 'Task_verifyClaim' ? 'Verify claim' : 'Triage claims', assignee,
    candidateGroups: [], processInstanceKey: 1, createdAt: '2026-12-12T10:00:00Z', requestId: 'REQ-1',
    claimId: elementId === 'Task_verifyClaim' ? '1' : null,
  },
  request: {
    referenceNo: 'REQ-1', channel: 'UPLOAD', sender: 'admin1', subject: null, status: 'TRIAGE', needsReview: false,
    triagedBy: 'admin1', approvedCount: null, rejectedCount: null,
  },
  claims: [c],
});

const request = (ref: string, status = 'TRIAGE'): RequestSummary => ({
  referenceNo: ref, channel: 'UPLOAD', sender: 'admin1', subject: null, status, needsReview: false,
  receivedAt: '2026-12-12T10:00:00Z', claimCount: 1, triagedBy: null, approvedCount: null, rejectedCount: null,
});

const overdue: Notification = {
  id: 1, recipient: 'admin1', type: 'TRIAGE_OVERDUE', ref: 'REQ-1', taskKey: 7, message: 'Triage overdue',
  createdAt: '2026-12-12T11:00:00Z', readAt: null,
};

/** Runs one poll cycle: every 5 s interval fires once. */
const pollOnce = () => act(async () => { vi.advanceTimersByTime(POLL_MS); });

function inShell(me: User, child: React.ReactNode) {
  render(
    <UsersProvider value={users}>
      <ToastProvider><LiveProvider username={me.username}>{child}</LiveProvider></ToastProvider>
    </UsersProvider>,
  );
}

describe('States: polling is silent (UI-SPEC 6, slice 9)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.mocked(api.tasks).mockResolvedValue([]);
    vi.mocked(api.requests).mockResolvedValue([request('REQ-1')]);
  });
  afterEach(() => vi.useRealTimers());

  it('UI-SPEC 6: a poll refresh keeps the triage selections and SLA edits', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('Task_triageClaims', 'admin1', claim()));
    vi.mocked(api.notifications).mockResolvedValueOnce([]).mockResolvedValueOnce([overdue]).mockResolvedValue([]);
    inShell(admin, <TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} />);

    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Route CN-1 to'), 'handler1');
    await user.click(screen.getByRole('button', { name: 'Edit SLA for CN-1' }));
    await user.type(screen.getByLabelText('SLA for CN-1'), '3');

    await pollOnce();
    // The poll brought new data (the overdue notification) and re-rendered the page...
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).closest('header')).toHaveTextContent('SLA breached'));
    // ...without touching what the admin entered.
    expect(screen.getByLabelText('Route CN-1 to')).toHaveValue('handler1');
    expect(screen.getByLabelText('SLA for CN-1')).toHaveValue('3');
  });

  it('UI-SPEC 6: a poll refresh keeps the decision and reason being written', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('Task_verifyClaim', 'handler1', claim({ status: 'ROUTED', assignee: 'handler1' })));
    vi.mocked(api.notifications).mockResolvedValue([]);
    inShell(handler, <TaskPage taskKey={7} me={handler} users={users} settleDelayMs={1} />);

    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /Reject/ }));
    await user.type(screen.getByLabelText('Reason'), 'Duplicate of CN-0');
    const calls = vi.mocked(api.requests).mock.calls.length;

    await pollOnce();
    await waitFor(() => expect(vi.mocked(api.requests).mock.calls.length).toBeGreaterThan(calls));
    expect(screen.getByRole('radio', { name: /Reject/ })).toBeChecked();
    expect(screen.getByLabelText('Reason')).toHaveValue('Duplicate of CN-0');
  });

  it('UI-SPEC 6: a poll refresh keeps the Requests filter and the rows loaded with Load more, and adds new rows', async () => {
    const many = Array.from({ length: 25 }, (_, i) => request(`REQ-${100 + i}`));
    vi.mocked(api.requests).mockResolvedValueOnce(many).mockResolvedValue([request('REQ-NEW'), ...many]);
    vi.mocked(api.notifications).mockResolvedValue([]);
    inShell(admin, <RequestsPage me={admin} />);

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    await user.click(screen.getByRole('button', { name: 'In progress · 25' }));
    await user.click(screen.getByRole('button', { name: 'Load more' }));

    await pollOnce();
    expect(await screen.findByRole('row', { name: /REQ-NEW/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'In progress · 26' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Showing 26 of 26')).toBeInTheDocument();
  });

  it('UI-SPEC 6: a failed poll keeps the rows on screen and adds an error banner with Retry, not a skeleton', async () => {
    vi.mocked(api.requests).mockResolvedValueOnce([request('REQ-1')]).mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValue([request('REQ-1')]);
    vi.mocked(api.notifications).mockResolvedValue([]);
    inShell(admin, <RequestsPage me={admin} />);
    await screen.findByRole('row', { name: /REQ-1/ });

    await pollOnce();
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't load requests: Failed to fetch");
    expect(screen.getByRole('row', { name: /REQ-1/ })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading requests' })).not.toBeInTheDocument();

    await userEvent.setup().click(within(banner).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

describe('States: errors and access (UI-SPEC 6, slice 9)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.notifications).mockResolvedValue([]);
    vi.mocked(api.requests).mockResolvedValue([]);
  });

  it('UI-SPEC 6: when My tasks cannot load, it says so with Retry instead of loading forever', async () => {
    const { TaskList } = await import('./components/TaskList');
    vi.mocked(api.tasks).mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue([]);
    inShell(handler, <TaskList scope="mine" me={handler} />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't load your tasks: Failed to fetch");
    expect(screen.queryByRole('status', { name: 'Loading your tasks' })).not.toBeInTheDocument();
    await userEvent.setup().click(within(banner).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Nothing assigned to you.')).toBeInTheDocument();
  });

  it('UI-SPEC 6: a task the user may not open (403) says so, with a way back and no Retry', async () => {
    vi.mocked(api.tasks).mockResolvedValue([]);
    vi.mocked(api.task).mockRejectedValue(new ApiError(403, 'handler1 may not see task 7'));
    inShell(handler, <TaskPage taskKey={7} me={handler} users={users} settleDelayMs={1} />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("You don't have access to this task. It belongs to someone else.");
    expect(within(banner).getByRole('link', { name: 'Back to my tasks' })).toHaveAttribute('href', '#/tasks');
    expect(within(banner).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
