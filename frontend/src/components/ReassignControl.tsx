import { useState } from 'react';
import { TASK, type Task, type User } from '../api';
import { displayName } from '../users';
import { Button, ConfirmDialog } from './ui';

/**
 * Admins move a task to someone else, after confirming (UI-SPEC 4). Triage, manual review and
 * outcome approval are admin steps, so only admins are offered for them (R-3, R-5.1, R-5.3).
 */
export function ReassignControl({ task, users, busy, onReassign }: {
  task: Task;
  users: User[];
  busy: boolean;
  onReassign: (username: string) => void;
}) {
  const [to, setTo] = useState('');
  const [confirming, setConfirming] = useState(false);
  const adminStep = task.elementId !== TASK.VERIFY;
  const name = displayName(users, to);

  return (
    <span className="reassign">
      <select aria-label="Reassign to" value={to} onChange={(e) => setTo(e.target.value)} disabled={busy}>
        <option value="">Reassign to…</option>
        {users.filter((u) => u.username !== task.assignee && (!adminStep || u.role === 'ADMIN')).map((u) => (
          <option key={u.username} value={u.username}>{u.displayName}</option>
        ))}
      </select>
      <Button variant="secondary" disabled={busy || !to} onClick={() => setConfirming(true)}>Reassign</Button>
      <ConfirmDialog open={confirming} title={`Reassign to ${name}?`} confirmLabel="Reassign" danger={false}
        onConfirm={() => { setConfirming(false); setTo(''); onReassign(to); }} onCancel={() => setConfirming(false)}>
        {name} becomes the assignee and is notified.
        {task.assignee && <> {displayName(users, task.assignee)} no longer sees it in My tasks.</>}
      </ConfirmDialog>
    </span>
  );
}
