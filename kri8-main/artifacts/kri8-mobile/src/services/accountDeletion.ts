import { API_BASE_URL } from '@/config/api';
import { clearAllDrafts } from '@/services/DraftService';
import { clearRecentSearches } from '@/services/SearchService';
import { clearQueue } from '@/stores/offlineQueue';

/** Must match the value the API requires. */
export const DELETE_CONFIRMATION = 'DELETE';
const TIMEOUT_MS = 30_000;
const CONNECTION_ERROR = 'Could not reach Kri8. Check your connection and try again.';

/**
 * Permanently delete the signed-in account. Throws a message that can be shown
 * to the user. This is never queued offline: it must not run later by surprise.
 */
export async function requestAccountDeletion(getToken: () => Promise<string | null>): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let body: { code?: unknown; error?: unknown } | null = null;
  try {
    const token = await getToken();
    if (!token) throw new Error('No session token');
    response = await fetch(`${API_BASE_URL}/api/users/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: DELETE_CONFIRMATION }),
      signal: controller.signal,
    });
    if (!response.ok) body = await response.json().catch(() => null);
  } catch {
    throw new Error(CONNECTION_ERROR);
  } finally {
    clearTimeout(timeout);
  }
  if (response.ok) return;
  // An earlier attempt finished but its response was lost.
  if (response.status === 401 && body?.code === 'ACCOUNT_DELETED') return;
  throw new Error(typeof body?.error === 'string' && body.error ? body.error : CONNECTION_ERROR);
}

/** Remove the private content a deleted account left on this device. */
export function clearLocalAccountData(accountId: string): void {
  clearQueue(accountId);
  clearAllDrafts(accountId);
  clearRecentSearches();
}
