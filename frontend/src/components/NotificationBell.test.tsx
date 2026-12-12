import { render, screen } from '@testing-library/react';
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

const note: Notification = {
  id: 1, recipient: 'admin1', type: 'TASK_CREATED', ref: 'REQ-1', taskKey: 7,
  message: 'New task for your group: Triage claims', createdAt: '2026-12-12T10:00:00Z', readAt: null,
};

async function openBell() {
  render(
    <div>
      <p>Somewhere else on the page</p>
      <LiveProvider username="admin1"><NotificationBell username="admin1" /></LiveProvider>
    </div>,
  );
  await userEvent.click(await screen.findByRole('button', { name: /Notifications, 1 unread/ }));
  expect(screen.getByText(note.message)).toBeInTheDocument();
}

describe('NotificationBell (R-4)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.notifications).mockReset();
    vi.mocked(api.tasks).mockResolvedValue([]);
    vi.mocked(api.notifications).mockResolvedValueOnce([note]).mockResolvedValue([]);
  });

  it('R-4: Escape closes the open list', async () => {
    await openBell();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText(note.message)).not.toBeInTheDocument();
  });

  it('R-4: a click outside the bell closes the open list', async () => {
    await openBell();
    await userEvent.click(screen.getByText('Somewhere else on the page'));
    expect(screen.queryByText(note.message)).not.toBeInTheDocument();
  });

  it('R-4: a click inside the list keeps it open', async () => {
    await openBell();
    await userEvent.click(screen.getByText(/^\d{1,2}\/\d{1,2}\/\d{4}|2026/));
    expect(screen.getByText(note.message)).toBeInTheDocument();
  });
});
