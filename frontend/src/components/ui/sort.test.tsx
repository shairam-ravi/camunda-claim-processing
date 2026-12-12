import { render, renderHook, act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DataTable, useSort } from '.';

interface Row { name: string; amount: number | null }
const rows: Row[] = [
  { name: 'b', amount: 10 },
  { name: 'C-10', amount: null },
  { name: 'a', amount: 2 },
  { name: 'C-9', amount: 100 },
];
const accessors = { name: (r: Row) => r.name, amount: (r: Row) => r.amount };

describe('useSort (slice 10)', () => {
  it('slice 10: keeps the given order until a column is chosen', () => {
    const { result } = renderHook(() => useSort(rows, accessors));
    expect(result.current.sorted).toBe(rows);
    expect(result.current.by).toBeNull();
  });

  it('slice 10: the first click sorts ascending, the next descending, then ascending again', () => {
    const { result } = renderHook(() => useSort(rows, accessors));
    act(() => result.current.onSort('name'));
    expect(result.current.sorted.map((r) => r.name)).toEqual(['a', 'b', 'C-9', 'C-10']); // natural, case-insensitive
    expect(result.current.by).toEqual({ key: 'name', dir: 'asc' });
    act(() => result.current.onSort('name'));
    expect(result.current.sorted.map((r) => r.name)).toEqual(['C-10', 'C-9', 'b', 'a']);
    act(() => result.current.onSort('name'));
    expect(result.current.by).toEqual({ key: 'name', dir: 'asc' });
  });

  it('slice 10: numbers sort by value, and empty values go last in both directions', () => {
    const { result } = renderHook(() => useSort(rows, accessors));
    act(() => result.current.onSort('amount'));
    expect(result.current.sorted.map((r) => r.amount)).toEqual([2, 10, 100, null]);
    act(() => result.current.onSort('amount'));
    expect(result.current.sorted.map((r) => r.amount)).toEqual([100, 10, 2, null]);
  });

  it('slice 10: choosing another column starts it ascending', () => {
    const { result } = renderHook(() => useSort(rows, accessors));
    act(() => result.current.onSort('name'));
    act(() => result.current.onSort('name'));
    act(() => result.current.onSort('amount'));
    expect(result.current.by).toEqual({ key: 'amount', dir: 'asc' });
  });
});

describe('DataTable sortable headers (slice 10)', () => {
  function Table() {
    const { sorted, by, onSort } = useSort(rows, accessors);
    return (
      <DataTable label="Rows" columns={['Name', 'Amount', 'Action']} sort={{ keys: ['name', 'amount', null], by, onSort }}>
        {sorted.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.amount}</td><td /></tr>)}
      </DataTable>
    );
  }

  it('slice 10: sortable headers are buttons; aria-sort follows the active column; others are plain', async () => {
    const user = userEvent.setup();
    render(<Table />);
    const header = (name: string) => screen.getByRole('columnheader', { name: new RegExp(`^${name}`) });
    expect(within(header('Action')).queryByRole('button')).not.toBeInTheDocument();
    expect(header('Name')).not.toHaveAttribute('aria-sort');

    await user.click(within(header('Name')).getByRole('button', { name: /^Name/ }));
    expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getAllByRole('row').slice(1).map((r) => r.firstChild?.textContent)).toEqual(['a', 'b', 'C-9', 'C-10']);

    await user.click(within(header('Name')).getByRole('button', { name: /^Name/ }));
    expect(header('Name')).toHaveAttribute('aria-sort', 'descending');

    await user.click(within(header('Amount')).getByRole('button', { name: /^Amount/ }));
    expect(header('Amount')).toHaveAttribute('aria-sort', 'ascending');
    expect(header('Name')).not.toHaveAttribute('aria-sort');
  });
});
