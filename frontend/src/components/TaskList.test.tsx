import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification, RequestSummary, Task, User } from '../api';
import { UsersProvider } from '../users';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { tasks: vi.fn(), requests: vi.fn(), notifications: vi.fn(), claimTask: vi.fn() } };
});

const { api } = await import('../api');
const { TaskList } = await import('./TaskList');
const { LiveProvider } = await import('../live');
const { ToastProvider } = await import('./ui');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const handler: User = { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' };
const users = [admin, handler];

const task = (key: number, name: string, assignee: string | null, opts: Partial<Task> = {}): Task => ({
  key, elementId: name === 'Triage claims' ? 'Task_triageClaims' : 'Task_verifyClaim', name, assignee,
  candidateGroups: name === 'Triage claims' ? ['claims-admins'] : [], processInstanceKey: 1,
  createdAt: '2026-12-12T10:00:00Z', requestId: `REQ-${key}`, claimId: null, ...opts,
});

const summary = (referenceNo: string, claimCount: number): RequestSummary => ({
  referenceNo, channel: 'UPLOAD', sender: 'admin1', subject: null, status: 'TRIAGE', needsReview: false,
  receivedAt: '2026-12-12T10:00:00Z', claimCount, triagedBy: null, approvedCount: null, rejectedCount: null,
});

const breach = (id: number, taskKey: number): Notification => ({
  id, recipient: 'admin1', type: 'SLA_BREACH', ref: 'REQ', taskKey, message: 'SLA breached',
  createdAt: '2026-12-12T11:00:00Z', readAt: null,
});

let mine: Task[] = [];
let everyone: Task[] = [];

function show(me: User, scope: 'mine' | 'all') {
  render(
    <UsersProvider value={users}>
      <ToastProvider>
        <LiveProvider username={me.username}><TaskList scope={scope} me={me} /></LiveProvider>
      </ToastProvider>
    </UsersProvider>,
  );
}

const taskNames = (region: HTMLElement) =>
  within(region).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('link')[0].textContent);

