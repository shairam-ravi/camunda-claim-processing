import { useId, useState } from 'react';
import { api, TASK, type ClaimView, type TaskDetail, type User } from '../api';
import { daysBetween, formatAmount, formatDate, relativeDay, timeOfDay } from '../format';
import { useLive } from '../live';
import { breachForTask } from '../sla';
import { completionProblem } from '../taskErrors';
import { usePolling } from '../usePolling';
import { displayName } from '../users';
import { ReassignControl } from './ReassignControl';
import { Button, ErrorBanner, Field, MonoId, SlaBadge, StatusBadge, useToast } from './ui';

type Decision = 'APPROVED' | 'REJECTED';

/**
 * UI-SPEC 5.4: Verify claim (R-5.2) and Review claim manually (R-5.1, rules inconclusive). The
 * decision is saved when the whole request finishes verification (record-decision runs after the
 * last verification), then the admin who triaged signs off the outcome.
 */
export function DecisionPage({ detail, claim, me, users, busy, onReassign }: {
  detail: TaskDetail;
  claim: ClaimView;
  me: User;
  users: User[];
  /** A reassign is running. */
  busy: boolean;
  onReassign: (username: string) => void;
}) {
  const { task, request, claims } = detail;
  const { notifications, reloadMyTasks } = useLive();
  const toast = useToast();
  const { data: requests } = usePolling(() => api.requests(), []);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const radioName = useId();

  const mine = task.assignee === me.username;
  const nameOf = (u: string | null) => displayName(users, u);
  const receivedAt = requests?.find((r) => r.referenceNo === request.referenceNo)?.receivedAt;
  const breach = breachForTask(task.key, notifications);
  const signer = request.triagedBy ? nameOf(request.triagedBy) : 'the admin who triaged it';

  const missing = [!decision && 'Choose Approve or Reject', !reason.trim() && 'enter a reason'].filter(Boolean) as string[];
  const blocker = missing.length === 0 ? null
    : `${missing.join(', and ').replace(/^enter/, 'Enter')}.`;
  const submitLabel = decision === 'APPROVED' ? 'Submit approval' : decision === 'REJECTED' ? 'Submit rejection' : 'Submit decision';

  const submit = async () => {
    if (!decision || blocker) return;
    setSubmitting(true);
    setConflict(null);
    setFormError(null);
    try {
      await api.completeTask(task.key, { decision, reason: reason.trim() });
      toast.show(`${decision === 'APPROVED' ? 'Approval' : 'Rejection'} submitted for ${claim.claimNumber}.`);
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
            <span className="eyebrow">{task.name}</span>
            <span className="title-line"><MonoId value={claim.claimNumber} /> <span className="chip">{claim.claimType}</span></span>
          </h1>
          <p className="task-subtitle">{claim.description ?? claim.claimantName}</p>
          <p className="task-meta">
            <span>Assignee: {nameOf(task.assignee) || 'unassigned'}</span>
            {request.triagedBy && <> · <span>Routed by {nameOf(request.triagedBy)}</span></>}
          </p>
        </div>
        {me.role === 'ADMIN' && (
          <div className="task-head-actions">
            <ReassignControl task={task} users={users} busy={busy} onReassign={onReassign} />
          </div>
        )}
      </header>

      {claim.slaBreached && (
        <div className="sla-banner" role="status" aria-label="SLA breached">
          SLA breached{breach.breachedAt
            ? ` at ${timeOfDay(breach.breachedAt)} ${relativeDay(breach.breachedAt).toLowerCase()}` : ''}.
          {' '}You and the admin who assigned it were notified. You can still decide; it stays marked as SLA breached.
        </div>
      )}
      {conflict && (
        <ErrorBanner message={conflict}><a href="#/tasks" className="btn btn--secondary">Back to my tasks</a></ErrorBanner>
      )}
      {formError && <ErrorBanner message={formError} />}

      <div className="decision-layout">
        <div className="decision-info">
          <section className="panel info-panel" aria-labelledby="claim-panel-title">
            <h2 id="claim-panel-title" className="panel-title">Claim</h2>
            <p className="amount-large">{formatAmount(claim.amount, claim.currency)}</p>
            <dl className="facts">
              {claim.incidentDate && (
                <>
                  <dt>Incident</dt>
                  <dd>
                    {formatDate(claim.incidentDate)}
                    {receivedAt && <> · {daysLabel(daysBetween(claim.incidentDate, receivedAt))}</>}
                  </dd>
                </>
              )}
              <dt>Claimant</dt><dd>{claim.claimantName}</dd>
              {claim.claimantRef && <><dt>Claimant ref</dt><dd><MonoId value={claim.claimantRef} /></dd></>}
              {claim.description && <><dt>Description</dt><dd>{claim.description}</dd></>}
            </dl>
          </section>

          <section className="panel info-panel" aria-labelledby="request-panel-title">
            <h2 id="request-panel-title" className="panel-title">Request</h2>
            <p className="request-line">
              <MonoId value={request.referenceNo} /> <StatusBadge status={request.status} />
            </p>
            <p className="note">
              {request.channel === 'EMAIL' ? `Email from ${nameOf(request.sender)}` : `Uploaded by ${nameOf(request.sender)}`}
            </p>
            <ul className="claim-list">
              {claims.map((c) => (
                <li key={c.id}>
                  <span><MonoId value={c.claimNumber} /> <span className="muted">{c.claimantName}</span></span>
                  <span className="claim-list-state">
                    {c.id === claim.id ? <strong>This claim</strong>
                      : c.status === 'CANCELLED' ? <span className="muted">Not routed</span>
                        : c.routingMode === 'AUTO' && !c.assignee ? 'Rules'
                          : nameOf(c.assignee)}
                    <SlaBadge breached={c.slaBreached} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="panel decision-panel" aria-labelledby="decision-title">
          <h2 id="decision-title" className="panel-title">Your decision</h2>
          {task.elementId === TASK.REVIEW && (
            <p className="review-line">Rules result: inconclusive for {claim.claimType}</p>
          )}
          {!mine ? (
            <p className="note">Only {nameOf(task.assignee) || 'the assignee'} can complete this task.</p>
          ) : (
            <form className="decision" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <fieldset className="radio-cards">
                <legend className="visually-hidden">Decision</legend>
                {(['APPROVED', 'REJECTED'] as const).map((value) => (
                  <label key={value} className="radio-card" data-checked={decision === value}>
                    <input type="radio" name={radioName} value={value} checked={decision === value}
                      onChange={() => setDecision(value)} />
                    <span>
                      <strong>{value === 'APPROVED' ? 'Approve' : 'Reject'}</strong>
                      <span className="radio-card-help">
                        {value === 'APPROVED' ? 'The claim is valid and should be paid.' : 'The claim should not be paid.'}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <Field label="Reason" helper="Required. Shown in the audit log and to the admin.">
                <textarea value={reason} maxLength={1000} rows={4} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <Button type="submit" disabled={submitting || blocker !== null}
                disabledReason={submitting ? undefined : blocker ?? undefined}>
                {submitLabel}
              </Button>
              <p className="footnote">
                Your decision is recorded when the whole request finishes verification, then {signer} signs off the outcome.
              </p>
            </form>
          )}
        </section>
      </div>
    </section>
  );
}

function daysLabel(days: number): string {
  if (days === 0) return 'same day as the request';
  if (days < 0) return 'after the request';
  return `${days} day${days === 1 ? '' : 's'} before the request`;
}
