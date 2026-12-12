import { useState } from 'react';

/** R-5.2: a manual decision, APPROVED or REJECTED, with a reason. */
export function DecisionForm({ onSubmit, busy = false }: {
  onSubmit: (decision: 'APPROVED' | 'REJECTED', reason: string) => void | Promise<void>;
  busy?: boolean;
}) {
  const [reason, setReason] = useState('');
  const missing = reason.trim().length === 0;

  return (
    <form className="decision" onSubmit={(e) => e.preventDefault()}>
      <label>
        Reason
        <textarea value={reason} maxLength={1000} rows={3} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="actions">
        <button type="button" disabled={busy || missing} onClick={() => onSubmit('APPROVED', reason.trim())}>
          Approve claim
        </button>
        <button type="button" disabled={busy || missing} onClick={() => onSubmit('REJECTED', reason.trim())}>
          Reject claim
        </button>
        {missing && <span className="note">A reason is required.</span>}
      </div>
    </form>
  );
}
