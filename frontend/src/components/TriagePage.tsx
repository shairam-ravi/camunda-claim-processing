import { useState } from 'react';
import { api, ApiError, type RouteInput, type TaskDetail, type User } from '../api';
import { relativeDay, timeOfDay } from '../format';
import { useLive } from '../live';
import { breachForTask } from '../sla';
import { parseClaimError } from '../triage';
import { messageOf } from '../usePolling';
import { displayName, withDisplayNames } from '../users';
import { ReassignControl } from './ReassignControl';
import { TriageForm } from './TriageForm';
import { Button, ErrorBanner, Flag, MonoId, SlaBadge, useToast } from './ui';

/**
 * UI-SPEC 5.3: the triage task (R-3). Read-only until it is the viewer's; completing it returns to
 * My tasks with a toast. Conflicts (409, or 404 when someone else completed it) get a banner with
 * the way back; a 400 about one claim shows under that claim.
 */
export function TriagePage({ detail, me, users, busy, onClaim, onReassign }: {
  detail: TaskDetail;
  me: User;
  users: User[];
  /** A claim or reassign is running. */
  busy: boolean;
  onClaim: () => void;
  onReassign: (username: string) => void;
}) {
  const { task, request, claims } = detail;
  const { notifications, reloadMyTasks } = useLive();
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});

  const mine = task.assignee === me.username;
  const isAdmin = me.role === 'ADMIN';
  const claimCount = claims.length;

  const submit = async (routes: RouteInput[]) => {
    setSubmitting(true);
    setConflict(null);
    setFormError(null);
    setRowErrors({});
    try {
      await api.completeTask(task.key, { routes });
      const people = [...new Set(routes.filter((r) => r.assignee).map((r) => displayName(users, r.assignee)))];
      toast.show(routes.length === 0
        ? `Request ${request.referenceNo} rejected. No claims were routed.`
        : `Triage complete for ${request.referenceNo}. ${people.length > 0
          ? `${people.join(', ')} will be notified.`
          : 'All routed claims went to the rules.'}`);
      void reloadMyTasks();
      window.location.hash = '#/tasks';
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflict(withDisplayNames(e.message, users));
      } else if (e instanceof ApiError && e.status === 404) {
        setConflict('This task is no longer open. Someone may have completed it a moment ago.');
      } else if (e instanceof ApiError && e.status === 400 && parseClaimError(e.message)) {
        const { claimId, text } = parseClaimError(e.message)!;
        if (claims.some((c) => c.id === claimId)) setRowErrors({ [claimId]: withDisplayNames(text, users) });
        else setFormError(withDisplayNames(e.message, users));
      } else {
        setFormError(withDisplayNames(messageOf(e), users));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const arrival = request.channel === 'EMAIL'
    ? `received by email from ${displayName(users, request.sender)}`
    : `uploaded by ${displayName(users, request.sender)}`;

  return (
    <section className="focused">
      <header className="task-head">
        <div className="task-head-main">
          <div className="task-eyebrow-row">
            <SlaBadge {...breachForTask(task.key, notifications)} />
          </div>
          <h1 className="task-title">
            <span className="eyebrow">{task.name}</span>
            <MonoId value={request.referenceNo} />
          </h1>
          <p className="task-meta">
            {claimCount} claim{claimCount === 1 ? '' : 's'} · {arrival}
            {task.createdAt && <> · {timeOfDay(task.createdAt)} {relativeDay(task.createdAt).toLowerCase()}</>}
          </p>
          <p className="task-meta">
            <span>Assignee: {task.assignee ? displayName(users, task.assignee) : 'unassigned'}</span>
            {task.candidateGroups.length > 0 && <> · <span>Group: {task.candidateGroups.join(', ')}</span></>}
          </p>
          {request.needsReview && <Flag>The attachment could not be read (R-1.2)</Flag>}
        </div>
        {isAdmin && (
          <div className="task-head-actions">
            {!task.assignee && <Button disabled={busy} onClick={onClaim}>Claim task</Button>}
            <ReassignControl task={task} users={users} busy={busy} onReassign={onReassign} />
          </div>
        )}
      </header>

      {conflict && (
        <ErrorBanner message={conflict}><a href="#/tasks" className="btn btn--secondary">Back to my tasks</a></ErrorBanner>
      )}
      {formError && <ErrorBanner message={formError} />}
      {!mine && (
        <p className="note">
          {task.assignee
            ? `Assigned to ${displayName(users, task.assignee)}. Only the assignee can complete this task.`
            : 'Claim the task to route its claims.'}
        </p>
      )}

      <TriageForm requestRef={request.referenceNo} claims={claims} users={users} busy={submitting || busy}
        readOnly={!mine || conflict !== null} serverErrors={rowErrors}
        onComplete={submit} onReject={() => submit([])} />
    </section>
  );
}
