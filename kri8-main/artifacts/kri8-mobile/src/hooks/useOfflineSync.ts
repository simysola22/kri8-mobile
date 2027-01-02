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
import { useEffect, useCallback, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useAuth } from '@clerk/expo';
import { getQueueSize } from '@/stores/offlineQueue';
import { isSyncActive, runSync } from '@/services/syncEngine';

// ── Hook ───────────────────────────────────────────────────────

export function useOfflineSync() {
  const { getToken, isSignedIn, userId } = useAuth();
  const currentUserIdRef = useRef(userId);
  // Update during render so an account switch is visible to any in-flight
  // queue runner before it can fetch a token or replay another user's payload.
  currentUserIdRef.current = userId;

  const drainQueue = useCallback(async () => {
    if (!isSignedIn || !userId || isSyncActive(userId)) return;
    if (getQueueSize(userId) === 0) return;
    await runSync(getToken, userId, () => currentUserIdRef.current);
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
