import { useMemo, useState } from 'react';

export interface SortState { key: string; dir: 'asc' | 'desc' }

type Value = string | number | null | undefined;

const TEXT = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compare(a: Value, b: Value): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return TEXT.compare(String(a), String(b));
}

const isEmpty = (v: Value) => v === null || v === undefined || v === '';

/**
 * Click-to-sort for a table (slice 10). Rows keep the order they were given until a column is
 * chosen; the first click sorts ascending, the next descending. Text sorts naturally ("C-9"
 * before "C-10") and ignores case; empty values go last either way. It sorts in the browser,
 * over the rows the API already returned.
 */
export function useSort<T>(rows: T[], accessors: Record<string, (row: T) => Value>) {
  const [by, setBy] = useState<SortState | null>(null);

  const sorted = useMemo(() => {
    if (!by || !accessors[by.key]) return rows;
    const get = accessors[by.key];
    const sign = by.dir === 'asc' ? 1 : -1;
    return [...rows].sort((x, y) => {
      const a = get(x);
      const b = get(y);
      if (isEmpty(a) || isEmpty(b)) return isEmpty(a) === isEmpty(b) ? 0 : isEmpty(a) ? 1 : -1;
      return sign * compare(a, b);
    });
    // accessors are recreated each render; the sort only depends on the rows and the column
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, by]);

  const onSort = (key: string) =>
    setBy((current) => ({ key, dir: current?.key === key && current.dir === 'asc' ? 'desc' : 'asc' }));

  return { sorted, by, onSort };
}
