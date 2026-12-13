import { useId, useState } from 'react';
import { api, ApiError, type RequestSummary, type User } from '../api';
import { relativeDay, timeOfDay } from '../format';
import { SAMPLE_EMAIL_CSV } from '../samples';
import { messageOf, usePolling } from '../usePolling';
import { useDisplayName } from '../users';
import {
  Button, ConfirmDialog, DataTable, EmptyState, ErrorBanner, Flag, MonoId, RowHeader, Skeleton, StatusBadge,
  statusLabel, useSort, useToast,
} from './ui';

/** Requests the backend still lets an admin cancel (R-3.3); a closed one answers 409. */
const OPEN = new Set(['RECEIVED', 'TRIAGE', 'IN_VERIFICATION', 'AWAITING_APPROVAL']);

const FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'open', label: 'In progress', test: (r: RequestSummary) => OPEN.has(r.status) },
  { id: 'completed', label: 'Completed', test: (r: RequestSummary) => r.status === 'COMPLETED' },
  { id: 'closed', label: 'Rejected or cancelled', test: (r: RequestSummary) => r.status === 'REJECTED' || r.status === 'CANCELLED' },
] as const;
type FilterId = (typeof FILTERS)[number]['id'];

const PAGE = 20;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * UI-SPEC 5.1: every incoming request and where it is; add new ones. Upload (R-1), simulated
 * email (DEC-9), cancel for admins (R-3.3). The API returns the latest 100; paging and filter
 * counts are worked out here (DEC-20).
 */