describe('My tasks (UI-SPEC 5.2, slice 4)', () => {
  beforeEach(() => {
    mine = [];
    everyone = [];
    vi.mocked(api.tasks).mockReset().mockImplementation(async (scope) => (scope === 'mine' ? mine : everyone));
    vi.mocked(api.requests).mockReset().mockResolvedValue([]);
    vi.mocked(api.notifications).mockReset().mockResolvedValue([]);
    vi.mocked(api.claimTask).mockReset().mockResolvedValue(undefined);
  });

  it('R-2: unclaimed group tasks and tasks assigned to you are separate groups', async () => {
    mine = [task(1, 'Triage claims', null), task(2, 'Verify claim', 'admin1')];
    show(admin, 'mine');
    const unclaimed = await screen.findByRole('region', { name: 'Unclaimed in claims-admins' });
    const assigned = screen.getByRole('region', { name: 'Assigned to you' });
    expect(within(unclaimed).getByRole('row', { name: /REQ-1/ })).toBeInTheDocument();
    expect(within(assigned).getByRole('row', { name: /REQ-2/ })).toBeInTheDocument();
    expect(within(assigned).queryByRole('row', { name: /REQ-1/ })).not.toBeInTheDocument();
  });

  it('UI-SPEC 5.2: the unclaimed group shows 3 rows, then "Show N more"', async () => {
    const user = userEvent.setup();
    mine = [1, 2, 3, 4, 5].map((k) => task(k, 'Triage claims', null));
    show(admin, 'mine');
    const unclaimed = await screen.findByRole('region', { name: 'Unclaimed in claims-admins' });
    expect(within(unclaimed).getAllByRole('row')).toHaveLength(4); // header + 3
    await user.click(within(unclaimed).getByRole('button', { name: 'Show 2 more' }));
    expect(within(unclaimed).getAllByRole('row')).toHaveLength(6);
  });

  it('UI-SPEC 5.2: the expand control is a visible outlined button that says what is hidden and its state', async () => {
    const user = userEvent.setup();
    mine = [1, 2, 3, 4].map((k) => task(k, 'Triage claims', null));
    show(admin, 'mine');
    const unclaimed = await screen.findByRole('region', { name: 'Unclaimed in claims-admins' });
    expect(within(unclaimed).getByText('Showing 3 of 4')).toBeInTheDocument();
    const more = within(unclaimed).getByRole('button', { name: 'Show 1 more' });
    expect(more).toHaveClass('btn--secondary');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(within(unclaimed).getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(unclaimed).queryByText(/^Showing/)).not.toBeInTheDocument();
  });

  it('R-2: Claim assigns the group task to the acting user and refreshes the list', async () => {
    const user = userEvent.setup();
    mine = [task(1, 'Triage claims', null)];
    show(admin, 'mine');
    const unclaimed = await screen.findByRole('region', { name: 'Unclaimed in claims-admins' });
    const calls = vi.mocked(api.tasks).mock.calls.length;
    await user.click(within(unclaimed).getByRole('button', { name: 'Claim Triage claims for REQ-1' }));
    expect(api.claimTask).toHaveBeenCalledWith(1);
    await waitFor(() => expect(vi.mocked(api.tasks).mock.calls.length).toBeGreaterThan(calls));
    expect(await screen.findByText('You claimed Triage claims for REQ-1.')).toBeInTheDocument();
  });

  it('R-7: assigned tasks are sorted breached first, then oldest first (no due times in the API, DEC-20)', async () => {
    mine = [
      task(1, 'Verify claim', 'admin1', { createdAt: '2026-12-12T09:00:00Z' }),
      task(2, 'Approve request outcome', 'admin1', { createdAt: '2026-12-12T08:00:00Z' }),
      task(3, 'Review claim manually', 'admin1', { createdAt: '2026-12-12T10:00:00Z' }),
    ];
    vi.mocked(api.notifications).mockResolvedValueOnce([breach(1, 3)]).mockResolvedValue([]);
    show(admin, 'mine');
    const assigned = await screen.findByRole('region', { name: 'Assigned to you' });
    await waitFor(() => expect(within(assigned).getAllByRole('row')[1]).toHaveTextContent('SLA breached'));
    expect(taskNames(assigned)).toEqual(['Review claim manually', 'Approve request outcome', 'Verify claim']);
  });

  it('UI-SPEC 5.2: a row shows the request reference and its claim count, when the request is known', async () => {
    mine = [task(1, 'Verify claim', 'admin1'), task(2, 'Verify claim', 'admin1')];
    vi.mocked(api.requests).mockResolvedValue([summary('REQ-1', 3)]);
    show(admin, 'mine');
    const assigned = await screen.findByRole('region', { name: 'Assigned to you' });
    await waitFor(() => expect(within(assigned).getByRole('row', { name: /REQ-1/ })).toHaveTextContent('3 claims'));
    expect(within(assigned).getByText('REQ-1')).toHaveClass('mono-id');
    expect(within(assigned).getByRole('row', { name: /REQ-2/ })).not.toHaveTextContent('claims');
  });

  it('R-6: handlers see only their own tasks; with none, they are told so', async () => {
    mine = [];
    show(handler, 'mine');
    expect(await screen.findByText('Nothing assigned to you.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Unclaimed/ })).not.toBeInTheDocument();
  });
});

describe('All tasks (UI-SPEC 5.2, slice 4)', () => {
  beforeEach(() => {
    mine = [];
    everyone = [
      task(1, 'Triage claims', null),
      task(2, 'Triage claims', 'admin1'),
      task(3, 'Verify claim', 'handler1'),
    ];
    vi.mocked(api.tasks).mockReset().mockImplementation(async (scope) => (scope === 'mine' ? mine : everyone));
    vi.mocked(api.requests).mockReset().mockResolvedValue([]);
    vi.mocked(api.notifications).mockReset().mockResolvedValue([]);
  });

  it('R-2: assignee and group are separate columns; people are shown by name', async () => {
    show(admin, 'all');
    const table = await screen.findByRole('table', { name: 'All tasks' });
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Task', 'Request', 'Assignee', 'Group', 'Created']);
    // getAllByRole('cell') leaves out the row header (Task): Request, Assignee, Group, Created
    const cells = (ref: string) => within(within(table).getByRole('row', { name: new RegExp(ref) })).getAllByRole('cell')
      .map((c) => c.textContent);
    expect(cells('REQ-1').slice(1, 3)).toEqual(['—', 'claims-admins']);
    expect(cells('REQ-2').slice(1, 3)).toEqual(['Avery Admin', 'claims-admins']);
    expect(cells('REQ-3').slice(1, 3)).toEqual(['Casey Handler', '—']);
  });

  it('UI-SPEC 5.2: filters All, Unassigned and Mine, with counts', async () => {
    const user = userEvent.setup();
    show(admin, 'all');
    const table = await screen.findByRole('table', { name: 'All tasks' });
    const filters = screen.getByRole('group', { name: 'Filter tasks' });
    expect(within(filters).getByRole('button', { name: 'All · 3' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(filters).getByRole('button', { name: 'Unassigned · 1' }));
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByRole('row', { name: /REQ-1/ })).toBeInTheDocument();
    await user.click(within(filters).getByRole('button', { name: 'Mine · 1' }));
    expect(within(table).getByRole('row', { name: /REQ-2/ })).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(2);
  });

describe('Sorting task lists (slice 10)', () => {
  beforeEach(() => {
    vi.mocked(api.tasks).mockReset().mockImplementation(async (scope) => (scope === 'mine' ? mine : everyone));
    vi.mocked(api.requests).mockReset().mockResolvedValue([]);
    vi.mocked(api.notifications).mockReset().mockResolvedValue([]);
  });

  it('slice 10: All tasks sorts by assignee name, not user id', async () => {
    const user = userEvent.setup();
    everyone = [
      task(1, 'Verify claim', 'handler1'), // Casey Handler
      task(2, 'Verify claim', 'admin1'), // Avery Admin
      task(3, 'Triage claims', null),
    ];
    show(admin, 'all');
    const table = await screen.findByRole('table', { name: 'All tasks' });
    await user.click(within(table).getByRole('button', { name: /^Assignee/ }));
    const assignees = () => within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent);
    expect(assignees()).toEqual(['Avery Admin', 'Casey Handler', '—']);
    await user.click(within(table).getByRole('button', { name: /^Assignee/ }));
    expect(assignees()).toEqual(['Casey Handler', 'Avery Admin', '—']);
  });

  it('slice 10: each My tasks group sorts on its own; the other keeps its order', async () => {
    const user = userEvent.setup();
    mine = [
      task(1, 'Triage claims', null), task(2, 'Triage claims', null),
      task(3, 'Verify claim', 'admin1', { requestId: 'REQ-Z' }),
      task(4, 'Approve request outcome', 'admin1', { requestId: 'REQ-M' }),
    ];
    show(admin, 'mine');
    const assigned = await screen.findByRole('region', { name: 'Assigned to you' });
    const unclaimed = screen.getByRole('region', { name: 'Unclaimed in claims-admins' });
    await user.click(within(assigned).getByRole('button', { name: /^Task/ }));
    expect(taskNames(assigned)).toEqual(['Approve request outcome', 'Verify claim']);
    await user.click(within(assigned).getByRole('button', { name: /^Request/ }));
    await user.click(within(assigned).getByRole('button', { name: /^Request/ }));
    expect(taskNames(assigned)).toEqual(['Verify claim', 'Approve request outcome']); // REQ-Z first
    expect(within(unclaimed).getAllByRole('columnheader').some((h) => h.hasAttribute('aria-sort'))).toBe(false);
  });
});
});
