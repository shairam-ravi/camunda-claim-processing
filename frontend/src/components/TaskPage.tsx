import { useEffect, useState } from 'react';
import { api, ApiError, TASK, type ClaimView, type TaskDetail, type User } from '../api';
import { messageOf } from '../usePolling';
import { displayName } from '../users';
import { DecisionForm } from './DecisionForm';
import { ReassignControl } from './ReassignControl';
import { TriagePage } from './TriagePage';
import { ErrorBanner, Skeleton, useToast } from './ui';

/**
 * One task: claim it (admins, triage), reassign it (admins), and complete it with the form its
 * kind needs (R-3 triage, R-5.2 verify/review, R-3.2 approve outcome).
 */
export function TaskPage({ taskKey, me, users, settleDelayMs = 500 }: {
  taskKey: number;
  me: User;
  users: User[];
  /** Pause between reads while waiting for Camunda's search side to catch up (DEC-18). */
  settleDelayMs?: number;
}) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const toast = useToast();

  const load = () =>
    api.task(taskKey).then((d) => { setDetail(d); setError(null); }).catch((e) => setError(messageOf(e)));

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

  const act = async (action: () => Promise<unknown>, success: string, finished = false, expectAssignee?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      if (finished) {
        setMessage(success);
        setDone(true);
      } else {
        toast.show(success);
        if (expectAssignee) await loadUntilAssignee(expectAssignee);
        else await load();
      }
    } catch (e) {
      setMessage(`Failed: ${messageOf(e)}`);
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <ErrorBanner message={error} onRetry={() => void load()}>
        <a href="#/tasks" className="btn btn--secondary">Back to my tasks</a>
      </ErrorBanner>
    );
  }
  if (!detail) return <Skeleton rows={4} label="Loading the task" />;

  const { task, request, claims } = detail;
  const mine = task.assignee === me.username;
  const isAdmin = me.role === 'ADMIN';
  const claim = task.claimId ? claims.find((c) => String(c.id) === task.claimId) : undefined;

  const claimIt = () => act(() => api.claimTask(task.key), 'You claimed the task.', false, me.username);
  const reassign = (to: string) =>
    act(() => api.assignTask(task.key, to), `Reassigned to ${displayName(users, to)}.`, false, to);

  if (task.elementId === TASK.TRIAGE) {
    return <TriagePage detail={detail} me={me} users={users} busy={busy} onClaim={claimIt} onReassign={reassign} />;
  }

  if (done) {
    return (
      <section>
        <h1>{task.name}</h1>
        <p className="message">{message}</p>
        <a href="#/tasks">Back to my tasks</a>
      </section>
    );
  }

  const complete = (body: { decision?: string; reason?: string }, success: string) =>
    act(() => api.completeTask(task.key, body), success, true);

  return (
    <section>
      <h1>{task.name}</h1>
      <p>
        Request <strong>{request.referenceNo}</strong> from {displayName(users, request.sender)} via {request.channel.toLowerCase()}
        {request.subject && <> — “{request.subject}”</>} · status {request.status}
        {request.needsReview && <span className="flag"> needs review: the attachment could not be read (R-1.2)</span>}
      </p>
      <p>Assignee: {task.assignee ? displayName(users, task.assignee) : 'unassigned'}</p>
      {task.candidateGroups.length > 0 && <p>Group: {task.candidateGroups.join(', ')}</p>}

      {isAdmin && (
        <div className="actions">
          <ReassignControl task={task} users={users} busy={busy} onReassign={reassign} />
        </div>
      )}
      {message && <p className="message">{message}</p>}

      {!mine && <p className="note">Only the assignee can complete this task.</p>}

      {(task.elementId === TASK.VERIFY || task.elementId === TASK.REVIEW) && claim && (
        <>
          <ClaimCard claim={claim} />
          {mine && (
            <DecisionForm busy={busy}
              onSubmit={(decision, reason) => complete({ decision, reason }, `Claim ${claim.claimNumber} ${decision.toLowerCase()}.`)} />
          )}
        </>
      )}

      {task.elementId === TASK.APPROVE_OUTCOME && (
        <>
          <ClaimTable claims={claims} users={users} />
          {mine && (
            <button type="button" disabled={busy}
              onClick={() => complete({}, `Outcome approved for ${request.referenceNo}.`)}>
              Approve outcome
            </button>
          )}
        </>
      )}

      {task.elementId !== TASK.APPROVE_OUTCOME && !claim && <ClaimTable claims={claims} users={users} />}
    </section>
  );
}

function ClaimCard({ claim }: { claim: ClaimView }) {
  return (
    <dl className="claim">
      <dt>Claim</dt><dd>{claim.claimNumber} ({claim.claimType})</dd>
      <dt>Claimant</dt><dd>{claim.claimantName}{claim.claimantRef && ` · ${claim.claimantRef}`}</dd>
      <dt>Amount</dt><dd>{claim.amount} {claim.currency}</dd>
      {claim.incidentDate && <><dt>Incident</dt><dd>{claim.incidentDate}</dd></>}
      {claim.description && <><dt>Description</dt><dd>{claim.description}</dd></>}
      {claim.duplicateOf !== null && <><dt>Flag</dt><dd className="flag">possible duplicate of claim {claim.duplicateOf}</dd></>}
      {claim.slaBreached && <><dt>SLA</dt><dd className="flag">breached</dd></>}
      {claim.decision && <><dt>Rules said</dt><dd>{claim.decision}{claim.decisionReason && `: ${claim.decisionReason}`}</dd></>}
    </dl>
  );
}

function ClaimTable({ claims, users }: { claims: ClaimView[]; users: User[] }) {
  return (
    <table>
      <thead>
        <tr><th>Claim</th><th>Type</th><th>Amount</th><th>Route</th><th>Status</th><th>Decision</th><th>By</th></tr>
      </thead>
      <tbody>
        {claims.map((c) => (
          <tr key={c.id}>
            <td>{c.claimNumber}</td>
            <td>{c.claimType}</td>
            <td>{c.amount} {c.currency}</td>
            <td>{c.routingMode ?? ''}</td>
            <td>{c.status}</td>
            <td>{c.decision ?? ''}{c.decisionReason && <div className="note">{c.decisionReason}</div>}</td>
            <td>{displayName(users, c.decidedBy)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
