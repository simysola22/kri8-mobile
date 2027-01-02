/**
 * Replays the offline mutation queue and reports sync activity.
 *
 * Free of React and native imports so replay behaviour can be tested directly.
 * `useOfflineSync` decides when to run it.
 */
import {
  getQueue,
  dequeue,
  incrementRetry,
  pauseMutation,
  getNextRetryAt,
  supersedeOlderChanges,
} from '@/stores/offlineQueue';
import { analytics } from '@/services/analytics/AnalyticsService';
import { queryClient } from '@/api/queryClient';
import { API_BASE_URL } from '@/config/api';
import type { QueuedMutation } from '@/types';

type SyncStateListener = (ownerId: string, isSyncing: boolean) => void;
const syncStateListeners = new Set<SyncStateListener>();
const activeSyncUsers = new Set<string>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function isSyncActive(ownerId: string): boolean {
  return activeSyncUsers.has(ownerId);
}

export function subscribeSyncState(listener: SyncStateListener): () => void {
  syncStateListeners.add(listener);
  return () => syncStateListeners.delete(listener);
}

function broadcastSyncState(ownerId: string, isSyncing: boolean): void {
  syncStateListeners.forEach((listener) => listener(ownerId, isSyncing));
}

/**
 * Replay one account's queued mutations in order. Safe to call at any time:
 * concurrent calls for the same account are ignored.
 */
export async function runSync(
  getToken: () => Promise<string | null>,
  ownerId?: string,
  getCurrentUserId?: () => string | null | undefined,
): Promise<void> {
  if (!ownerId || activeSyncUsers.has(ownerId)) return;
  const queue = getQueue(ownerId);
  if (queue.length === 0) return;

  activeSyncUsers.add(ownerId);
  broadcastSyncState(ownerId, true);
  let fallbackRetryDelayMs: number | undefined;
  try {
    let token: string | null = null;
    try {
      token = await getToken();
    } catch {
      if (!getCurrentUserId || getCurrentUserId() === ownerId) {
        fallbackRetryDelayMs = 5_000;
      }
      return;
    }
    if (!token) {
      if (!getCurrentUserId || getCurrentUserId() === ownerId) {
        fallbackRetryDelayMs = 5_000;
      }
      return;
    }
    if (getCurrentUserId && getCurrentUserId() !== ownerId) return;

    let successCount = 0;
    let failCount = 0;

    for (const mutation of queue) {
      if (getCurrentUserId && getCurrentUserId() !== ownerId) break;
      try {
        await replayMutation(mutation, token);
        supersedeOlderChanges(mutation, ownerId);
        dequeue(mutation.id, ownerId);
        successCount++;
      } catch (error) {
        const status =
          error instanceof Error &&
          typeof (error as Error & { status?: unknown }).status === 'number'
            ? (error as Error & { status: number }).status
            : undefined;

        // Network failures do not consume the retry budget for every queued
        // item. Stop and wait for the connectivity listener to run again.
        if (status === undefined) {
          // A timeout or connection drop may not emit a fresh NetInfo event
          // when the device remains nominally online. Retry without burning
          // the mutation's server-error retry budget.
          fallbackRetryDelayMs = 5_000;
          failCount++;
          break;
        }

        // Authentication failures affect the whole session, not the queued
        // payload. Stop here and leave every mutation untouched.
        if (status === 401 || status === 403) {
          failCount++;
          break;
        }

        // Permanent client errors need explicit recovery, not endless retries.
        // Keep the original payload in storage for the user to inspect/retry.
        if (status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429) {
          pauseMutation(mutation.id, ownerId, `HTTP ${status}`);
          console.warn(`[SyncEngine] Mutation ${mutation.id} needs attention (HTTP ${status}); retained and paused`);
          failCount++;
          continue;
        }

        const stillQueued = incrementRetry(mutation.id, ownerId, `HTTP ${status}`);
        if (!stillQueued) {
          console.warn(`[SyncEngine] Paused mutation ${mutation.id} after repeated failures; it remains queued`);
        }
        failCount++;

        // Back off the whole queue after throttling or transient server errors.
        if (status === 408 || status === 425 || status === 429 || status >= 500) {
          fallbackRetryDelayMs = 60_000;
          break;
        }
      }
    }

    // Changes queued while this run was in progress are not in its snapshot.
    if (failCount === 0 && getQueue(ownerId).length > 0) fallbackRetryDelayMs = 0;

    if (successCount > 0) {
      void queryClient.invalidateQueries({ queryKey: ['ideas', ownerId] });
      analytics.track('offline_sync_completed', { successCount, failCount });
    } else if (failCount > 0) {
      analytics.track('offline_sync_failed', { failCount });
    }
  } finally {
    activeSyncUsers.delete(ownerId);
    broadcastSyncState(ownerId, false);

    // Actually schedule exponential retries while the authenticated account
    // remains active; a network-change event is not guaranteed after a 5xx.
    const retryTimes = [
      getNextRetryAt(ownerId),
      fallbackRetryDelayMs === undefined ? undefined : Date.now() + fallbackRetryDelayMs,
    ].filter((time) => time !== undefined);
    const retryAt = retryTimes.length ? Math.min(...retryTimes) : undefined;
    const existingTimer = retryTimers.get(ownerId);
    if (existingTimer) clearTimeout(existingTimer);
    retryTimers.delete(ownerId);
    if (retryAt !== undefined && getCurrentUserId) {
      scheduleSync(getToken, ownerId, getCurrentUserId, retryAt - Date.now());
    }
  }
}

/**
 * Run a sync later unless one is already running or scheduled. Needed because
 * a write can fail while the device stays nominally online, in which case no
 * connectivity event ever arrives to trigger the replay.
 */
export function scheduleSync(
  getToken: () => Promise<string | null>,
  ownerId: string,
  getCurrentUserId: () => string | null | undefined,
  delayMs: number = 5_000,
): void {
  if (activeSyncUsers.has(ownerId) || retryTimers.has(ownerId) || getCurrentUserId() !== ownerId) return;
  const timer = setTimeout(() => {
    retryTimers.delete(ownerId);
    if (getCurrentUserId() === ownerId) void runSync(getToken, ownerId, getCurrentUserId);
  }, Math.max(0, delayMs));
  retryTimers.set(ownerId, timer);
}

async function replayMutation(
  mutation: QueuedMutation,
  token: string,
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api${mutation.path}`, {
      method: mutation.method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(mutation.idempotencyKey ? { 'Idempotency-Key': mutation.idempotencyKey } : {}),
      },
      body: mutation.body ? JSON.stringify(mutation.body) : undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
  // DELETE is idempotent for queue replay: a previous attempt may have
  // completed server-side even if the client never received its response.
  if (!res.ok && !(mutation.method === 'DELETE' && res.status === 404)) {
    const error = new Error(`Sync failed: ${res.status}`);
    Object.assign(error, { status: res.status });
    throw error;
  }
}
