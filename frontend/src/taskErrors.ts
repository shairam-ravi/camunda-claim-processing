import { ApiError, type User } from './api';
import { parseClaimError } from './triage';
import { messageOf } from './usePolling';
import { withDisplayNames } from './users';

/**
 * What to show when completing a task fails (UI-SPEC 6):
 * - conflict: someone else claimed or completed it (409, or 404 because the facade lists only
 *   open tasks). Shown in a banner with the way back to My tasks.
 * - row: a 400 about one claim ("Claim <id>: …", TriageService), shown under that claim.
 * - error: anything else, in a banner.
 * Usernames in backend messages are shown as display names (U-1).
 */
export type CompletionProblem =
  | { kind: 'conflict'; text: string }
  | { kind: 'row'; claimId: number; text: string }
  | { kind: 'error'; text: string };

export function completionProblem(e: unknown, users: User[]): CompletionProblem {
  if (e instanceof ApiError && e.status === 409) return { kind: 'conflict', text: withDisplayNames(e.message, users) };
  if (e instanceof ApiError && e.status === 404) {
    return { kind: 'conflict', text: 'This task is no longer open. Someone may have completed it a moment ago.' };
  }
  if (e instanceof ApiError && e.status === 400) {
    const row = parseClaimError(e.message);
    if (row) return { kind: 'row', claimId: row.claimId, text: withDisplayNames(row.text, users) };
  }
  return { kind: 'error', text: withDisplayNames(messageOf(e), users) };
}
