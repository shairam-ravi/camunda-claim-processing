import { api } from '../api';
import { usePolling } from '../usePolling';
import { useDisplayName } from '../users';

/** My tasks / All tasks (R-6), polled every 5 s. */
export function TaskList({ scope, title }: { scope: 'mine' | 'all'; title: string }) {
  const { data: tasks, error } = usePolling(() => api.tasks(scope), [scope]);
  const nameOf = useDisplayName();

  return (
    <section>
      <h1>{title}</h1>
      {error && <p className="error">{error}</p>}
      {tasks === undefined && !error && <p>Loading…</p>}
      {tasks?.length === 0 && <p className="note">No open tasks.</p>}
      {tasks && tasks.length > 0 && (
        <table>
          <thead>
            <tr><th>Task</th><th>Request</th><th>Claim</th><th>Assignee</th><th>Group</th><th>Created</th></tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.key}>
                <td><a href={`#/task/${t.key}`}>{t.name}</a></td>
                <td>{t.requestId}</td>
                <td>{t.claimId ?? ''}</td>
                <td>{t.assignee ? nameOf(t.assignee) : '—'}</td>
                <td>{t.candidateGroups.length > 0 ? t.candidateGroups.join(', ') : '—'}</td>
                <td>{t.createdAt ? new Date(t.createdAt).toLocaleString() : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