export function RequestsPage({ me }: { me: User }) {
  const { data: requests, error, reload } = usePolling(() => api.requests(), [me.username]);
  const nameOf = useDisplayName();
  const toast = useToast();
  const fileId = useId();

  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState<{ text: string; ref?: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastMessageId, setLastMessageId] = useState<string | null>(null);
  const [emailOff, setEmailOff] = useState(false);
  const [filter, setFilter] = useState<FilterId>('all');
  const [shown, setShown] = useState(PAGE);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setSuccess(null);
    setActionError(null);
    try {
      await action();
      await reload();
    } catch (e) {
      setActionError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = () => run(async () => {
    const r = await api.upload(file!);
    setSuccess({ text: `Uploaded ${r.referenceNo} with ${plural(r.claimCount, 'claim')}.`, ref: r.referenceNo });
  });

  const email = (messageId: string) => run(async () => {
    try {
      setLastMessageId(messageId);
      const r = await api.simulateEmail(messageId, SAMPLE_EMAIL_CSV);
      setSuccess(r.duplicate
        ? { text: 'Duplicate email ignored: it has the same Message-ID as an earlier one (R-1.3).' }
        : { text: `Email received: ${r.referenceNo} with ${plural(r.claimCount, 'claim')}.`, ref: r.referenceNo });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setEmailOff(true); // the demo profile is off: there is no simulated-email endpoint
        return;
      }
      throw e;
    }
  });

  const confirmCancel = () => {
    const ref = cancelling!;
    setCancelling(null);
    void run(async () => {
      await api.cancelRequest(ref);
      toast.show(`Cancelling ${ref}. Its status changes once the process has finished.`);
    });
  };

  const isAdmin = me.role === 'ADMIN'; // R-1, U-1: only admins create requests (2026-12-13)
  const all = requests ?? [];
  const active = FILTERS.find((f) => f.id === filter)!;
  // Newest first (the API's order) until a column is chosen (slice 10); filter and page the sorted rows.
  const { sorted, by, onSort } = useSort(all, {
    reference: (r) => r.referenceNo,
    status: (r) => statusLabel(r.status),
    from: (r) => nameOf(r.sender),
    received: (r) => r.receivedAt,
  });
  const filtered = sorted.filter(active.test);
  const visible = filtered.slice(0, shown);

  return (
    <section className="requests">
      {isAdmin && (
      <div className="intake panel">
        <div className="intake-group">
          <label htmlFor={fileId} className="field-label">CSV file</label>
          <div className="intake-controls">
            <input id={fileId} type="file" accept=".csv,text/csv" aria-describedby={`${fileId}-help`}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Button disabled={!file || busy} onClick={upload}>Upload</Button>
          </div>
          <span id={`${fileId}-help`} className="field-helper">One CSV with one or more claims, up to 10 MB.</span>
        </div>
        <div className="intake-group">
          <span className="field-label">Email intake <span className="badge" data-tone="neutral">Demo</span></span>
          {emailOff ? (
            <span className="field-helper">
              Email simulation is off: the backend runs without the <code>demo</code> profile.
            </span>
          ) : (
            <>
              <div className="intake-controls">
                <Button variant="secondary" disabled={busy}
                  onClick={() => email(`<demo-${Date.now()}@partner.example.com>`)}>Simulate email</Button>
                <Button variant="secondary" disabled={busy || !lastMessageId} onClick={() => email(lastMessageId!)}
                  aria-describedby={`${fileId}-resend`}>Resend last</Button>
              </div>
              <span id={`${fileId}-resend`} className="field-helper">
                Reuses the same Message-ID, so it should be ignored as a duplicate.
              </span>
            </>
          )}
        </div>
      </div>
      )}

      {success && <p className="success-line">{success.text}</p>}
      {actionError && <ErrorBanner message={actionError} />}
      {error && <ErrorBanner message={`Couldn't load requests: ${error}`} onRetry={() => void reload()} />}

      {requests === undefined && !error && <Skeleton rows={5} label="Loading requests" />}

      {requests !== undefined && all.length === 0 && (
        <EmptyState>
          {isAdmin
            ? 'No requests yet. Upload a CSV or simulate an email.'
            : 'No requests yet. An admin uploads them or they arrive by email.'}
        </EmptyState>
      )}

      {all.length > 0 && (
        <>
          <div className="filters" role="group" aria-label="Filter requests">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" className="filter-pill" aria-pressed={filter === f.id}
                onClick={() => { setFilter(f.id); setShown(PAGE); }}>
                {f.label} · {all.filter(f.test).length}
              </button>
            ))}
          </div>

          <DataTable label="Requests" className="requests-table"
            columns={['Reference', 'Status', 'From', 'Received', 'Action']}
            sort={{ keys: ['reference', 'status', 'from', 'received', null], by, onSort }}>
            {visible.map((r) => (
              <tr key={r.referenceNo} className={success?.ref === r.referenceNo ? 'is-new' : undefined}>
                <RowHeader>
                  <MonoId value={r.referenceNo} />
                  <div className="cell-sub">
                    {plural(r.claimCount, 'claim')}
                    {r.needsReview && <> <Flag>Needs review</Flag></>}
                  </div>
                </RowHeader>
                <td className="cell-status">
                  <StatusBadge status={r.status} />
                  {r.status === 'COMPLETED' && r.approvedCount !== null && (
                    <span className="outcome"> · {r.approvedCount} approved, {r.rejectedCount} rejected</span>
                  )}
                </td>
                <td>
                  <span className="from">
                    <ChannelIcon channel={r.channel} />
                    <span className="visually-hidden">{r.channel === 'EMAIL' ? 'Email' : 'Upload'}</span>
                    <span>{nameOf(r.sender)}</span>
                  </span>
                </td>
                <td>
                  <div>{timeOfDay(r.receivedAt)}</div>
                  <div className="cell-sub">{relativeDay(r.receivedAt)}</div>
                </td>
                <td className="cell-action">
                  {me.role === 'ADMIN' && OPEN.has(r.status) && (
                    <Button variant="danger-outline" small disabled={busy}
                      aria-label={`Cancel ${r.referenceNo}`} onClick={() => setCancelling(r.referenceNo)}>
                      Cancel
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>

          {filtered.length === 0 && <p className="note">No requests match this filter.</p>}
          {filtered.length > 0 && (
            <div className="paging">
              <span className="note">Showing {visible.length} of {filtered.length}</span>
              {visible.length < filtered.length && (
                <Button variant="secondary" small onClick={() => setShown((n) => n + PAGE)}>Load more</Button>
              )}
            </div>
          )}
        </>
      )}

      <ConfirmDialog open={cancelling !== null} title={`Cancel request ${cancelling}?`} confirmLabel="Cancel request"
        busy={busy} onConfirm={confirmCancel} onCancel={() => setCancelling(null)}>
        The request stops and its open tasks are closed. Any decisions already recorded are reverted, and the
        revert is written to the audit log.
      </ConfirmDialog>
    </section>
  );
}

function ChannelIcon({ channel }: { channel: string }) {
  return channel === 'EMAIL' ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 16V4" />
      <path d="m7 9 5-5 5 5" />
      <path d="M5 20h14" />
    </svg>
  );
}
