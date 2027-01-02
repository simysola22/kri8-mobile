/**
 * useSyncStatus
 *
 * Exposes the current background sync state so UI can show subtle indicators.
 * Reads from the offlineQueue and listens to network changes.
 */
import { useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { useAuth } from '@clerk/expo';
import NetInfo from '@react-native-community/netinfo';
import { getQueueSize, getPausedQueue } from '@/stores/offlineQueue';
import { isSyncActive, subscribeSyncState } from '@/services/syncEngine';

export type SyncStatus = 'synced' | 'syncing' | 'pending' | 'offline' | 'attention';

export interface UseSyncStatusResult {
  status: SyncStatus;
  pendingCount: number;
  pausedCount: number;
  isOnline: boolean;
  isSyncing: boolean;
}

export function useSyncStatus(): UseSyncStatusResult {
  const { userId } = useAuth();
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [pausedCount, setPausedCount] = useState(0);

  const refresh = useCallback(() => {
    setPendingCount(userId ? getQueueSize(userId) : 0);
    setPausedCount(userId ? getPausedQueue(userId).length : 0);
  }, [userId]);

  useLayoutEffect(() => {
    // Switch queue counters before paint so a new account never sees the
    // previous account's pending or paused work.
    setIsSyncing(userId ? isSyncActive(userId) : false);
    refresh();
  }, [refresh]);

  useLayoutEffect(() => {
    const unsubscribeSync = subscribeSyncState((ownerId, syncing) => {
      if (ownerId === userId) setIsSyncing(syncing);
    });
    return unsubscribeSync;
  }, [userId]);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = state.isConnected === true && state.isInternetReachable === true;
      setIsOnline(online);
      refresh();
    });
    return unsubscribe;
  }, [refresh]);

  // Poll queue size while the app is active so the indicator stays accurate
  useEffect(() => {
    const interval = setInterval(refresh, 2000);
    return () => clearInterval(interval);
  }, [refresh]);

  let status: SyncStatus;
  if (pausedCount > 0) status = 'attention';
  else if (!isOnline) status = 'offline';
  else if (isSyncing) status = 'syncing';
  else if (pendingCount > 0) status = 'pending';
  else status = 'synced';

  return { status, pendingCount, pausedCount, isOnline, isSyncing };
}
