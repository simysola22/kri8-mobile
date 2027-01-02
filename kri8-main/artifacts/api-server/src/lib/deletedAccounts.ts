/**
 * Session tokens stay valid for a short time after an account is deleted, and
 * several routes create a user row on first use. Without this record, an open
 * tab or second device could silently recreate the account that was deleted.
 *
 * TODO(production-scale): this record is process-local, like the rate limits.
 * Move it to a shared store before running more than one API instance.
 */
type DeletionState = "deleting" | "deleted";

// Far longer than a Clerk session token lives (60 seconds by default).
const DELETED_TTL_MS = 60 * 60 * 1000;
const accounts = new Map<string, { state: DeletionState; expiresAt: number }>();

export function getDeletionState(clerkUserId: string): DeletionState | null {
  const entry = accounts.get(clerkUserId);
  if (!entry) return null;
  if (entry.expiresAt > Date.now()) return entry.state;
  accounts.delete(clerkUserId);
  return null;
}

export function setDeletionState(clerkUserId: string, state: DeletionState | null): void {
  const now = Date.now();
  for (const [id, entry] of accounts) if (entry.expiresAt <= now) accounts.delete(id);
  if (state) accounts.set(clerkUserId, { state, expiresAt: now + DELETED_TTL_MS });
  else accounts.delete(clerkUserId);
}
