import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification, TaskDetail, User } from '../api';
import { UsersProvider } from '../users';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      task: vi.fn(), claimTask: vi.fn(), assignTask: vi.fn(), completeTask: vi.fn(), notifications: vi.fn(),
      tasks: vi.fn(),
    },
  };
});

const { api, ApiError } = await import('../api');
const { TaskPage } = await import('./TaskPage');
const { LiveProvider } = await import('../live');
const { ToastProvider } = await import('./ui');

const admin: User = { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' };
const admin2: User = { username: 'admin2', displayName: 'Blake Admin', role: 'ADMIN' };
const users: User[] = [admin, { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' }];

const detail = (assignee: string | null, elementId = 'Task_triageClaims', claimId: string | null = null): TaskDetail => ({
  task: {
    key: 7, elementId, name: elementId === 'Task_verifyClaim' ? 'Verify claim' : 'Triage claims', assignee, candidateGroups: ['claims-admins'],
    processInstanceKey: 1, createdAt: '2026-12-12T10:00:00Z', requestId: 'REQ-1', claimId,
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

function show(me: User = admin, all: User[] = users) {
  return render(
    <UsersProvider value={all}>
      <ToastProvider><TaskPage taskKey={7} me={me} users={all} settleDelayMs={1} /></ToastProvider>
    </UsersProvider>,
  );
}

describe('TaskPage (R-3, R-6)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.location.hash = '#/task/7';
  });

  it('R-6: triage is read-only until claimed; after claiming, waits until Camunda search shows the new assignee', async () => {
    // Camunda's search side lags behind its commands (DEC-18): the first reads still say unassigned.
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail(null)) // page load
      .mockResolvedValueOnce(detail(null)) // just after the claim: stale
      .mockRejectedValueOnce(new ApiError(404, 'No open task 7')) // briefly ASSIGNING (listener running)
      .mockResolvedValue(detail('admin1'));
    vi.mocked(api.claimTask).mockResolvedValue(undefined);

    show();
    expect(await screen.findByLabelText('Route CN-1 to')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Claim task' }));

    await waitFor(() => expect(screen.getByLabelText('Route CN-1 to')).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Complete triage' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(api.task).toHaveBeenCalledTimes(4);
  });

  it('UI-SPEC 5.3: the header names the task and the request, and how it arrived', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    show();
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Triage claims');
    expect(within(heading).getByText('REQ-1')).toHaveClass('mono-id');
    expect(screen.getByText(/1 claim · uploaded by Avery Admin/)).toBeInTheDocument();
  });

  it('R-2: the task page shows the assignee and the candidate group separately', async () => {
    vi.mocked(api.task).mockResolvedValue(detail(null));
    const { unmount } = show();

    expect(await screen.findByText('Assignee: unassigned')).toBeInTheDocument();
    expect(screen.getByText('Group: claims-admins')).toBeInTheDocument();
    unmount();

    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    show();
    expect(await screen.findByText('Assignee: Avery Admin')).toBeInTheDocument(); // name, not user id
    expect(screen.getByText('Group: claims-admins')).toBeInTheDocument();
  });

  it('U-1: people are shown by name: the sender, and who decided each claim', async () => {
    const d = detail('admin1', 'Task_approveOutcome');
    d.claims[0] = { ...d.claims[0], status: 'DECIDED', decision: 'APPROVED', decidedBy: 'handler1' };
    vi.mocked(api.task).mockResolvedValue(d);

    show();

    expect(await screen.findByText(/uploaded by Avery Admin/)).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /CN-1/ });
    expect(row).toHaveTextContent('Casey Handler');
    expect(row).not.toHaveTextContent('handler1');
  });

  it('U-1: a sender who is not an app user, like an email address, is shown as is', async () => {
    const d = detail(null);
    d.request = { ...d.request, sender: 'claims@partner.example.com', channel: 'EMAIL' };
    vi.mocked(api.task).mockResolvedValue(d);

    show();

    expect(await screen.findByText(/received by email from claims@partner\.example\.com/)).toBeInTheDocument();
  });

  it('R-3, R-5.3: an admin step can only be reassigned to admins', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));

    show(admin, [...users, admin2]);

    const options = Array.from((await screen.findByLabelText('Reassign to')).querySelectorAll('option'))
      .map((o) => o.textContent);
    expect(options).toEqual(['Reassign to…', 'Blake Admin']);
  });

  it('R-3.1: reassigning asks first, then waits for the new assignee before showing it', async () => {
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail('admin1', 'Task_verifyClaim', '1'))
      .mockResolvedValueOnce(detail('admin1', 'Task_verifyClaim', '1'))
      .mockResolvedValue(detail('handler1', 'Task_verifyClaim', '1'));
    vi.mocked(api.assignTask).mockResolvedValue(undefined);

    show();
    await userEvent.selectOptions(await screen.findByLabelText('Reassign to'), 'handler1');
    await userEvent.click(screen.getByRole('button', { name: 'Reassign' }));
    const dialog = screen.getByRole('dialog', { name: 'Reassign to Casey Handler?' });
    expect(api.assignTask).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reassign' }));

    expect(await screen.findByText('Assignee: Casey Handler')).toBeInTheDocument();
    expect(screen.getByText('Reassigned to Casey Handler.')).toBeInTheDocument();
    expect(api.assignTask).toHaveBeenCalledWith(7, 'handler1');
    expect(api.task).toHaveBeenCalledTimes(3);
  });

  it('R-3: completing triage returns to My tasks with a toast naming who will be notified', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    vi.mocked(api.completeTask).mockResolvedValue(undefined);
    show();
    await userEvent.selectOptions(await screen.findByLabelText('Route CN-1 to'), 'handler1');
    await userEvent.click(screen.getByRole('button', { name: 'Complete triage' }));

    expect(api.completeTask).toHaveBeenCalledWith(7, { routes: [{ claimId: 1, mode: 'MANUAL', assignee: 'handler1' }] });
    expect(await screen.findByText('Triage complete for REQ-1. Casey Handler will be notified.')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/tasks');
  });

  it('R-3.2: rejecting the whole request completes triage with no routes', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    vi.mocked(api.completeTask).mockResolvedValue(undefined);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Reject whole request…' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reject request' }));

    expect(api.completeTask).toHaveBeenCalledWith(7, { routes: [] });
    expect(await screen.findByText('Request REQ-1 rejected. No claims were routed.')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/tasks');
  });

  it('UI-SPEC 5.3: a 409 shows a banner, with people by name, and a way back to My tasks', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    vi.mocked(api.completeTask).mockRejectedValue(new ApiError(409, 'Task 7 is not assigned to admin1, but to admin2'));
    show(admin, [...users, admin2]);
    await userEvent.click(await screen.findByRole('button', { name: 'Complete triage' }));

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Task 7 is not assigned to Avery Admin, but to Blake Admin');
    expect(within(banner).getByRole('link', { name: 'Back to my tasks' })).toHaveAttribute('href', '#/tasks');
    expect(window.location.hash).toBe('#/task/7');
  });

  it('UI-SPEC 5.3: a task completed by someone else meanwhile (404) gets the same banner', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    vi.mocked(api.completeTask).mockRejectedValue(new ApiError(404, 'No open task 7'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Complete triage' }));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('This task is no longer open. Someone may have completed it a moment ago.');
    expect(within(banner).getByRole('link', { name: 'Back to my tasks' })).toBeInTheDocument();
  });

  it('UI-SPEC 5.3: a 400 about one claim appears under that claim; any other 400 in a banner', async () => {
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    vi.mocked(api.completeTask)
      .mockRejectedValueOnce(new ApiError(400, 'Claim 1: handler9 is not an active user'))
      .mockRejectedValueOnce(new ApiError(400, 'Routes are required'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Complete triage' }));
    expect(await within(screen.getByRole('row', { name: /CN-1/ })).findByText('handler9 is not an active user'))
      .toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Complete triage' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Routes are required');
  });

  it('R-7: the header shows SLA breached when the triage-overdue notification for this task arrived', async () => {
    const overdue: Notification = {
      id: 1, recipient: 'admin1', type: 'TRIAGE_OVERDUE', ref: 'REQ-1', taskKey: 7, message: 'Triage overdue',
      createdAt: '2026-12-12T11:00:00Z', readAt: null,
    };
    vi.mocked(api.task).mockResolvedValue(detail('admin1'));
    vi.mocked(api.notifications).mockResolvedValueOnce([overdue]).mockResolvedValue([]);
    vi.mocked(api.tasks).mockResolvedValue([]);
    render(
      <UsersProvider value={users}>
        <ToastProvider>
          <LiveProvider username="admin1"><TaskPage taskKey={7} me={admin} users={users} settleDelayMs={1} /></LiveProvider>
        </ToastProvider>
      </UsersProvider>,
    );
    const heading = await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(heading.closest('header')).toHaveTextContent(/SLA breached/));
  });

  it('UI-SPEC 6: a failed claim shows a banner, with people by name', async () => {
    vi.mocked(api.task).mockResolvedValue(detail(null));
    vi.mocked(api.claimTask).mockRejectedValue(new ApiError(409, 'Task 7 is already assigned to admin2'));
    show(admin, [...users, admin2]);
    await userEvent.click(await screen.findByRole('button', { name: 'Claim task' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Task 7 is already assigned to Blake Admin');
  });
});
