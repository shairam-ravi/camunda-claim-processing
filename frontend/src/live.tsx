import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Notification, type Task } from './api';
import { POLL_MS, usePolling } from './usePolling';

/**
 * Data the whole shell shares, polled once for the acting user every 5 s (R-4, R-6, DEC-6):
 * notifications (by afterId, so the history builds up across polls) and the user's open tasks.
 * Mount it with key={username} so switching users starts from scratch.
 */
interface Live {
  notifications: Notification[];
  myTasks: Task[] | undefined;
  /** The last My tasks poll failed (the list keeps its last value). */
  myTasksError: string | null;
  reloadMyTasks: () => Promise<void>;
}

const LiveContext = createContext<Live>({
  notifications: [], myTasks: undefined, myTasksError: null, reloadMyTasks: async () => {},
});

export function LiveProvider({ username, children }: { username: string; children: ReactNode }) {
  const notifications = useNotificationPolling(username);
  const { data: myTasks, error: myTasksError, reload } = usePolling(() => api.tasks('mine'), [username]);
  return (
    <LiveContext.Provider value={{ notifications, myTasks, myTasksError, reloadMyTasks: reload }}>
      {children}
    </LiveContext.Provider>
  );
}

export const useLive = () => useContext(LiveContext);

function useNotificationPolling(username: string): Notification[] {
  const [items, setItems] = useState<Notification[]>([]);
  const lastId = useRef(0);

  useEffect(() => {
    let stopped = false;
    lastId.current = 0;
    setItems([]);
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

  return items;
}
