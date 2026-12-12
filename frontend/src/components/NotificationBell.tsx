import { useEffect, useRef, useState } from 'react';
import { api, type Notification } from '../api';
import { POLL_MS } from '../usePolling';

const seenKey = (username: string) => `claims.seenNotification.${username}`;

/**
 * R-4: in-app notifications, polled every 5 s with afterId (DEC-6). "Unread" is kept in the
 * browser (the highest id seen), because marking read on the server is not in the MVP.
 */
export function NotificationBell({ username }: { username: string }) {
  const [items, setItems] = useState<Notification[]>([]);
  const [seen, setSeen] = useState<number>(() => Number(localStorage.getItem(seenKey(username)) ?? 0));
  const [open, setOpen] = useState(false);
  const lastId = useRef(0);

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      try {
        const fresh = await api.notifications(lastId.current);
        if (stopped || fresh.length === 0) return;
        lastId.current = fresh[fresh.length - 1].id;
        setItems((all) => [...all, ...fresh]);
      } catch {
        // keep the last list; the next poll retries
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [username]);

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

  const unread = items.filter((n) => n.id > seen).length;

  const toggle = () => {
    if (!open && items.length > 0) {
      const top = items[items.length - 1].id;
      localStorage.setItem(seenKey(username), String(top));
      setTimeout(() => setSeen(top), 0);
    }
    setOpen(!open);
  };

  return (
    <div className="bell" ref={root}>
      <button type="button" onClick={toggle} aria-label={`Notifications, ${unread} unread`}>
        🔔{unread > 0 && <span className="badge">{unread}</span>}
      </button>
      {open && (
        <ul className="bell-list">
          {items.length === 0 && <li className="note">No notifications</li>}
          {[...items].reverse().slice(0, 30).map((n) => (
            <li key={n.id} className={n.id > seen ? 'unread' : undefined}>
              {n.taskKey !== null
                ? <a href={`#/task/${n.taskKey}`} onClick={() => setOpen(false)}>{n.message}</a>
                : n.message}
              <small>{new Date(n.createdAt).toLocaleString()}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
