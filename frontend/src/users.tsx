import { createContext, useCallback, useContext } from 'react';
import type { User } from './api';

/** The active users (GET /api/users), so pages can show people by name instead of user id (U-1). */
const UsersContext = createContext<User[]>([]);
export const UsersProvider = UsersContext.Provider;

/**
 * "admin1" -> "Avery Admin". Anything that is not a known user, such as an email sender's address
 * or "system", is returned as is.
 */
export function displayName(users: User[], username: string | null | undefined): string {
  if (!username) return '';
  return users.find((u) => u.username === username)?.displayName ?? username;
}

/** {@link displayName} with the users from {@link UsersProvider}. */
export function useDisplayName(): (username: string | null | undefined) => string {
  const users = useContext(UsersContext);
  return useCallback((username) => displayName(users, username), [users]);
}

/** Replaces every user id in a backend message with that user's display name (U-1). */
export function withDisplayNames(message: string, users: User[]): string {
  return users.reduce(
    (text, u) => text.replace(new RegExp(`\\b${u.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), u.displayName),
    message,
  );
}
