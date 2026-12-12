import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification, Task, User } from './api';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, api: { users: vi.fn(), tasks: vi.fn(), notifications: vi.fn(), requests: vi.fn(), task: vi.fn() } };
});

const { api, actingUser } = await import('./api');
const { App } = await import('./App');

const users: User[] = [
  { username: 'admin1', displayName: 'Avery Admin', role: 'ADMIN' },
  { username: 'handler1', displayName: 'Casey Handler', role: 'HANDLER' },
];

const task = (key: number): Task => ({
  key, elementId: 'Task_verifyClaim', name: 'Verify claim', assignee: 'admin1', candidateGroups: [],
  processInstanceKey: 1, createdAt: '2026-12-12T10:00:00Z', requestId: 'REQ-1', claimId: '1',
});

const note = (id: number): Notification => ({
  id, recipient: 'admin1', type: 'TASK_ASSIGNED', ref: 'REQ-1', taskKey: 7,
  message: `Assigned to you: note ${id}`, createdAt: '2026-12-12T10:00:00Z', readAt: null,
});

function start(as: string, hash: string) {
  localStorage.clear();
  actingUser.set(as);
  window.location.hash = hash;
  render(<App />);
}

const mainNav = () => screen.getByRole('navigation', { name: 'Main' });

describe('App shell (UI-SPEC 3, slice 1)', () => {
  beforeEach(() => {
    vi.mocked(api.users).mockResolvedValue(users);
    vi.mocked(api.tasks).mockResolvedValue([task(1), task(2), task(3)]);
    vi.mocked(api.notifications).mockReset();
    vi.mocked(api.notifications).mockResolvedValueOnce([note(1), note(2)]).mockResolvedValue([]);
    vi.mocked(api.requests).mockResolvedValue([]);
  });

  it('U-1: the side menu shows Requests, My tasks and, for admins, All tasks', async () => {
    start('admin1', '#/tasks');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: /^Requests/ })).toHaveAttribute('href', '#/requests');
    expect(within(nav).getByRole('link', { name: /^My tasks/ })).toHaveAttribute('href', '#/tasks');
    expect(within(nav).getByRole('link', { name: /^All tasks/ })).toHaveAttribute('href', '#/tasks/all');
  });

  it('U-1: handlers do not get the All tasks item', async () => {
    start('handler1', '#/tasks');
    await screen.findByRole('navigation', { name: 'Main' });
    expect(within(mainNav()).queryByRole('link', { name: /^All tasks/ })).not.toBeInTheDocument();
  });

  it('U-1: the active item carries aria-current="page", the others do not', async () => {
    start('admin1', '#/tasks');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: /^My tasks/ })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: /^Requests/ })).not.toHaveAttribute('aria-current');
  });

  it('R-6: My tasks shows the number of open tasks for the acting user', async () => {
    start('admin1', '#/requests');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByRole('link', { name: 'My tasks, 3 open' })).toBeInTheDocument();
  });

  it('R-4: the bell label states the unread count', async () => {
    start('admin1', '#/tasks');
    expect(await screen.findByRole('button', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
  });

  it('U-1: a handler opening All tasks is told it is admin-only, with a way back', async () => {
    start('handler1', '#/tasks/all');
    expect(await screen.findByText('Only admins can see this page.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to My tasks' })).toHaveAttribute('href', '#/tasks');
  });

  it('R-6: the old #/all-tasks address still opens All tasks', async () => {
    start('admin1', '#/all-tasks');
    expect(await screen.findByRole('heading', { name: 'All tasks' })).toBeInTheDocument();
    expect(within(mainNav()).getByRole('link', { name: /^All tasks/ })).toHaveAttribute('aria-current', 'page');
  });

  it('UI-SPEC 4: a task page breadcrumb shows its place in My tasks and links to the next one', async () => {
    vi.mocked(api.task).mockReturnValue(new Promise(() => {})); // the page body is not under test
    start('admin1', '#/task/2');
    const crumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(await within(crumb).findByText('Task 2 of 3')).toBeInTheDocument();
    expect(within(crumb).getByRole('link', { name: 'Next task' })).toHaveAttribute('href', '#/task/3');
    expect(within(crumb).getByRole('link', { name: /My tasks/ })).toHaveAttribute('href', '#/tasks');
  });

  it('UI-SPEC 4: the last task in My tasks has no Next link', async () => {
    vi.mocked(api.task).mockReturnValue(new Promise(() => {}));
    start('admin1', '#/task/3');
    const crumb = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(await within(crumb).findByText('Task 3 of 3')).toBeInTheDocument();
    expect(within(crumb).queryByRole('link', { name: 'Next task' })).not.toBeInTheDocument();
  });

  it('UI-SPEC 6: if the users cannot load, the shell says so with Retry, and Retry recovers', async () => {
    vi.mocked(api.users).mockReset().mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(users);
    start('admin1', '#/tasks');
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("Can't reach the backend: Failed to fetch");
    await userEvent.click(within(banner).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });
});
