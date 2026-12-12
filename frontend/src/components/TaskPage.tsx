import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, TASK, type TaskDetail, type User } from '../api';
import { messageOf } from '../usePolling';
import { displayName, withDisplayNames } from '../users';
import { DecisionPage } from './DecisionPage';
import { OutcomePage } from './OutcomePage';
import { TriagePage } from './TriagePage';
import { ErrorBanner, Skeleton, useToast } from './ui';

/**
 * One task: loads it, claims or reassigns it (admins), and shows the page for its kind:
 * triage (R-3), verify or manual review (R-5.1, R-5.2), approve outcome (R-5.3).
 */
export function TaskPage({ taskKey, me, users, settleDelayMs = 500 }: {
  taskKey: number;
  me: User;
  users: User[];
  /** Pause between reads while waiting for Camunda's search side to catch up (DEC-18). */
  settleDelayMs?: number;
}) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = () =>
    api.task(taskKey).then((d) => { setDetail(d); setError(null); })
      .catch((e) => setError({ status: e instanceof ApiError ? e.status : undefined, message: messageOf(e) }));

  useEffect(() => { void load(); }, [taskKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Task reads come from Camunda's search side, which lags behind its commands (DEC-18). After a
   * claim or reassign, read until the new assignee shows, for up to 20 tries. A 404 on the way is
   * expected: the task is briefly ASSIGNING while its listener runs, and the facade lists only
   * CREATED tasks.
   */
  const loadUntilAssignee = async (assignee: string) => {
    const tries = 20;
    for (let i = 1; i <= tries; i++) {
      try {
        const d = await api.task(taskKey);
        if (d.task.assignee === assignee || i === tries) {
          setDetail(d);
          return;
        }
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404) || i === tries) throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, settleDelayMs));
    }
  };

  /** Claim or reassign, then wait for Camunda search to show the new assignee. */
  const assign = async (action: () => Promise<unknown>, success: string, assignee: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      toast.show(success);
      await loadUntilAssignee(assignee);
    } catch (e) {
      setActionError(withDisplayNames(messageOf(e), users));
    } finally {
      setBusy(false);
    }
  };

  if (error?.status === 403) {
    return (
      <ErrorBanner message="You don't have access to this task. It belongs to someone else.">
        <a href="#/tasks" className="btn btn--secondary">Back to my tasks</a>
      </ErrorBanner>
    );
  }
  if (error) {
    return (
      <ErrorBanner message={error.message} onRetry={() => void load()}>
        <a href="#/tasks" className="btn btn--secondary">Back to my tasks</a>
      </ErrorBanner>
    );
  }
  if (!detail) return <Skeleton rows={4} label="Loading the task" />;

  const { task, claims } = detail;
  const claimIt = () => assign(() => api.claimTask(task.key), 'You claimed the task.', me.username);
  const reassign = (to: string) =>
    assign(() => api.assignTask(task.key, to), `Reassigned to ${displayName(users, to)}.`, to);
  const claim = task.claimId ? claims.find((c) => String(c.id) === task.claimId) : undefined;
  const shared = { detail, me, users, busy, onReassign: reassign };

  let page: ReactNode;
  if (task.elementId === TASK.TRIAGE) page = <TriagePage {...shared} onClaim={claimIt} />;
  else if ((task.elementId === TASK.VERIFY || task.elementId === TASK.REVIEW) && claim) page = <DecisionPage {...shared} claim={claim} />;
  else if (task.elementId === TASK.APPROVE_OUTCOME) page = <OutcomePage {...shared} />;
  else page = <ErrorBanner message={`This kind of task (${task.name}) can't be shown here.`} />;

  return (
    <>
      {actionError && <ErrorBanner message={actionError} />}
      {page}
    </>
  );
}
