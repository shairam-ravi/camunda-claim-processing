import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '../api';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { notifications: vi.fn(), tasks: vi.fn() } };
});

const { api } = await import('../api');
const { NotificationBell } = await import('./NotificationBell');
const { LiveProvider } = await import('../live');

const DAY = 24 * 60 * 60 * 1000;
const today = new Date().toISOString();
const yesterday = new Date(Date.now() - DAY).toISOString();

const note = (id: number, type: string, over: Partial<Notification> = {}): Notification => ({
  id, recipient: 'admin1', type, ref: `REQ-${id}`, taskKey: 100 + id, message: `Message ${id}`, createdAt: today,
  readAt: null, ...over,
});

const created = note(1, 'TASK_CREATED', { message: 'New task for your group: Triage claims' });
const assigned = note(2, 'TASK_ASSIGNED', { message: 'Assigned to you: Verify claim', createdAt: yesterday });
const breach = note(3, 'SLA_BREACH', { message: 'SLA breached: Verify claim', createdAt: '2025-03-01T12:00:00Z' });
const overdue = note(4, 'TRIAGE_OVERDUE', { message: 'Triage overdue: Triage claims' });

function mount(items: Notification[]) {
  vi.mocked(api.notifications).mockReset().mockResolvedValueOnce(items).mockResolvedValue([]);
  return render(
    <div>
      <p>Somewhere else on the page</p>
      <LiveProvider username="admin1"><NotificationBell username="admin1" /></LiveProvider>
    </div>,
  );
}

async function open(unread: number) {
  await userEvent.click(await screen.findByRole('button', { name: `Notifications, ${unread} unread` }));
  return screen.getByRole('region', { name: 'Notifications' });
}

describe('Notifications panel (R-4, UI-SPEC 5.6, slice 8)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.tasks).mockResolvedValue([]);
    window.location.hash = '#/tasks';
  });

  it('R-4: opening the panel does not mark anything read', async () => {
    mount([created, assigned]);
    await open(2);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
  });

  it('R-4: clicking an item opens its task, marks it read and closes the panel', async () => {
    mount([created, assigned]);
    const panel = await open(2);
    await userEvent.click(within(panel).getByRole('link', { name: /Assigned to you/ }));
    expect(window.location.hash).toBe('#/task/102');
    expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
  });

  it('R-4: Mark all read clears the count, and it stays read after a reload', async () => {
    const { unmount } = mount([created, assigned]);
    const panel = await open(2);
    await userEvent.click(within(panel).getByRole('button', { name: 'Mark all read' }));
    expect(screen.getByRole('button', { name: 'Notifications, 0 unread' })).toBeInTheDocument();
    unmount();
    mount([created, assigned]);
    expect(await screen.findByRole('button', { name: 'Notifications, 0 unread' })).toBeInTheDocument();
  });

  it('R-4: after a database reset (ids start again, newer times), new notifications are unread', async () => {
    // Read state saved against the old database: everything up to id 500, an hour ago.
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    localStorage.setItem('claims.readNotifications.v2.admin1', JSON.stringify({ upTo: { id: 500, at: anHourAgo }, read: [] }));
    mount([note(1, 'TASK_ASSIGNED'), note(2, 'SLA_BREACH')]);
    expect(await screen.findByRole('button', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
  });

  it('R-4: an item read before a reset does not make a new item with the same id look read', async () => {
    const before = note(2, 'TASK_ASSIGNED', { createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    const { unmount } = mount([before]);
    const panel = await open(1);
    await userEvent.click(within(panel).getByRole('link', { name: /Assigned to you/ }));
    unmount();
    mount([note(2, 'TASK_ASSIGNED')]); // same id, from the reset database
    expect(await screen.findByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
  });

  it('R-4: read state saved by older versions (id only) is ignored', async () => {
    localStorage.setItem('claims.readNotifications.admin1', JSON.stringify({ upTo: 500, ids: [] }));
    localStorage.setItem('claims.seenNotification.admin1', '500');
    mount([created, assigned]);
    expect(await screen.findByRole('button', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
  });

  it('UI-SPEC 5.6: items are grouped by day: Today, Yesterday, then the date', async () => {
    mount([breach, assigned, created]);
    const panel = await open(3);
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
      .toEqual(['Today', 'Yesterday', '1 Mar 2025']);
  });

  it('UI-SPEC 5.6: each type has its title; the second line has the message and request', async () => {
    mount([created, assigned, breach, overdue]);
    const panel = await open(4);
    const item = (title: string) => within(panel).getByText(title, { selector: '.notif-title' }).closest('li')!;
    expect(item('New task for your group')).toHaveTextContent('New task for your group: Triage claims');
    expect(within(item('Assigned to you')).getByText('REQ-2')).toHaveClass('mono-id');
    expect(item('SLA breached')).toHaveTextContent('SLA breached: Verify claim');
    expect(item('Triage overdue')).toHaveTextContent('Triage overdue: Triage claims');
  });

  it('UI-SPEC 5.6: the Unread tab hides read items; the SLA tab shows SLA and triage-overdue alerts', async () => {
    mount([created, assigned, breach, overdue]);
    const panel = await open(4);
    await userEvent.click(within(panel).getByRole('link', { name: /New task for your group/ }));
    const again = await open(3);
    await userEvent.click(within(again).getByRole('button', { name: 'Unread' }));
    expect(within(again).queryByText('New task for your group', { selector: '.notif-title' })).not.toBeInTheDocument();
    expect(within(again).getByText('Assigned to you', { selector: '.notif-title' })).toBeInTheDocument();
    await userEvent.click(within(again).getByRole('button', { name: 'SLA' }));
    expect(within(again).getAllByRole('listitem').map((li) => li.querySelector('.notif-title')?.textContent))
      .toEqual(['Triage overdue', 'SLA breached']);
  });

  it('UI-SPEC 5.6: an unread item is marked for screen readers too', async () => {
    mount([created]);
    const panel = await open(1);
    expect(within(panel).getByRole('listitem')).toHaveTextContent('Unread');
  });

  it('UI-SPEC 5.6: with nothing to show: "You\'re all caught up."', async () => {
    mount([]);
    const panel = await open(0);
    expect(within(panel).getByText("You're all caught up.")).toBeInTheDocument();
  });

  it('R-4: Escape closes the panel', async () => {
    mount([created]);
    await open(1);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('R-4: a click outside the bell closes the panel', async () => {
    mount([created]);
    await open(1);
    await userEvent.click(screen.getByText('Somewhere else on the page'));
    expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('R-4: a click inside the panel keeps it open', async () => {
    mount([created]);
    const panel = await open(1);
    await userEvent.click(within(panel).getByRole('heading', { name: 'Notifications' }));
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeInTheDocument();
  });
});
