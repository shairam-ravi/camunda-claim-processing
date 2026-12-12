import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

/** Tasks and notifications are polled every 5 seconds (R-4, DEC-6). */
export const POLL_MS = 5000;

/**
 * Loads now, then every {@link POLL_MS}. Reloads when {@code deps} change. {@code reload} fetches
 * again at once, for example after an action.
 */
export function usePolling<T>(load: () => Promise<T>, deps: unknown[], intervalMs = POLL_MS) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    setData(undefined);
    void reload();
    const timer = setInterval(() => void reload(), intervalMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, reload };
}

/** Message of a failed action, for display. */
export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
