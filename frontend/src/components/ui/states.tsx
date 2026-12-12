import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SortState } from './sort';
import { Button } from './controls';

/** UI-SPEC 6: one sentence and the next action. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <p>{children}</p>
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}

/** UI-SPEC 6: an API error at the top of the panel, with Retry. */
export function ErrorBanner({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) {
  return (
    <div className="error-banner" role="alert">
      <span className="error-banner-text">{message}</span>
      <span className="error-banner-actions">
        {children}
        {onRetry && <Button variant="secondary" small onClick={onRetry}>Retry</Button>}
      </span>
    </div>
  );
}

/** UI-SPEC 6: skeleton rows for a first load, instead of a spinner over the page. */
export function Skeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="skeleton" role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton-row" />)}
    </div>
  );
}

/**
 * UI-SPEC 4: a plain table with scoped column headers, wrapped so it scrolls sideways on narrow
 * screens. Rows are passed as children; use RowHeader for each row's first cell.
 */
export function DataTable({ label, columns, children, className, sort }: {
  label: string;
  columns: ReactNode[];
  children: ReactNode;
  className?: string;
  /** Sortable columns (slice 10): a key per column (null: not sortable), the active sort, and the click handler. */
  sort?: { keys: (string | null)[]; by: SortState | null; onSort: (key: string) => void };
}) {
  return (
    <div className="table-scroll">
      <table className={['data-table', className ?? ''].filter(Boolean).join(' ')} aria-label={label}>
        <thead>
          <tr>
            {columns.map((c, i) => {
              const key = sort?.keys[i] ?? null;
              if (!sort || !key) return <th key={i} scope="col">{c}</th>;
              const active = sort.by?.key === key ? sort.by.dir : null;
              return (
                <th key={i} scope="col" aria-sort={active ? (active === 'asc' ? 'ascending' : 'descending') : undefined}>
                  <button type="button" className="sort-button" onClick={() => sort.onSort(key)}>
                    {c}
                    <span className="sort-icon" data-dir={active ?? 'none'} aria-hidden="true" />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** The first cell of a DataTable row. */
export function RowHeader({ children, className }: { children: ReactNode; className?: string }) {
  return <th scope="row" className={className}>{children}</th>;
}

// ---------- Toast (UI-SPEC 6: success after submit) ----------

interface ToastApi {
  show: (message: string) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => {} });
const TOAST_MS = 5000;

/** Holds at most one toast at a time, outside the routed page, so it survives navigation. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((text: string) => {
    clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(null), TOAST_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {message && <div className="toast">{message}</div>}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
