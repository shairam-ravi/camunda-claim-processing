import { useState } from 'react';
import { api, type Notification, type Task, type User } from '../api';
import { timeAgo } from '../format';
import { useLive } from '../live';
import { breachForTask } from '../sla';
import { messageOf, usePolling } from '../usePolling';
import { useDisplayName } from '../users';
import { Button, DataTable, EmptyState, ErrorBanner, MonoId, RowHeader, Skeleton, SlaBadge, useSort, useToast } from './ui';

const COLLAPSED = 3;

/**
 * UI-SPEC 5.2: a work queue (R-2, R-6). My tasks uses the shell's shared poll; All tasks (admins)
 * polls every task. Claim counts come from the request list (DEC-20); SLA breaches from the
 * viewer's notifications, since the API has no due times (DEC-21).
 */
export function TaskList({ scope, me }: { scope: 'mine' | 'all'; me: User }) {
  return scope === 'mine' ? <MyTasks me={me} /> : <AllTasks me={me} />;
}

function useClaimCounts(): Map<string, number> {
  const { data } = usePolling(() => api.requests(), []);
  return new Map((data ?? []).map((r) => [r.referenceNo, r.claimCount]));
}

/** Breached first, then oldest first. */
function byUrgency(notifications: Notification[]) {
  return (a: Task, b: Task) => {
    const breachedA = breachForTask(a.key, notifications).breached;
    const breachedB = breachForTask(b.key, notifications).breached;
    if (breachedA !== breachedB) return breachedA ? -1 : 1;
    return (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
  };
}

/** My tasks in display order: unclaimed group tasks, then the viewer's own; each breached first, then oldest. */
export function queueOrder(tasks: Task[], username: string, notifications: Notification[]) {
  const sort = byUrgency(notifications);
  const unclaimed = tasks.filter((t) => !t.assignee && t.candidateGroups.length > 0).sort(sort);
  const assigned = tasks.filter((t) => t.assignee === username).sort(sort);
  return { unclaimed, assigned, all: [...unclaimed, ...assigned] };
}

/** What each sortable task column sorts by (slice 10). Age sorts youngest first; Created oldest first. */
function taskAccessors(notifications: Notification[], nameOf: (u: string | null) => string) {
  return {
    task: (t: Task) => t.name,
    request: (t: Task) => t.requestId,
    age: (t: Task) => (t.createdAt ? Date.now() - Date.parse(t.createdAt) : null),
    created: (t: Task) => t.createdAt,
    sla: (t: Task) => (breachForTask(t.key, notifications).breached ? 'SLA breached' : null),
    assignee: (t: Task) => (t.assignee ? nameOf(t.assignee) : null),
    group: (t: Task) => t.candidateGroups.join(', ') || null,
  };
}

function RequestCell({ task, counts }: { task: Task; counts: Map<string, number> }) {
  if (!task.requestId) return null;
  const count = counts.get(task.requestId);
  return (
    <span className="request-cell">
      <MonoId value={task.requestId} />
      {count !== undefined && <span className="cell-sub-inline">· {count} claim{count === 1 ? '' : 's'}</span>}
    </span>
  );
}

function MyTasks({ me }: { me: User }) {
  const { myTasks, myTasksError, reloadMyTasks, notifications } = useLive();
  const counts = useClaimCounts();
  const toast = useToast();
  const [claiming, setClaiming] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadError = myTasksError && (
    <ErrorBanner message={`Couldn't load your tasks: ${myTasksError}`} onRetry={() => void reloadMyTasks()} />
  );
  if (myTasks === undefined) return loadError || <Skeleton rows={4} label="Loading your tasks" />;

  const { unclaimed, assigned } = queueOrder(myTasks, me.username, notifications);
  const groups = [...new Set(unclaimed.flatMap((t) => t.candidateGroups))].join(', ');

  const claim = async (t: Task) => {
    setClaiming(t.key);
    setError(null);
    try {
      await api.claimTask(t.key);
      toast.show(`You claimed ${t.name} for ${t.requestId}.`);
      await reloadMyTasks();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setClaiming(null);
    }
  };

  return (
    <div className="task-queue">
      {loadError}
      {error && <ErrorBanner message={error} />}

      {unclaimed.length > 0 && (
        <section className="task-group" aria-labelledby="unclaimed-title">
          <h2 id="unclaimed-title" className="group-title">Unclaimed in {groups}</h2>
          <UnclaimedTable label={`Unclaimed in ${groups}`} tasks={unclaimed} counts={counts} claiming={claiming}
            onClaim={(t) => void claim(t)} />
        </section>
      )}

      <section className="task-group" aria-labelledby="assigned-title">
        <h2 id="assigned-title" className="group-title">Assigned to you</h2>
        {assigned.length === 0 ? (
          <EmptyState>Nothing assigned to you.</EmptyState>
        ) : (
          <AssignedTable tasks={assigned} counts={counts} />
        )}
      </section>
    </div>
  );
}

/** Unclaimed group tasks: 3 rows, then "Show N more"; sorting covers the whole group. */
function UnclaimedTable({ label, tasks, counts, claiming, onClaim }: {
  label: string;
  tasks: Task[];
  counts: Map<string, number>;
  claiming: number | null;
  onClaim: (t: Task) => void;
}) {
  const { notifications } = useLive();
  const nameOf = useDisplayName();
  const { sorted, by, onSort } = useSort(tasks, taskAccessors(notifications, nameOf));
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? sorted : sorted.slice(0, COLLAPSED);
  return (
    <>
      <DataTable label={label} columns={['Task', 'Request', 'Age', 'SLA', 'Action']}
        sort={{ keys: ['task', 'request', 'age', 'sla', null], by, onSort }}>
        {shown.map((t) => (
          <tr key={t.key}>
            <RowHeader><a href={`#/task/${t.key}`}>{t.name}</a></RowHeader>
            <td><RequestCell task={t} counts={counts} /></td>
            <td className="cell-muted">{t.createdAt ? timeAgo(t.createdAt) : ''}</td>
            <td><SlaBadge {...breachForTask(t.key, notifications)} /></td>
            <td className="cell-action">
              <Button small disabled={claiming !== null} onClick={() => onClaim(t)}
                aria-label={`Claim ${t.name} for ${t.requestId}`}>Claim</Button>
            </td>
          </tr>
        ))}
      </DataTable>
      {sorted.length > COLLAPSED && (
        <div className="group-more">
          {!expanded && <p className="note">Showing {COLLAPSED} of {sorted.length}</p>}
          <Button variant="secondary" small aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show fewer' : `Show ${sorted.length - COLLAPSED} more`}
            <span className="chevron" aria-hidden="true">{expanded ? '▴' : '▾'}</span>
          </Button>
        </div>
      )}
    </>
  );
}

function AssignedTable({ tasks, counts }: { tasks: Task[]; counts: Map<string, number> }) {
  const { notifications } = useLive();
  const nameOf = useDisplayName();
  const { sorted, by, onSort } = useSort(tasks, taskAccessors(notifications, nameOf));
  return (
    <DataTable label="Assigned to you" columns={['Task', 'Request', 'SLA', 'Age']}
      sort={{ keys: ['task', 'request', 'sla', 'age'], by, onSort }}>
      {sorted.map((t) => (
        <tr key={t.key}>
          <RowHeader><a href={`#/task/${t.key}`}>{t.name}</a></RowHeader>
          <td><RequestCell task={t} counts={counts} /></td>
          <td><SlaBadge {...breachForTask(t.key, notifications)} /></td>
          <td className="cell-muted">{t.createdAt ? timeAgo(t.createdAt) : ''}</td>
        </tr>
      ))}
    </DataTable>
  );
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unassigned', label: 'Unassigned' },
  { id: 'mine', label: 'Mine' },
] as const;
type FilterId = (typeof FILTERS)[number]['id'];

function AllTasks({ me }: { me: User }) {
  const { data: tasks, error, reload } = usePolling(() => api.tasks('all'), []);
  const { notifications } = useLive();
  const counts = useClaimCounts();
  const nameOf = useDisplayName();
  const [filter, setFilter] = useState<FilterId>('all');
  const urgent = [...(tasks ?? [])].sort(byUrgency(notifications));
  const { sorted, by, onSort } = useSort(urgent, taskAccessors(notifications, nameOf));

  const test = (t: Task, id: FilterId) =>
    id === 'all' || (id === 'unassigned' ? !t.assignee : t.assignee === me.username);

  if (error) return <ErrorBanner message={`Couldn't load tasks: ${error}`} onRetry={() => void reload()} />;
  if (tasks === undefined) return <Skeleton rows={5} label="Loading all tasks" />;
  if (tasks.length === 0) return <EmptyState>No open tasks.</EmptyState>;

  const visible = sorted.filter((t) => test(t, filter));

  return (
    <div className="task-queue">
      <div className="filters" role="group" aria-label="Filter tasks">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className="filter-pill" aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}>
            {f.label} · {tasks.filter((t) => test(t, f.id)).length}
          </button>
        ))}
      </div>
      <DataTable label="All tasks" columns={['Task', 'Request', 'Assignee', 'Group', 'Created']}
        sort={{ keys: ['task', 'request', 'assignee', 'group', 'created'], by, onSort }}>
        {visible.map((t) => (
          <tr key={t.key}>
            <RowHeader>
              <a href={`#/task/${t.key}`}>{t.name}</a>
              <div><SlaBadge {...breachForTask(t.key, notifications)} /></div>
            </RowHeader>
            <td><RequestCell task={t} counts={counts} /></td>
            <td>{t.assignee ? nameOf(t.assignee) : '—'}</td>
            <td>{t.candidateGroups.length > 0 ? t.candidateGroups.join(', ') : '—'}</td>
            <td className="cell-muted">{t.createdAt ? timeAgo(t.createdAt) : ''}</td>
          </tr>
        ))}
      </DataTable>
      {visible.length === 0 && <p className="note">No tasks match this filter.</p>}
    </div>
  );
}
