import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_NOTIFICATION_ACTION,
  createResponseDeduplicator,
  getMarkReadSenderId,
  resolveNotificationRoute,
} from '../src/lib/notificationRouting';

// Exactly what the API sends for a new message (see sendExpoPush in social.ts).
const message = { category: 'new_message', messageId: 9, senderId: 42, screen: 'community' };

test('tapping a message notification opens that conversation', () => {
  assert.equal(
    resolveNotificationRoute(DEFAULT_NOTIFICATION_ACTION, message),
    '/(tabs)/community/messages/42',
  );
  assert.equal(resolveNotificationRoute('reply', message), '/(tabs)/community/messages/42');
});

test('tapping an idea reminder opens the idea', () => {
  const reminder = { ideaId: 7, screen: 'idea_detail' };
  assert.equal(resolveNotificationRoute(DEFAULT_NOTIFICATION_ACTION, reminder), '/(tabs)/ideas/7');
  assert.equal(resolveNotificationRoute('open_idea', reminder), '/(tabs)/ideas/7');
});

test('a recognised deep link wins and an unrecognised one falls back', () => {
  const data = { ...message, deepLink: 'kri8://idea/3' };
  assert.equal(resolveNotificationRoute('open', data, () => '/(tabs)/ideas/3'), '/(tabs)/ideas/3');
  assert.equal(resolveNotificationRoute('open', data, () => null), '/(tabs)/community/messages/42');
});

test('dismiss and mark-read actions never navigate', () => {
  for (const action of ['dismiss', 'mark_read', 'accept']) {
    assert.equal(resolveNotificationRoute(action, message), null);
  }
  assert.equal(getMarkReadSenderId('mark_read', message), 42);
  assert.equal(getMarkReadSenderId('reply', message), null);
});

test('malformed identifiers are never placed in a route', () => {
  for (const senderId of ['../settings', '0', -1, 1.5, null, {}, '9'.repeat(30)]) {
    assert.equal(
      resolveNotificationRoute(DEFAULT_NOTIFICATION_ACTION, { category: 'new_message', senderId }),
      '/(tabs)/community',
    );
    assert.equal(getMarkReadSenderId('mark_read', { senderId }), null);
  }
  assert.equal(resolveNotificationRoute(DEFAULT_NOTIFICATION_ACTION, {}), null);
});

test('the same response is handled once', () => {
  const isNew = createResponseDeduplicator(2);
  assert.equal(isNew('a', 'open'), true);
  assert.equal(isNew('a', 'open'), false);
  assert.equal(isNew('a', 'reply'), true);
  assert.equal(isNew('b', 'open'), true);
  assert.equal(isNew('b', 'open'), false);
});
