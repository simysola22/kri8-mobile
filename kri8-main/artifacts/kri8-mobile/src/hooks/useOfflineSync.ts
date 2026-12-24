/**
 * SyncEngine hook.
 *
 * Watches network state and drains the offline mutation queue
 * when connectivity returns. Call once in the root layout.
 *
 * Phase 2.5 additions:
 *  - Broadcasts sync status via a module-level event emitter so
 *    useSyncStatus can reflect current state without prop drilling.
 *  - Supports AppState changes (app resume → re-sync).
 *  - Background fetch is registered separately via registerBackgroundSync().
 */
import { useEffect, useRef, useCallback } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useAuth } from '@clerk/expo';
import {
  getQueue,
  dequeue,
  incrementRetry,
  getQueueSize,
} from '@/stores/offlineQueue';
import { analytics } from '@/services/analytics/AnalyticsService';
import type { QueuedMutation } from '@/types';

const BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://kri8-obvh.onrender.com';

type SyncStateListener = (isSyncing: boolean) => void;
const syncStateListeners = new Set<SyncStateListener>();

export function subscribeSyncState(listener: SyncStateListener): () => void {
  syncStateListeners.add(listener);
  return () => syncStateListeners.delete(listener);
}

function broadcastSyncState(isSyncing: boolean): void {
  syncStateListeners.forEach((listener) => listener(isSyncing));
}

// ── Internal sync runner (exported for background fetch use) ───

export async function runSync(getToken: () => Promise<string | null>, ownerId?: string): Promise<void> {
  if (!ownerId) return;
  const queue = getQueue(ownerId);
  if (queue.length === 0) return;

  const token = await getToken();
  if (!token) return;

  let successCount = 0;
  let failCount = 0;

  for (const mutation of queue) {
    try {
      await replayMutation(mutation, token);
      dequeue(mutation.id, ownerId);
      successCount++;
    } catch (error) {
      const status =
        error instanceof Error &&
        typeof (error as Error & { status?: unknown }).status === 'number'
          ? (error as Error & { status: number }).status
          : undefined;

      // Authentication failures affect the whole session, not the queued
      // payload. Stop here and leave every mutation untouched for the next
      // valid session.
      if (status === 401 || status === 403) {
        failCount++;
        break;
      }

      // Never delete user-created work because of an HTTP response. Even a
      // validation/not-found response may be caused by a server rollout or
      // stale local reference; retain it for recovery and continue other work.
      if (status !== undefined && status >= 400 && status < 500) {
        console.warn(`[SyncEngine] Mutation ${mutation.id} needs attention (HTTP ${status}); retained`);
      }

      const stillQueued = incrementRetry(mutation.id, ownerId);
      if (!stillQueued) {
        console.warn(`[SyncEngine] Paused mutation ${mutation.id} after repeated failures; it remains queued`);
      }
      failCount++;

      // Back off the whole queue after throttling or transient server errors.
      if (status === 408 || status === 425 || status === 429 || (status !== undefined && status >= 500)) {
        break;
      }
    }
  }

  if (successCount > 0) {
    analytics.track('offline_sync_completed', { successCount, failCount });
  } else if (failCount > 0) {
    analytics.track('offline_sync_failed', { failCount });
  }
}

async function replayMutation(
  mutation: QueuedMutation,
  token: string,
): Promise<void> {
  const res = await fetch(`${BASE}/api${mutation.path}`, {
    method: mutation.method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: mutation.body ? JSON.stringify(mutation.body) : undefined,
  });
  if (!res.ok) {
    const error = new Error(`Sync failed: ${res.status}`);
    Object.assign(error, { status: res.status });
    throw error;
  }
}

// ── Hook ───────────────────────────────────────────────────────

export function useOfflineSync() {
  const { getToken, isSignedIn, userId } = useAuth();
  const syncingUsers = useRef(new Set<string>());

  const drainQueue = useCallback(async () => {
    if (!isSignedIn || !userId || syncingUsers.current.has(userId)) return;
    if (getQueueSize(userId) === 0) return;

    syncingUsers.current.add(userId);
    broadcastSyncState(true);
    try {
      await runSync(getToken, userId);
    } finally {
      syncingUsers.current.delete(userId);
      broadcastSyncState(false);
    }
  }, [getToken, isSignedIn, userId]);

  // ── Network reconnect ───────────────────────────────────────
  useEffect(() => {
    const unsubscribeNet = NetInfo.addEventListener((state) => {
      const isOnline =
        state.isConnected === true && state.isInternetReachable === true;
      if (isOnline && userId && getQueueSize(userId) > 0) {
        void drainQueue();
      }
    });

    // Drain on mount
    void drainQueue();

    return () => unsubscribeNet();
  }, [drainQueue]);

  // ── App resume (foreground) ─────────────────────────────────
  useEffect(() => {
    const handleAppState = (nextState: AppStateStatus) => {
      if (nextState === 'active' && userId && getQueueSize(userId) > 0) {
        void drainQueue();
      }
    };

    const subscription = AppState.addEventListener('change', handleAppState);
    return () => subscription.remove();
  }, [drainQueue]);

  return { drainQueue };
}
