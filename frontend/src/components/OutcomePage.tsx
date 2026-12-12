import { useState } from 'react';
import { api, type ClaimView, type TaskDetail, type User } from '../api';
import { formatAmount, sumByCurrency } from '../format';
import { useLive } from '../live';
import { decidedLate } from '../sla';
import { completionProblem } from '../taskErrors';
import { displayName } from '../users';
import { ReassignControl } from './ReassignControl';
import { Button, ConfirmDialog, DataTable, DecisionBadge, ErrorBanner, MonoId, RowHeader, useToast } from './ui';

/**
 * UI-SPEC 5.5: the admin who triaged signs off the outcome (R-5.3), or cancels the request, which
 * reverts every recorded decision through BPMN compensation (R-3.3, revert-decision).
 */
export function OutcomePage({ detail, me, users, busy, onReassign }: {
  detail: TaskDetail;
  me: User;
  users: User[];
  busy: boolean;
  onReassign: (username: string) => void;
}) {
  const { task, request, claims } = detail;
  const { reloadMyTasks } = useLive();
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const mine = task.assignee === me.username;
  const nameOf = (u: string | null) => displayName(users, u);
  const decided = claims.filter((c) => c.decision !== null);
  const approved = decided.filter((c) => c.decision === 'APPROVED');
  const rejected = decided.filter((c) => c.decision === 'REJECTED');
  const late = decided.filter(decidedLate);
  const notRouted = claims.filter((c) => c.status === 'CANCELLED');
  const revert = decided.length === 1 ? 'reverts the 1 recorded decision' : `reverts all ${decided.length} recorded decisions`;
  const triagedBy = request.triagedBy === me.username ? 'you' : nameOf(request.triagedBy);
  const arrival = request.channel === 'EMAIL' ? `received by email from ${nameOf(request.sender)}` : `uploaded by ${nameOf(request.sender)}`;

  const run = async (action: () => Promise<unknown>, success: string) => {
    setSubmitting(true);
    setConflict(null);
    setFormError(null);
    try {
      await action();
      toast.show(success);
      void reloadMyTasks();
      window.location.hash = '#/tasks';
    } catch (e) {
      const problem = completionProblem(e, users);
      if (problem.kind === 'conflict') setConflict(problem.text);
      else setFormError(problem.text);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="focused">
      <header className="task-head">
        <div className="task-head-main">
          <h1 className="task-title">
            <span className="eyebrow">{task.name} · all claims are decided</span>
            <MonoId value={request.referenceNo} />
          </h1>
          <p className="task-meta">
            {arrival}{request.triagedBy && ` · triaged by ${triagedBy}`} · {claims.length} claim{claims.length === 1 ? '' : 's'}
          </p>
        </div>
        {me.role === 'ADMIN' && (
          <div className="task-head-actions">
            <ReassignControl task={task} users={users} busy={busy} onReassign={onReassign} />
          </div>
        )}
      </header>

      {conflict && (
        <ErrorBanner message={conflict}><a href="#/tasks" className="btn btn--secondary">Back to my tasks</a></ErrorBanner>
      )}
      {formError && <ErrorBanner message={formError} />}

      <div className="tiles">
        <Tile label="Approved" value={String(approved.length)} />
        <Tile label="Rejected" value={String(rejected.length)} />
        <Tile label="Approved amount" value={sumByCurrency(approved)} />
        <Tile label="Decided late" value={`${late.length} of ${decided.length}`} />
      </div>

      <DataTable label="Decisions" columns={['Claim', 'Amount', 'Decision', 'Reason', 'Decided by']}>
        {decided.map((c) => (
          <tr key={c.id}>
            <RowHeader>
              <MonoId value={c.claimNumber} />
              <div className="cell-sub">{c.claimantName} · {c.claimType}</div>
            </RowHeader>
            <td className="cell-amount">{formatAmount(c.amount, c.currency)}</td>
            <td><DecisionBadge decision={c.decision} /></td>
            <td>{c.decisionReason}</td>
            <td>
              <div>{c.decidedBy === 'system' ? 'Rules' : nameOf(c.decidedBy)}</div>
              {secondLine(c) && <div className="cell-sub">{secondLine(c)}</div>}
            </td>
          </tr>
        ))}
      </DataTable>
      {notRouted.length > 0 && (
        <p className="note">Not routed at triage (cancelled): {notRouted.map((c) => c.claimNumber).join(', ')}</p>
      )}

      {mine ? (
        <div className="action-bar">
          <p className="revert-warning">
            <WarnIcon />
            <span>
              <strong>Cancelling now {revert}.</strong> Each claim returns to its earlier state and the revert is
              written to the audit log.
            </span>
          </p>
          <div className="action-bar-buttons">
            <Button variant="danger-outline" disabled={submitting} onClick={() => setConfirmingCancel(true)}>
              Cancel request
            </Button>
            <Button disabled={submitting}
              onClick={() => run(() => api.completeTask(task.key, {}), `Outcome approved for ${request.referenceNo}.`)}>
              Approve outcome
            </Button>
          </div>
          <p className="footnote">Approving completes the request and records the outcome counts.</p>
        </div>
      ) : (
        <p className="note">Only {nameOf(task.assignee) || 'the assignee'} can complete this task.</p>
      )}

      <ConfirmDialog open={confirmingCancel} title={`Cancel request ${request.referenceNo}?`} confirmLabel="Cancel request"
        busy={submitting} onCancel={() => setConfirmingCancel(false)}
        onConfirm={() => {
          setConfirmingCancel(false);
          void run(() => api.cancelRequest(request.referenceNo),
            `Cancelling ${request.referenceNo}. Its decisions are reverted once the process has finished.`);
        }}>
        The request stops and this step closes. Cancelling now {revert}: each claim returns to its earlier state and
        the revert is written to the audit log.
      </ConfirmDialog>
    </section>
  );
}

/** Why a decision needs a second look: decided late, or decided by a person after the rules were inconclusive. */
function secondLine(c: ClaimView): string | null {
  if (c.slaBreached) return 'SLA breached';
  if (c.routingMode === 'AUTO' && c.decidedBy !== 'system') return 'After rules were inconclusive';
  return null;
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="tile panel">
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
    </div>
  );
}

function WarnIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 3 2 21h20L12 3z" />
      <path d="M12 10v5" />
      <path d="M12 18h.01" />
    </svg>
  );
}
