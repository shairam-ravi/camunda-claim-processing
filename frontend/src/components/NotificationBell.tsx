import { useEffect, useRef, useState } from 'react';
import type { Notification } from '../api';
import { relativeDay, timeOfDay } from '../format';
import { useLive } from '../live';
import { setSoundEnabled, soundEnabled, unlockAudio } from '../sound';
import { MonoId } from './ui';

/**
 * Read state is kept in the browser, because the API has no mark-read endpoint (DEC-17, DEC-21).
 * Mark all read stores the newest notification seen (id and time): anything at or before both is
 * read. Clicked items are stored as "id@time". Ids alone are not enough: after a database reset the
 * ids start again from 1, and new notifications would look already read; their times are newer.
 * Read state saved by older versions (id only) is ignored, so it can't hide new notifications.
 */
interface ReadState { upTo: { id: number; at: string } | null; read: string[] }

const readKey = (username: string) => `claims.readNotifications.v2.${username}`;
const itemKey = (n: Notification) => `${n.id}@${n.createdAt}`;
const time = (iso: string) => Date.parse(iso) || 0;

function loadReadState(username: string): ReadState {
  try {
    const stored = localStorage.getItem(readKey(username));
    if (stored) return JSON.parse(stored) as ReadState;
  } catch {
    // unreadable: start with nothing read
  }
  return { upTo: null, read: [] };
}

const TABS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'sla', label: 'SLA' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const SLA_TYPES = new Set(['SLA_BREACH', 'TRIAGE_OVERDUE']);

/** Title and tone per notification type (UI-SPEC 5.6). */
const KINDS: Record<string, { title: string; tone: 'info' | 'neutral' | 'danger' | 'warn' }> = {
  TASK_CREATED: { title: 'New task for your group', tone: 'info' },
  TASK_ASSIGNED: { title: 'Assigned to you', tone: 'neutral' },
  SLA_BREACH: { title: 'SLA breached', tone: 'danger' },
  TRIAGE_OVERDUE: { title: 'Triage overdue', tone: 'warn' },
};

/** How many of the most recent notifications the panel lists. */
const SHOWN = 50;

/**
 * R-4, UI-SPEC 5.6: the bell and its panel, from the shell's polled notifications (DEC-6).
 * Clicking an item opens its task and marks it read; Mark all read marks the rest.
 */
export function NotificationBell({ username }: { username: string }) {
  const { notifications: items } = useLive();
  const [read, setRead] = useState<ReadState>(() => loadReadState(username));
  const [open, setOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(soundEnabled);
  const toggleSound = () => {
    setSoundEnabled(!soundOn);
    setSoundOn(!soundOn);
    unlockAudio();
  };
  const [tab, setTab] = useState<TabId>('all');

  // Close on Escape or on a click outside the bell, like any dropdown.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointer = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  const save = (next: ReadState) => {
    localStorage.setItem(readKey(username), JSON.stringify(next));
    setRead(next);
  };
  const isUnread = (n: Notification) =>
    !read.read.includes(itemKey(n))
    && !(read.upTo && n.id <= read.upTo.id && time(n.createdAt) <= time(read.upTo.at));
  const markRead = (n: Notification) => {
    if (isUnread(n)) save({ ...read, read: [...read.read, itemKey(n)] });
  };
  const markAllRead = () => {
    if (items.length === 0) return;
    const newestAt = items.reduce((a, n) => (time(n.createdAt) > time(a) ? n.createdAt : a), items[0].createdAt);
    save({ upTo: { id: Math.max(...items.map((n) => n.id)), at: newestAt }, read: [] });
  };

  const unread = items.filter(isUnread).length;
  const newestFirst = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const shown = newestFirst
    .filter((n) => tab === 'all' || (tab === 'unread' ? isUnread(n) : SLA_TYPES.has(n.type)))
    .slice(0, SHOWN);

  const days: { day: string; items: Notification[] }[] = [];
  for (const n of shown) {
    const day = relativeDay(n.createdAt);
    if (days.length === 0 || days[days.length - 1].day !== day) days.push({ day, items: [] });
    days[days.length - 1].items.push(n);
  }

  return (
    <div className="bell" ref={root}>
      <button type="button" className="bell-button" onClick={() => setOpen(!open)} aria-expanded={open}
        aria-label={`Notifications, ${unread} unread`}>
        <BellIcon />
        {unread > 0 && <span className="bell-dot" aria-hidden="true">{unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="region" aria-labelledby="notif-title">
          <div className="notif-head">
            <h2 id="notif-title" className="notif-heading">Notifications</h2>
            <button type="button" className="btn btn--ghost btn--small notif-sound" aria-label="Notification sound"
              aria-pressed={soundOn} onClick={toggleSound}>
              <span aria-hidden="true">{soundOn ? '🔔' : '🔕'}</span> {soundOn ? 'Sound on' : 'Sound off'}
            </button>
            <button type="button" className="btn btn--ghost btn--small" disabled={unread === 0} onClick={markAllRead}>
              Mark all read
            </button>
          </div>
          <div className="notif-tabs" role="group" aria-label="Show">
            {TABS.map((t) => (
              <button key={t.id} type="button" className="filter-pill" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="notif-body">
            {shown.length === 0 && (
              <p className="notif-empty">{tab === 'sla' ? 'No SLA alerts.' : "You're all caught up."}</p>
            )}
            {days.map(({ day, items: dayItems }) => (
              <section key={day} className="notif-day">
                <h3 className="notif-day-title">{day}</h3>
                <ul className="notif-list">
                  {dayItems.map((n) => {
                    const kind = KINDS[n.type] ?? { title: n.type, tone: 'neutral' as const };
                    const content = (
                      <>
                        <span className="notif-icon" data-tone={kind.tone} aria-hidden="true"><TypeIcon type={n.type} /></span>
                        <span className="notif-text">
                          <span className="notif-title">{kind.title}</span>
                          <span className="notif-line">{n.message} · <MonoId value={n.ref} /></span>
                        </span>
                        <span className="notif-time">{timeOfDay(n.createdAt)}</span>
                        {isUnread(n) && <span className="notif-dot"><span className="visually-hidden">Unread</span></span>}
                      </>
                    );
                    return (
                      <li key={n.id} className={isUnread(n) ? 'notif-item is-unread' : 'notif-item'}>
                        {n.taskKey !== null ? (
                          <a href={`#/task/${n.taskKey}`} onClick={() => { markRead(n); setOpen(false); }}>{content}</a>
                        ) : (
                          <button type="button" onClick={() => markRead(n)}>{content}</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function BellIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

function TypeIcon({ type }: { type: string }) {
  const common = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (type === 'SLA_BREACH' || type === 'TRIAGE_OVERDUE') {
    return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
  }
  if (type === 'TASK_ASSIGNED') {
    return <svg {...common}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>;
  }
  return <svg {...common}><circle cx="9" cy="8" r="3.5" /><circle cx="17" cy="9" r="2.5" /><path d="M2 20a7 7 0 0 1 14 0M15 20a5 5 0 0 1 7-4.5" /></svg>;
}
