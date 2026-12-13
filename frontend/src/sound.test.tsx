import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from './api';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, api: { notifications: vi.fn(), tasks: vi.fn() } };
});

const { api } = await import('./api');
const sound = await import('./sound');
const { LiveProvider } = await import('./live');
const { NotificationBell } = await import('./components/NotificationBell');
const { POLL_MS } = await import('./usePolling');

const note = (id: number, type = 'TASK_ASSIGNED'): Notification => ({
  id, recipient: 'admin1', type, ref: `REQ-${id}`, taskKey: 100 + id, message: `Message ${id}`,
  createdAt: new Date().toISOString(), readAt: null,
});
const range = (from: number, count: number, type?: string) =>
  Array.from({ length: count }, (_, i) => note(from + i, type));

/** A fake Web Audio API: records oscillators started, and whether the context is allowed to run. */
function fakeAudio(state: 'running' | 'suspended' = 'running') {
  const started: number[] = [];
  class FakeContext {
    state = state;
    currentTime = 0;
    destination = {};
    resume = vi.fn(async () => {});
    createOscillator() {
      return {
        type: '', frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(),
        start: vi.fn(() => started.push(1)), stop: vi.fn(),
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
    }
  }
  vi.stubGlobal('AudioContext', FakeContext);
  return started;
}

describe('the chime (notification sound)', () => {
  beforeEach(() => sound.resetAudioForTests());
  afterEach(() => vi.unstubAllGlobals());

  it('R-4: plays a short two-note chime through Web Audio', () => {
    const started = fakeAudio('running');
    sound.playChime();
    expect(started).toHaveLength(2);
  });

  it('R-4: is skipped silently while the browser blocks sound (no click on the page yet)', () => {
    const started = fakeAudio('suspended');
    expect(() => sound.playChime()).not.toThrow();
    expect(started).toHaveLength(0);
  });

  it('R-4: does nothing, without an error, where Web Audio is missing', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(() => sound.playChime()).not.toThrow();
  });

  it('R-4: only actionable types chime: assigned, SLA breached, triage overdue; not a new group task', () => {
    expect(['TASK_ASSIGNED', 'SLA_BREACH', 'TRIAGE_OVERDUE'].every(sound.isActionable)).toBe(true);
    expect(sound.isActionable('TASK_CREATED')).toBe(false);
  });

  it('R-4: sound is on by default, and the choice is remembered in the browser', () => {
    localStorage.clear();
    expect(sound.soundEnabled()).toBe(true);
    sound.setSoundEnabled(false);
    expect(sound.soundEnabled()).toBe(false);
    sound.setSoundEnabled(true);
    expect(sound.soundEnabled()).toBe(true);
  });
});

describe('when the shell chimes (LiveProvider)', () => {
  let chime: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    localStorage.clear();
    chime = vi.spyOn(sound, 'playChime').mockImplementation(() => {});
    vi.mocked(api.notifications).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    chime.mockRestore();
  });

  const pollOnce = () => act(async () => { vi.advanceTimersByTime(POLL_MS); });
  const mount = (username = 'admin1') =>
    render(<LiveProvider key={username} username={username}><span>shell</span></LiveProvider>);

  it('R-4: the backlog loaded on opening the app is silent; an actionable arrival afterwards chimes once', async () => {
    vi.mocked(api.notifications)
      .mockResolvedValueOnce([note(1), note(2, 'SLA_BREACH')]) // backlog
      .mockResolvedValueOnce([note(3), note(4, 'TRIAGE_OVERDUE')]) // two arrive in one poll
      .mockResolvedValue([]);
    mount();
    await waitFor(() => expect(api.notifications).toHaveBeenCalledTimes(1));
    expect(chime).not.toHaveBeenCalled();
    await pollOnce();
    expect(chime).toHaveBeenCalledTimes(1);
    await pollOnce();
    expect(chime).toHaveBeenCalledTimes(1); // nothing new: no chime
  });

  it('R-4: a backlog that takes several polls (100 per poll) stays silent until caught up', async () => {
    vi.mocked(api.notifications)
      .mockResolvedValueOnce(range(1, 100))
      .mockResolvedValueOnce(range(101, 30)) // still the backlog: fewer than 100 means caught up
      .mockResolvedValueOnce([note(200)])
      .mockResolvedValue([]);
    mount();
    await waitFor(() => expect(api.notifications).toHaveBeenCalledTimes(1));
    await pollOnce();
    expect(chime).not.toHaveBeenCalled();
    await pollOnce();
    expect(chime).toHaveBeenCalledTimes(1);
  });

  it('R-4: a new group task alone does not chime', async () => {
    vi.mocked(api.notifications)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([note(1, 'TASK_CREATED')])
      .mockResolvedValue([]);
    mount();
    await waitFor(() => expect(api.notifications).toHaveBeenCalledTimes(1));
    await pollOnce();
    expect(api.notifications).toHaveBeenCalledTimes(2);
    expect(chime).not.toHaveBeenCalled();
  });

  it('R-4: no chime when sound is off', async () => {
    sound.setSoundEnabled(false);
    vi.mocked(api.notifications).mockResolvedValueOnce([]).mockResolvedValueOnce([note(1)]).mockResolvedValue([]);
    mount();
    await waitFor(() => expect(api.notifications).toHaveBeenCalledTimes(1));
    await pollOnce();
    expect(api.notifications).toHaveBeenCalledTimes(2);
    expect(chime).not.toHaveBeenCalled();
  });

  it('R-4: switching Acting as loads the other user\'s backlog silently', async () => {
    vi.mocked(api.notifications)
      .mockResolvedValueOnce([]) // admin1: caught up
      .mockResolvedValueOnce([note(1), note(2)]) // admin2's backlog after the switch
      .mockResolvedValue([]);
    const { rerender } = mount('admin1');
    await waitFor(() => expect(api.notifications).toHaveBeenCalledTimes(1));
    rerender(<LiveProvider key="admin2" username="admin2"><span>shell</span></LiveProvider>);
    await waitFor(() => expect(api.notifications).toHaveBeenCalledTimes(2));
    expect(chime).not.toHaveBeenCalled();
  });
});

describe('the sound toggle in the notifications panel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.notifications).mockReset().mockResolvedValue([]);
  });

  it('R-4: "Sound" is on by default; turning it off is shown, remembered, and survives a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<LiveProvider username="admin1"><NotificationBell username="admin1" /></LiveProvider>);
    await user.click(await screen.findByRole('button', { name: /^Notifications/ }));
    const toggle = screen.getByRole('button', { name: 'Notification sound' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('Sound on');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('Sound off');
    expect(sound.soundEnabled()).toBe(false);
    unmount();

    render(<LiveProvider username="admin1"><NotificationBell username="admin1" /></LiveProvider>);
    await user.click(await screen.findByRole('button', { name: /^Notifications/ }));
    expect(screen.getByRole('button', { name: 'Notification sound' })).toHaveAttribute('aria-pressed', 'false');
  });
});
