import { useState } from 'react';
import type { ClaimView, RouteInput, User } from '../api';
import {
  describeDuration, initialDrafts, SLA_UNITS, toRoutes, validateDrafts, type Mode, type RouteDraft, type SlaUnit,
} from '../triage';

interface Props {
  claims: ClaimView[];
  users: User[];
  onSubmit: (routes: RouteInput[]) => void | Promise<void>;
  busy?: boolean;
}

/** R-3: route each claim to AUTO or MANUAL (with an assignee), or leave it out. */
export function TriageForm({ claims, users, onSubmit, busy = false }: Props) {
  const [drafts, setDrafts] = useState<RouteDraft[]>(() => initialDrafts(claims));
  const [errors, setErrors] = useState<Record<number, string>>({});

  const update = (claimId: number, change: Partial<RouteDraft>) =>
    setDrafts((all) => all.map((d) => (d.claimId === claimId ? { ...d, ...change } : d)));

  const routedCount = drafts.filter((d) => d.mode !== 'SKIP').length;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateDrafts(drafts);
    setErrors(found);
    if (Object.keys(found).length === 0) void onSubmit(toRoutes(drafts));
  };

  const byId = new Map(claims.map((c) => [c.id, c]));

  return (
    <form onSubmit={submit} className="triage" noValidate>
      {drafts.length === 0 && (
        <p className="note">This request has no claims to route. Completing triage rejects it (R-3.2).</p>
      )}
      <table>
        <thead>
          <tr><th>Claim</th><th>Type</th><th>Claimant</th><th>Amount</th><th>Route</th><th>Assignee</th><th>SLA (leave empty for the default)</th></tr>
        </thead>
        <tbody>
          {drafts.map((d) => {
            const c = byId.get(d.claimId)!;
            return (
              <tr key={d.claimId} className={errors[d.claimId] ? 'has-error' : undefined}>
                <td>
                  {c.claimNumber}
                  {c.duplicateOf !== null && <div className="flag">possible duplicate of claim {c.duplicateOf}</div>}
                  {errors[d.claimId] && <div className="error">{errors[d.claimId]}</div>}
                </td>
                <td>{c.claimType}</td>
                <td>{c.claimantName}</td>
                <td>{c.amount} {c.currency}</td>
                <td>
                  <select aria-label={`Route for ${c.claimNumber}`} value={d.mode}
                    onChange={(e) => update(d.claimId, { mode: e.target.value as Mode })}>
                    <option value="AUTO">Auto (rules)</option>
                    <option value="MANUAL">Manual</option>
                    <option value="SKIP">Don't route</option>
                  </select>
                </td>
                <td>
                  {d.mode === 'MANUAL' && (
                    <select aria-label={`Assignee for ${c.claimNumber}`} value={d.assignee}
                      onChange={(e) => update(d.claimId, { assignee: e.target.value })}>
                      <option value="">Choose…</option>
                      {users.map((u) => (
                        <option key={u.username} value={u.username}>{u.displayName} ({u.role.toLowerCase()})</option>
                      ))}
                    </select>
                  )}
                </td>
                <td>
                  {d.mode !== 'SKIP' && (
                    <div className="sla">
                      <input aria-label={`SLA for ${c.claimNumber}`} type="number" min={1} step={1}
                        inputMode="numeric" className="sla-amount" value={d.slaAmount}
                        onChange={(e) => update(d.claimId, { slaAmount: e.target.value })} />
                      <select aria-label={`SLA unit for ${c.claimNumber}`} value={d.slaUnit}
                        onChange={(e) => update(d.claimId, { slaUnit: e.target.value as SlaUnit })}>
                        {SLA_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                      </select>
                      <div className="note">Default: {describeDuration(c.defaultSla)}</div>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="submit" disabled={busy}>{routedCount === 0 ? 'Reject request' : 'Complete triage'}</button>
    </form>
  );
}
