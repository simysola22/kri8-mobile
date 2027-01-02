/**
 * Sends idea requests and saves writes on the device when they cannot be
 * delivered. Free of React so the offline behaviour can be tested directly.
 */
import { enqueue, getQueueOwner, hasPendingMutation, supersedeOlderChanges } from '@/stores/offlineQueue';
import { runSync, scheduleSync } from '@/services/syncEngine';
import { createTokenUnavailableError, shouldQueueError } from '@/lib/offlineMutationPolicy';
import { API_BASE_URL } from '@/config/api';

export async function apiFetch<T>(
  path: string,
  getToken: () => Promise<string | null>,
  options?: RequestInit,
): Promise<T> {
  const token = await getToken().catch(() => null);
  if (!token) throw createTokenUnavailableError(path);
  const res = await fetch(`${API_BASE_URL}/api${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options?.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    const error = new Error(`API error ${res.status}: ${path}`);
    Object.assign(error, { status: res.status });
    throw error;
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

interface QueuedResult {
  queuedOffline: true;
  queueId: string;
}

/**
 * Send a write, or save it on the device when it cannot be delivered now.
 * Validation errors are surfaced immediately instead of replaying forever.
 */
export async function sendOrQueue<T>(
  request: { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown; idempotencyKey?: string },
  getToken: () => Promise<string | null>,
  accountId: string | null | undefined,
): Promise<T | QueuedResult> {
  const saveForLater = (ownerId: string): QueuedResult => ({
    queuedOffline: true,
    queueId: enqueue(request, ownerId).id,
  });

  // Sending this directly would let the earlier queued change overwrite it.
  if (accountId && hasPendingMutation(request.path, accountId)) {
    const queued = saveForLater(accountId);
    void runSync(getToken, accountId, getQueueOwner);
    return queued;
  }
  const sentAt = Date.now();
  try {
    const result = await apiFetch<T>(request.path, getToken, {
      method: request.method,
      headers: request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : undefined,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    // A paused older change must not undo this one when it is retried.
    if (accountId) supersedeOlderChanges(request, accountId, sentAt);
    return result;
  } catch (error) {
    if (!accountId || !shouldQueueError(error)) throw error;
    const queued = saveForLater(accountId);
    scheduleSync(getToken, accountId, getQueueOwner);
    return queued;
  }
}
