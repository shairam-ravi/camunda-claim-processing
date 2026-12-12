import { useEffect, useState } from 'react';
import { api, ApiError, TASK, type ClaimView, type RouteInput, type TaskDetail, type User } from '../api';
import { messageOf } from '../usePolling';
import { displayName } from '../users';
import { DecisionForm } from './DecisionForm';
import { TriageForm } from './TriageForm';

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
  const [reassignTo, setReassignTo] = useState('');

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
      setMessage(success);
      if (finished) setDone(true);
      else if (expectAssignee) await loadUntilAssignee(expectAssignee);
      else await load();
    } catch (e) {
      setMessage(`Failed: ${messageOf(e)}`);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <section><h1>Task</h1><p className="error">{error}</p><a href="#/tasks">Back to my tasks</a></section>;
  if (!detail) return <p>Loading…</p>;

  const { task, request, claims } = detail;
  const mine = task.assignee === me.username;
  const isAdmin = me.role === 'ADMIN';
  // Triage, manual review and outcome approval are admin steps (R-3, R-5.1, R-5.3).
  const adminStep = task.elementId !== TASK.VERIFY;
  const claim = task.claimId ? claims.find((c) => String(c.id) === task.claimId) : undefined;

  if (done) {
    return (
      <section>
        <h1>{task.name}</h1>
        <p className="message">{message}</p>
        <a href="#/tasks">Back to my tasks</a>
      </section>
    );
  }

  const complete = (body: { routes?: RouteInput[]; decision?: string; reason?: string }, success: string) =>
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

      <div className="actions">
        {!task.assignee && isAdmin && task.elementId === TASK.TRIAGE && (
          <button type="button" disabled={busy} onClick={() => act(() => api.claimTask(task.key), 'You claimed the task.', false, me.username)}>
            Claim task
          </button>
        )}
        {isAdmin && (
          <>
            <select aria-label="Reassign to" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
              <option value="">Reassign to…</option>
              {users.filter((u) => u.username !== task.assignee && (!adminStep || u.role === 'ADMIN')).map((u) => (
                <option key={u.username} value={u.username}>{u.displayName}</option>
              ))}
            </select>
            <button type="button" disabled={busy || !reassignTo}
              onClick={() => act(() => api.assignTask(task.key, reassignTo), `Reassigned to ${displayName(users, reassignTo)}.`, false, reassignTo)}>
              Reassign
            </button>
          </>
        )}
      </div>
      {message && <p className="message">{message}</p>}

      {!mine && <p className="note">Only the assignee can complete this task.</p>}

      {mine && task.elementId === TASK.TRIAGE && (
        <TriageForm claims={claims} users={users} busy={busy}
          onSubmit={(routes) => complete({ routes },
            routes.length === 0 ? 'Request rejected: no claims were routed.' : `Triage complete: ${routes.length} claim(s) routed.`)} />
      )}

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

      {task.elementId !== TASK.TRIAGE && task.elementId !== TASK.APPROVE_OUTCOME && !claim && <ClaimTable claims={claims} users={users} />}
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
