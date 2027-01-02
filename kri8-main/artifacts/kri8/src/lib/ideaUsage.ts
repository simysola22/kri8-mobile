import type { IdeaUpdate } from "@workspace/api-client-react";

/**
 * Build the update that switches an idea between used and unused.
 *
 * The API accepts only a calendar date (YYYY-MM-DD) and rejects full
 * timestamps. The UTC day matches the date the server sets for mobile.
 */
export function toggleUsedUpdate(isUsed: boolean | undefined, now: Date = new Date()): IdeaUpdate {
  return isUsed ? { isUsed: false } : { isUsed: true, usedDate: now.toISOString().slice(0, 10) };
}
