import type { User } from '../api';

/** "Acting as…" (U-1, DEC-5): stored in localStorage and sent as X-User. No real login in the MVP. */
export function UserSwitcher({ users, value, onChange }: {
  users: User[];
  value: string | null;
  onChange: (username: string) => void;
}) {
  return (
    <label className="switcher">
      Acting as{' '}
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {users.map((u) => (
          <option key={u.username} value={u.username}>{u.displayName} ({u.role.toLowerCase()})</option>
        ))}
      </select>
    </label>
  );
}
