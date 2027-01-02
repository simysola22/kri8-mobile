/**
 * NotificationService
 *
 * Interactive push notification architecture.
 * Handles registration, channel setup, action buttons, and deep-link routing.
 *
 * Notification categories (actionable):
 *  - friend_request   → Accept Friend / Dismiss
 *  - new_message      → Reply / Mark Read
 *  - trend_alert      → Open / Dismiss
 *  - reminder         → Open Idea / Dismiss
 *  - collaboration    → Open / Dismiss
 *  - schedule         → Open / Dismiss
 */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { analytics } from './analytics/AnalyticsService';
import { createResponseDeduplicator, type NotificationData } from '@/lib/notificationRouting';
import { API_BASE_URL } from '@/config/api';

// Without a handler, the OS silently drops notifications that arrive while the
// app is open. Notification presentation is not supported on web.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

// ── Types ─────────────────────────────────────────────────────

export type NotificationCategory =
  | 'friend_request'
  | 'new_message'
  | 'trend_alert'
  | 'reminder'
  | 'collaboration'
  | 'schedule';

export interface NotificationPayload {
  category: NotificationCategory;
  title: string;
  body: string;
  data?: Record<string, string | number>;
}

// ── Channel setup (Android) ───────────────────────────────────

async function setupAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await Notifications.setNotificationChannelAsync('default', {
    name: 'General',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#7C6EF5',
  });

  await Notifications.setNotificationChannelAsync('messages', {
    name: 'Messages',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 100],
    lightColor: '#7C6EF5',
  });

  await Notifications.setNotificationChannelAsync('trends', {
    name: 'Trends',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

// ── Action categories (iOS interactive notifications) ─────────

async function setupNotificationCategories(): Promise<void> {
  await Notifications.setNotificationCategoryAsync('friend_request', [
    { identifier: 'accept', buttonTitle: 'Accept', options: { opensAppToForeground: false } },
    { identifier: 'dismiss', buttonTitle: 'Dismiss', options: { isDestructive: true, opensAppToForeground: false } },
  ]);

  await Notifications.setNotificationCategoryAsync('new_message', [
    { identifier: 'reply', buttonTitle: 'Reply', options: { opensAppToForeground: true } },
    { identifier: 'mark_read', buttonTitle: 'Mark Read', options: { opensAppToForeground: false } },
  ]);

  await Notifications.setNotificationCategoryAsync('trend_alert', [
    { identifier: 'open', buttonTitle: 'View Trend', options: { opensAppToForeground: true } },
    { identifier: 'dismiss', buttonTitle: 'Dismiss', options: { isDestructive: false, opensAppToForeground: false } },
  ]);

  await Notifications.setNotificationCategoryAsync('reminder', [
    { identifier: 'open_idea', buttonTitle: 'Open Idea', options: { opensAppToForeground: true } },
    { identifier: 'dismiss', buttonTitle: 'Dismiss', options: { isDestructive: true, opensAppToForeground: false } },
  ]);

  await Notifications.setNotificationCategoryAsync('collaboration', [
    { identifier: 'open', buttonTitle: 'View', options: { opensAppToForeground: true } },
    { identifier: 'dismiss', buttonTitle: 'Dismiss', options: { isDestructive: false, opensAppToForeground: false } },
  ]);
}

// ── Registration ──────────────────────────────────────────────

/**
 * Request permissions, set up channels/categories, and register the push token.
 * Call once after the user signs in.
 */
export async function setupNotifications(token: string): Promise<void> {
  await setupAndroidChannels();

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;
  if (existing !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') return;

  await setupNotificationCategories();

  // Register push token with the backend
  try {
    const tokenData = await Notifications.getExpoPushTokenAsync();
    await fetchWithTimeout(`${API_BASE_URL}/api/users/me/push-token`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ token: tokenData.data, platform: Platform.OS }),
    }, 8_000);
  } catch {
    // Non-fatal — push tokens can be re-registered on next launch
  }
}

/** Mark a conversation as read from the "Mark Read" notification button. */
export async function markConversationRead(authToken: string, senderId: number): Promise<void> {
  // Fetching a conversation marks the partner's messages as read on the server.
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/social/messages/${senderId}?limit=1`, {
    headers: { Authorization: `Bearer ${authToken}` },
  }, 8_000);
  if (!response.ok) throw new Error(`Could not mark conversation as read (${response.status})`);
}

/** Remove the current device token before the user signs out. */
export async function unregisterNotifications(authToken: string): Promise<void> {
  try {
    const tokenData = await Notifications.getExpoPushTokenAsync();
    await fetchWithTimeout(`${API_BASE_URL}/api/users/me/push-token`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ token: tokenData.data }),
    }, 2_500);
  } catch {
    // Sign-out must remain available even if push cleanup cannot reach the API.
  }
}

/** Remove shown and scheduled notifications, which may contain private text. */
export async function clearDeviceNotifications(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Promise.allSettled([
    Notifications.dismissAllNotificationsAsync(),
    Notifications.cancelAllScheduledNotificationsAsync(),
  ]);
}

// ── Action handler ────────────────────────────────────────────

export type NotificationActionHandler = (
  action: string,
  data: NotificationData,
) => void;

const isNewResponse = createResponseDeduplicator();

/**
 * Register a handler for notification taps and action buttons, including the
 * tap that launched the app from a terminated state.
 * Returns an unsubscribe function.
 */
export function onNotificationAction(handler: NotificationActionHandler): () => void {
  if (Platform.OS === 'web') return () => undefined;

  const handleResponse = (response: Notifications.NotificationResponse) => {
    const actionId = response.actionIdentifier;
    if (!isNewResponse(response.notification.request.identifier, actionId)) return;
    // Otherwise the next cold start would replay this response.
    Notifications.clearLastNotificationResponse();

    analytics.track('notification_opened', { action: actionId });
    handler(actionId, response.notification.request.content.data ?? {});
  };

  const sub = Notifications.addNotificationResponseReceivedListener(handleResponse);
  const launchResponse = Notifications.getLastNotificationResponse();
  if (launchResponse) handleResponse(launchResponse);
  return () => sub.remove();
}

/**
 * Register a handler for foreground notifications.
 * Returns an unsubscribe function.
 */
export function onNotificationReceived(
  handler: (notification: Notifications.Notification) => void,
): () => void {
  const sub = Notifications.addNotificationReceivedListener((notification) => {
    analytics.track('notification_received');
    handler(notification);
  });
  return () => sub.remove();
}

// ── Local scheduling (reminders) ─────────────────────────────

/** Schedule a local reminder notification. */
export async function scheduleReminder(
  ideaId: number,
  ideaTitle: string,
  scheduledAt: Date,
): Promise<string> {
  return Notifications.scheduleNotificationAsync({
    content: {
      title: 'Time to create',
      body: ideaTitle,
      categoryIdentifier: 'reminder',
      data: { ideaId, screen: 'idea_detail' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: scheduledAt,
    },
  });
}

/** Cancel a scheduled reminder. */
export async function cancelReminder(notificationId: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(notificationId);
}
