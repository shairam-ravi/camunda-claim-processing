import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '../api';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { tasks: vi.fn() } };
});

const { api } = await import('../api');
const { TaskList } = await import('./TaskList');

const task = (key: number, name: string, assignee: string | null, candidateGroups: string[]): Task => ({
  key, elementId: 'Task_triageClaims', name, assignee, candidateGroups, processInstanceKey: 1,
  createdAt: null, requestId: 'REQ-1', claimId: null,
});

describe('TaskList (R-2, R-6)', () => {
  it('R-2: assignee and candidate group are separate columns', async () => {
    vi.mocked(api.tasks).mockResolvedValue([
      task(1, 'Triage claims', null, ['claims-admins']),
      task(2, 'Triage claims', 'admin1', ['claims-admins']),
      task(3, 'Verify claim', 'handler1', []),
    ]);

    render(<TaskList scope="all" title="All tasks" />);

    const headers = (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
    expect(headers).toEqual(expect.arrayContaining(['Assignee', 'Group']));
    const assigneeCol = headers.indexOf('Assignee');
    const groupCol = headers.indexOf('Group');

    const rows = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(rows.map((r) => [r[assigneeCol], r[groupCol]])).toEqual([
      ['—', 'claims-admins'], // unassigned group task
      ['admin1', 'claims-admins'], // claimed: keeps its group
      ['handler1', '—'], // assigned directly, no group
    ]);
  });
});
