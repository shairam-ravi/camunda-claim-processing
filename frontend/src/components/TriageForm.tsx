import { useState } from 'react';
import type { ClaimView, RouteInput, User } from '../api';
import { formatAmount, formatNumber } from '../format';
import {
  AUTO, completeBlocker, describeDuration, initialDrafts, isPerson, SLA_UNITS, summarize, toRoutes,
  validateDrafts, type RouteDraft, type SlaUnit,
} from '../triage';
import { Button, ConfirmDialog, DataTable, Flag, MonoId, useSort } from './ui';

interface Props {
  requestRef: string;
  claims: ClaimView[];
  users: User[];
  onComplete: (routes: RouteInput[]) => void | Promise<void>;
  /** Completes triage with no routes, which rejects the request (R-3.2). */
  onReject: () => void | Promise<void>;
  busy?: boolean;
  /** Until the task is the viewer's: nothing can be changed or submitted (R-6). */
  readOnly?: boolean;
  /** Backend validation messages by claim id. */
  serverErrors?: Record<number, string>;
}

/**
 * UI-SPEC 5.3, R-3: route each claim to the rules or to a person (manual verification). One
 * Route-to select per row; bulk routing for selected rows. Routing nothing means rejecting the
 * whole request (R-3.2).
 */
export function TriageForm({
  requestRef, claims, users, onComplete, onReject, busy = false, readOnly = false, serverErrors = {},
}: Props) {
  const [drafts, setDrafts] = useState<RouteDraft[]>(() => initialDrafts(claims));
  const [editingSla, setEditingSla] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkRoute, setBulkRoute] = useState(AUTO);
  const [rejecting, setRejecting] = useState(false);

  const byId = new Map(claims.map((c) => [c.id, c]));
  const byNumberId = new Map(claims.map((c) => [c.id, c.claimNumber]));
  const nameOf = (u: string) => users.find((x) => x.username === u)?.displayName ?? u;
  const errors = validateDrafts(drafts);
  const blocker = completeBlocker(drafts);
  const currencies = new Set(drafts.map((d) => byId.get(d.claimId)!.currency));
  const sharedCurrency = currencies.size === 1 ? [...currencies][0] : null;

  const update = (claimId: number, change: Partial<RouteDraft>) =>
    setDrafts((all) => all.map((d) => (d.claimId === claimId ? { ...d, ...change } : d)));
  const toggle = (set: Set<number>, id: number) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };
  const allSelected = drafts.length > 0 && selected.size === drafts.length;
  // Upload order until a column is chosen (slice 10). Sorting only reorders rows: choices stay with their claim.
  const { sorted, by, onSort } = useSort(drafts, {
    claim: (d) => byId.get(d.claimId)!.claimantName,
    amount: (d) => byId.get(d.claimId)!.amount,
    route: (d) => (isPerson(d.route) ? nameOf(d.route) : 'Auto (rules)'),
  });

  const routeOptions = (
    <>
      <option value={AUTO}>Auto (rules)</option>
      {users.map((u) => <option key={u.username} value={u.username}>{u.displayName}</option>)}
    </>
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!blocker) void onComplete(toRoutes(drafts));
  };

  return (
    <form onSubmit={submit} className="triage" noValidate>
      {selected.size > 0 && !readOnly && (
        <div className="bulk-strip">
          <span>{selected.size} selected</span>
          <select aria-label="Route selected claims to" value={bulkRoute} onChange={(e) => setBulkRoute(e.target.value)}>
            {routeOptions}
          </select>
          <Button variant="secondary" small
            onClick={() => setDrafts((all) => all.map((d) => (selected.has(d.claimId) ? { ...d, route: bulkRoute } : d)))}>
            Apply
          </Button>
          <Button variant="ghost" small onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}

      {drafts.length === 0 ? (
        <p className="note">This request has no claims to route.</p>
      ) : (
        <DataTable label="Claims to route" className="triage-table" columns={[
          <input key="all" type="checkbox" aria-label="Select all claims" checked={allSelected} disabled={readOnly}
            onChange={() => setSelected(allSelected ? new Set() : new Set(drafts.map((d) => d.claimId)))} />,
          'Claim', sharedCurrency ? `Amount (${sharedCurrency})` : 'Amount', 'Route to', 'SLA',
        ]} sort={{ keys: [null, 'claim', 'amount', 'route', null], by, onSort }}>
          {sorted.map((d) => {
            const c = byId.get(d.claimId)!;
            const error = errors[d.claimId] ?? serverErrors[d.claimId];
            const duplicate = c.duplicateOf !== null && byNumberId.get(c.duplicateOf);
            return (
              <tr key={d.claimId} className={error ? 'has-error' : undefined}>
                <td className="cell-check">
                  <input type="checkbox" aria-label={`Select ${c.claimNumber}`} checked={selected.has(d.claimId)}
                    disabled={readOnly} onChange={() => setSelected((s) => toggle(s, d.claimId))} />
                </td>
                <th scope="row" className="cell-claim">
                  <div className="claimant">
                    <span>{c.claimantName}</span>
                    {c.duplicateOf !== null && (
                      <Flag>{duplicate ? `Possible duplicate of ${duplicate}` : 'Possible duplicate'}</Flag>
                    )}
                  </div>
                  <div className="cell-sub">
                    <MonoId value={c.claimNumber} /> · {c.claimType}{c.claimantRef && <> · {c.claimantRef}</>}
                  </div>
                  {error && <div className="row-error">{error}</div>}
                </th>
                <td className="cell-amount">
                  {sharedCurrency ? formatNumber(c.amount) : formatAmount(c.amount, c.currency)}
                </td>
                <td>
                  <select aria-label={`Route ${c.claimNumber} to`} value={d.route} disabled={readOnly}
                    className={d.route === AUTO ? 'route-select is-auto' : 'route-select'}
                    onChange={(e) => update(d.claimId, { route: e.target.value })}>
                    {routeOptions}
                  </select>
                </td>
                <td className="cell-sla">
                  <SlaCell draft={d} claim={c} readOnly={readOnly}
                    editing={editingSla.has(d.claimId) || d.slaAmount !== ''}
                    onEdit={() => setEditingSla((s) => toggle(s, d.claimId))}
                    onReset={() => {
                      update(d.claimId, { slaAmount: '' });
                      setEditingSla((s) => { const n = new Set(s); n.delete(d.claimId); return n; });
                    }}
                    onChange={(change) => update(d.claimId, change)} />
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}

      {!readOnly && (
        <div className="triage-footer">
          <Button variant="link-danger" disabled={busy} onClick={() => setRejecting(true)}>Reject whole request…</Button>
          <p className="triage-summary" aria-live="polite">{summarize(drafts, nameOf)}</p>
          <Button type="submit" disabled={busy || blocker !== null} disabledReason={busy ? undefined : blocker ?? undefined}>
            Complete triage
          </Button>
        </div>
      )}

      <ConfirmDialog open={rejecting} title={`Reject request ${requestRef}?`} confirmLabel="Reject request" busy={busy}
        onConfirm={() => { setRejecting(false); void onReject(); }} onCancel={() => setRejecting(false)}>
        No claims will be verified. All its claims are cancelled and the request is closed as rejected.
      </ConfirmDialog>
    </form>
  );
}

function SlaCell({ draft, claim, editing, readOnly, onEdit, onReset, onChange }: {
  draft: RouteDraft;
  claim: ClaimView;
  editing: boolean;
  readOnly: boolean;
  onEdit: () => void;
  onReset: () => void;
  onChange: (change: Partial<RouteDraft>) => void;
}) {
  const fallback = describeDuration(claim.defaultSla);

  if (!editing || readOnly) {
    return (
      <span className="sla-default">
        <span className="muted">{isPerson(draft.route) ? fallback : `If rules need review: ${fallback}`}</span>
        {!readOnly && (
          <Button variant="ghost" small aria-label={`Edit SLA for ${claim.claimNumber}`} onClick={onEdit}>Edit</Button>
        )}
      </span>
    );
  }
  return (
    <div className="sla sla-edit">
      <input aria-label={`SLA for ${claim.claimNumber}`} type="text" inputMode="numeric"
        className={draft.slaAmount ? 'sla-amount is-custom' : 'sla-amount'} placeholder="" value={draft.slaAmount}
        onChange={(e) => onChange({ slaAmount: e.target.value })} />
      <select aria-label={`SLA unit for ${claim.claimNumber}`} value={draft.slaUnit}
        onChange={(e) => onChange({ slaUnit: e.target.value as SlaUnit })}>
        {SLA_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
      </select>
      <Button variant="ghost" small aria-label={`Use default SLA for ${claim.claimNumber}`} onClick={onReset}>
        Use default
      </Button>
      <span className="note">Default: {fallback}</span>
    </div>
  );
}
