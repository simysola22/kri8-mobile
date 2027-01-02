/**
 * Decides what a notification response should do. Kept free of native imports
 * so every payload the server sends can be covered by tests.
 */

/** Action identifier Expo reports when the notification body itself is tapped. */
export const DEFAULT_NOTIFICATION_ACTION = 'expo.modules.notifications.actions.DEFAULT';

/** Actions whose purpose is to bring the user to the related content. */
const OPENING_ACTIONS = new Set([DEFAULT_NOTIFICATION_ACTION, 'open', 'open_idea', 'reply']);

export type NotificationData = Record<string, unknown>;

function positiveId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^[1-9]\d*$/.test(String(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/**
 * Return the in-app path for a notification response, or null when the action
 * should not navigate (for example "Dismiss" and "Mark Read").
 */
export function resolveNotificationRoute(
  action: string,
  data: NotificationData,
  resolveDeepLink: (url: string) => string | null = () => null,
): string | null {
  if (!OPENING_ACTIONS.has(action)) return null;

  const deepLinkPath = typeof data.deepLink === 'string' ? resolveDeepLink(data.deepLink) : null;
  if (deepLinkPath) return deepLinkPath;

  const ideaId = positiveId(data.ideaId);
  if (ideaId) return `/(tabs)/ideas/${ideaId}`;

  const senderId = positiveId(data.senderId);
  if (senderId) return `/(tabs)/community/messages/${senderId}`;

  if (
    data.category === 'new_message' ||
    data.category === 'friend_request' ||
    data.screen === 'community' ||
    action === 'reply'
  ) {
    return '/(tabs)/community';
  }
  if (data.category === 'trend_alert') return '/(tabs)/ai';
  return null;
}

/** Conversation partner whose messages "Mark Read" applies to, if any. */
export function getMarkReadSenderId(action: string, data: NotificationData): number | null {
  return action === 'mark_read' ? positiveId(data.senderId) : null;
}

/**
 * Report each response once. On a cold start the same response can arrive from
 * both the stored "last response" and the live listener.
 */
export function createResponseDeduplicator(limit = 50): (notificationId: string, action: string) => boolean {
  const seen = new Set<string>();
  return (notificationId, action) => {
    const key = `${notificationId}:${action}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > limit) seen.delete(seen.values().next().value as string);
    return true;
  };
}
