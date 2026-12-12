import { useState } from 'react';
import { api, type User } from '../api';
import { SAMPLE_EMAIL_CSV } from '../samples';
import { messageOf, usePolling } from '../usePolling';
import { useDisplayName } from '../users';

const OPEN = new Set(['RECEIVED', 'TRIAGE', 'IN_VERIFICATION', 'AWAITING_APPROVAL']);

/** Requests: upload (R-1), simulated email (DEC-9), the recent list, and cancel for admins (R-3.3). */
export function RequestsPage({ me }: { me: User }) {
  const { data: requests, error, reload } = usePolling(() => api.requests(), [me.username]);
  const nameOf = useDisplayName();
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastMessageId, setLastMessageId] = useState<string | null>(null);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await action());
      await reload();
    } catch (e) {
      setMessage(`Failed: ${messageOf(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const upload = () => run(async () => {
    const r = await api.upload(file!);
    return `Uploaded: ${r.referenceNo} with ${r.claimCount} claim(s).`;
  });

  const email = (messageId: string) => run(async () => {
    setLastMessageId(messageId);
    const r = await api.simulateEmail(messageId, SAMPLE_EMAIL_CSV);
    return r.duplicate
      ? `Duplicate email ${messageId} ignored (R-1.3).`
      : `Email received: ${r.referenceNo} with ${r.claimCount} claim(s).`;
  });

  const cancel = (ref: string) => run(async () => {
    await api.cancelRequest(ref);
    return `Cancel sent for ${ref}. The status changes once the process has finished cancelling.`;
  });

  return (
    <section>
      <h1>Requests</h1>
      <div className="actions">
        <label>
          CSV file{' '}
          <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <button type="button" disabled={!file || busy} onClick={upload}>Upload</button>
        <button type="button" disabled={busy} onClick={() => email(`<demo-${Date.now()}@partner.example.com>`)}>
          Simulate incoming email
        </button>
        <button type="button" disabled={busy || !lastMessageId} onClick={() => email(lastMessageId!)}
          title="Sends the same Message-ID again, to show duplicate detection">
          Resend last email
        </button>
      </div>
      {message && <p className="message">{message}</p>}
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr><th>Reference</th><th>Received</th><th>Channel</th><th>Sender</th><th>Claims</th><th>Status</th><th>Outcome</th><th /></tr>
        </thead>
        <tbody>
          {(requests ?? []).map((r) => (
            <tr key={r.referenceNo}>
              <td>{r.referenceNo}{r.needsReview && <div className="flag">needs review</div>}</td>
              <td>{new Date(r.receivedAt).toLocaleString()}</td>
              <td>{r.channel}</td>
              <td>{nameOf(r.sender)}</td>
              <td>{r.claimCount}</td>
              <td><span className={`status ${r.status.toLowerCase()}`}>{r.status}</span></td>
              <td>{r.approvedCount !== null ? `${r.approvedCount} approved, ${r.rejectedCount} rejected` : ''}</td>
              <td>
                {me.role === 'ADMIN' && OPEN.has(r.status) && (
                  <button type="button" disabled={busy} onClick={() => cancel(r.referenceNo)}>Cancel</button>
                )}
              </td>
            </tr>
          ))}
          {requests?.length === 0 && <tr><td colSpan={8} className="note">No requests yet.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
