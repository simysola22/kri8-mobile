import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, ScrollView, View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@clerk/expo';
import { useActiveTheme } from '@/stores/theme';
import { discardQueuedMutation, getPausedQueue, retryQueuedMutation } from '@/stores/offlineQueue';
import { runSync } from '@/hooks/useOfflineSync';
import { useSyncStatus } from '@/hooks/useSyncStatus';

function getMutationSummary(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  for (const key of ['title', 'content', 'insight']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 180);
  }
  return null;
}

export default function SyncRecoveryScreen() {
  const { getToken, userId } = useAuth();
  const currentUserIdRef = useRef(userId);
  currentUserIdRef.current = userId;
  const router = useRouter();
  const theme = useActiveTheme();
  const insets = useSafeAreaInsets();
  const { pendingCount, pausedCount, isOnline, isSyncing } = useSyncStatus();
  const [paused, setPaused] = useState<ReturnType<typeof getPausedQueue>>([]);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setPaused(userId ? getPausedQueue(userId) : []);
  }, [userId]);

  useLayoutEffect(() => {
    // Replace the visible queue immediately when the authenticated account
    // changes; do not briefly render the previous account's recovery items.
    setRetryingId(null);
    refresh();
  }, [refresh]);

  useEffect(() => {
    const interval = setInterval(refresh, 2000);
    return () => clearInterval(interval);
  }, [refresh]);

  const retryOne = async (id: string) => {
    if (!userId || currentUserIdRef.current !== userId || retryingId || isSyncing || !isOnline) return;
    setRetryingId(id);
    retryQueuedMutation(id, userId);
    refresh();
    try {
      await runSync(getToken, userId, () => currentUserIdRef.current);
    } finally {
      if (currentUserIdRef.current === userId) {
        refresh();
        setRetryingId(null);
      }
    }
  };

  const discardOne = (id: string) => {
    if (!userId || currentUserIdRef.current !== userId || isSyncing) return;
    Alert.alert(
      'Discard this queued change?',
      'This removes the saved retry from this device. If the server already processed the request before the connection failed, the server-side change may still exist.',
      [
        { text: 'Keep', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => {
          if (currentUserIdRef.current !== userId) return;
          discardQueuedMutation(id, userId);
          refresh();
        } },
      ],
    );
  };

  const retryAll = async () => {
    if (!userId || currentUserIdRef.current !== userId || retryingId || isSyncing || !isOnline || paused.length === 0) return;
    setRetryingId('all');
    for (const mutation of paused) retryQueuedMutation(mutation.id, userId);
    refresh();
    try {
      await runSync(getToken, userId, () => currentUserIdRef.current);
    } finally {
      if (currentUserIdRef.current === userId) {
        refresh();
        setRetryingId(null);
      }
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.bg, paddingTop: insets.top + 12 }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} accessibilityRole="button">
          <Text style={[styles.back, { color: theme.accent }]}>‹ Back</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: theme.text }]}>Sync recovery</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Your offline changes are kept on this device. Operations that cannot be synced automatically stay here until you retry them.
        </Text>
      </View>

      <View style={[styles.summary, { borderColor: theme.border, backgroundColor: theme.bgGlass }]}>
        <Text style={[styles.summaryText, { color: theme.text }]}>{pendingCount} pending · {pausedCount} need attention{!isOnline ? ' · offline' : ''}</Text>
      </View>

      {paused.length > 0 ? (
        <TouchableOpacity
          style={[styles.retryAll, { backgroundColor: theme.accent }]}
          onPress={() => void retryAll()}
          disabled={retryingId !== null || isSyncing || !isOnline}
          accessibilityRole="button"
        >
          <Text style={styles.retryAllText}>{retryingId === 'all' ? 'Retrying…' : 'Retry all paused changes'}</Text>
        </TouchableOpacity>
      ) : null}

      <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        {paused.length === 0 ? (
          <View style={[styles.empty, { borderColor: theme.border }]}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>No paused changes</Text>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>Your changes are either synced or waiting for a normal retry window.</Text>
          </View>
        ) : paused.map((mutation) => (
          <View key={mutation.id} style={[styles.item, { borderColor: theme.border, backgroundColor: theme.bgGlass }]}>
            <View style={styles.itemTop}>
              <Text style={[styles.method, { color: theme.accent }]}>{mutation.method}</Text>
              <Text style={[styles.retries, { color: theme.textMuted }]}>{mutation.retryCount}/{mutation.maxRetries} attempts</Text>
            </View>
            <Text style={[styles.path, { color: theme.text }]}>{mutation.path}</Text>
            {getMutationSummary(mutation.body) ? (
              <Text style={[styles.summaryPreview, { color: theme.textMuted }]} numberOfLines={2}>
                {getMutationSummary(mutation.body)}
              </Text>
            ) : null}
            <Text style={[styles.timestamp, { color: theme.textMuted }]}>{new Date(mutation.timestamp).toLocaleString()}</Text>
            {mutation.lastError ? <Text style={[styles.error, { color: theme.error }]}>{mutation.lastError}</Text> : null}
            <TouchableOpacity
              style={[styles.retryButton, { borderColor: theme.accent }]}
              onPress={() => void retryOne(mutation.id)}
              disabled={retryingId !== null || isSyncing || !isOnline}
              accessibilityRole="button"
            >
              <Text style={[styles.retryText, { color: theme.accent }]}>{retryingId === mutation.id ? 'Retrying…' : 'Retry this change'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.discardButton}
              onPress={() => discardOne(mutation.id)}
              disabled={isSyncing}
              accessibilityRole="button"
            >
              <Text style={[styles.discardText, { color: theme.error }]}>Discard saved retry…</Text>
            </TouchableOpacity>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 16, gap: 10 },
  back: { fontSize: 15, fontWeight: '600' },
  title: { fontSize: 26, fontWeight: '700' },
  subtitle: { fontSize: 13, lineHeight: 19 },
  summary: { marginHorizontal: 20, borderWidth: 1, borderRadius: 14, padding: 13 },
  summaryText: { fontSize: 13, fontWeight: '600' },
  retryAll: { marginHorizontal: 20, marginTop: 12, borderRadius: 12, padding: 13, alignItems: 'center' },
  retryAllText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  list: { padding: 20, gap: 12, paddingBottom: 48 },
  empty: { borderWidth: 1, borderRadius: 14, padding: 18, gap: 8 },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  emptyText: { fontSize: 13, lineHeight: 19 },
  item: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  itemTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  method: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  retries: { fontSize: 11 },
  path: { fontSize: 13, fontWeight: '600' },
  summaryPreview: { fontSize: 12, lineHeight: 17 },
  timestamp: { fontSize: 11 },
  error: { fontSize: 12, fontWeight: '600' },
  retryButton: { borderWidth: 1, borderRadius: 10, padding: 10, alignItems: 'center', marginTop: 4 },
  retryText: { fontSize: 12, fontWeight: '700' },
  discardButton: { alignItems: 'center', paddingVertical: 7 },
  discardText: { fontSize: 11, fontWeight: '600' },
});
