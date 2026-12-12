import { useEffect, useRef, useState } from 'react';
import { useLive } from '../live';

const seenKey = (username: string) => `claims.seenNotification.${username}`;

/**
 * R-4: in-app notifications, from the shell's polled list (DEC-6). "Unread" is kept in the
 * browser (the highest id seen), because marking read on the server is not in the MVP.
 */
export function NotificationBell({ username }: { username: string }) {
  const { notifications: items } = useLive();
  const [seen, setSeen] = useState<number>(() => Number(localStorage.getItem(seenKey(username)) ?? 0));
  const [open, setOpen] = useState(false);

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
      <button type="button" className="bell-button" onClick={toggle} aria-label={`Notifications, ${unread} unread`}>
        <BellIcon />
        {unread > 0 && <span className="bell-dot" aria-hidden="true">{unread}</span>}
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

function BellIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
