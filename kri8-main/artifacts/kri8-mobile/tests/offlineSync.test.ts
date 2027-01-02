import './reactNativeGlobals';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import {
  clearQueue,
  enqueue,
  getPausedQueue,
  getQueue,
  getQueueSize,
  hasPendingMutation,
  incrementRetry,
  pauseMutation,
  retryQueuedMutation,
  setQueueOwner,
  supersedeOlderChanges,
} from '../src/stores/offlineQueue';
import { createTokenUnavailableError, shouldQueueError } from '../src/lib/offlineMutationPolicy';
import { runSync, scheduleSync } from '../src/services/syncEngine';
import { sendOrQueue } from '../src/services/ideaWrites';

const OWNER = 'account-a';
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

const originalFetch = globalThis.fetch;
const getToken = async () => 'token';
const currentUser = () => OWNER;

beforeEach(() => {
  clearQueue(OWNER);
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  mock.method(console, 'log', () => undefined);
  mock.method(console, 'warn', () => undefined);
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  globalThis.fetch = originalFetch;
});

const edit = (id: number, title: string) =>
  enqueue({ method: 'PATCH', path: `/ideas/${id}`, body: { title } }, OWNER);
const titles = () => getQueue(OWNER).map((item) => (item.body as { title: string }).title);

/** Records replayed bodies and answers with the given statuses in turn. */
function stubApi(statuses: number[] = []) {
  const bodies: string[] = [];
  globalThis.fetch = (async (_input, init) => {
    bodies.push((JSON.parse(String(init?.body)) as { title: string }).title);
    return new Response(null, { status: statuses.shift() ?? 204 });
  }) as typeof fetch;
  return bodies;
}

async function flush() {
  for (let index = 0; index < 50; index += 1) await Promise.resolve();
}

test('a newer edit never overtakes an older edit that is backing off', () => {
  const older = edit(1, 'older');
  edit(1, 'newer');
  edit(2, 'other idea');
  incrementRetry(older.id, OWNER, 'HTTP 503');
  assert.deepEqual(titles(), ['other idea']);
  mock.timers.tick(1_000);
  assert.deepEqual(titles(), ['older', 'newer', 'other idea']);
});

test('a change the server rejected does not block later edits', () => {
  pauseMutation(edit(1, 'rejected').id, OWNER, 'HTTP 400');
  edit(1, 'newer');
  assert.deepEqual(titles(), ['newer']);
  assert.equal(getPausedQueue(OWNER).length, 1);
});

test('pending changes are detected per idea and per account', () => {
  const pending = edit(1, 'queued');
  assert.equal(hasPendingMutation('/ideas/1', OWNER), true);
  assert.equal(hasPendingMutation('/ideas/1/mark-used', OWNER), true);
  assert.equal(hasPendingMutation('/ideas/11', OWNER), false);
  assert.equal(hasPendingMutation('/ideas', OWNER), false);
  assert.equal(hasPendingMutation('/ideas/1', 'account-b'), false);
  pauseMutation(pending.id, OWNER);
  assert.equal(hasPendingMutation('/ideas/1', OWNER), false);
});

test('a missing token is saved for later but server rejections are not', () => {
  assert.equal(shouldQueueError(createTokenUnavailableError('/ideas')), true);
  assert.equal(shouldQueueError(new TypeError('Network request failed')), true);
  for (const status of [408, 425, 429, 500, 503]) {
    assert.equal(shouldQueueError(Object.assign(new Error('x'), { status })), true, String(status));
  }
  for (const status of [400, 401, 403, 404, 409]) {
    assert.equal(shouldQueueError(Object.assign(new Error('x'), { status })), false, String(status));
  }
});

test('replay keeps order through a server error and loses nothing', async () => {
  edit(1, 'older');
  edit(1, 'newer');
  const bodies = stubApi([503]);
  await runSync(getToken, OWNER, currentUser);
  assert.deepEqual(bodies, ['older']);
  assert.equal(getQueueSize(OWNER), 2);

  mock.timers.tick(1_000);
  await flush();
  assert.deepEqual(bodies, ['older', 'older', 'newer']);
  assert.equal(getQueueSize(OWNER), 0);
});

test('an edit queued during a sync is sent without waiting for a network event', async () => {
  edit(1, 'first');
  const bodies = stubApi();
  const respond = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    if (bodies.length === 0) edit(1, 'added mid-sync');
    return respond(input, init);
  }) as typeof fetch;
  await runSync(getToken, OWNER, currentUser);
  mock.timers.tick(1);
  await flush();
  assert.deepEqual(bodies, ['first', 'added mid-sync']);
  assert.equal(getQueueSize(OWNER), 0);
});

test('a write queued while online is retried, unless the account changed', async () => {
  edit(1, 'queued');
  const bodies = stubApi();
  let user = OWNER;
  scheduleSync(getToken, OWNER, () => user);
  user = 'account-b';
  mock.timers.tick(5_000);
  await flush();
  assert.deepEqual(bodies, []);

  user = OWNER;
  scheduleSync(getToken, OWNER, () => user);
  mock.timers.tick(5_000);
  await flush();
  assert.deepEqual(bodies, ['queued']);
});

/** Applies writes the way the server does, so tests can check the final idea. */
function stubServer(idea: Record<string, unknown>) {
  globalThis.fetch = (async (_input, init) => {
    Object.assign(idea, JSON.parse(String(init?.body)));
    return Response.json(idea);
  }) as typeof fetch;
  return idea;
}
const patchNow = (body: Record<string, unknown>) =>
  sendOrQueue({ method: 'PATCH', path: '/ideas/1', body }, getToken, OWNER);
const pausedBodies = () => getPausedQueue(OWNER).map((item) => item.body);

test('retrying an old paused change cannot undo a newer saved one', async () => {
  const idea = stubServer({ isProfileVisible: false });
  const old = enqueue({ method: 'PATCH', path: '/ideas/1', body: { isProfileVisible: true } }, OWNER);
  pauseMutation(old.id, OWNER, 'HTTP 500');

  mock.timers.tick(1_000);
  await patchNow({ isProfileVisible: false });
  retryQueuedMutation(old.id, OWNER);
  await runSync(getToken, OWNER, currentUser);
  assert.equal(idea.isProfileVisible, false);
  assert.equal(getQueueSize(OWNER), 0);
});

test('fields the newer change did not touch can still be retried', async () => {
  const idea = stubServer({});
  const old = enqueue({ method: 'PATCH', path: '/ideas/1', body: { title: 'old', notes: 'keep me' } }, OWNER);
  pauseMutation(old.id, OWNER);
  await patchNow({ title: 'new' });
  assert.deepEqual(pausedBodies(), [{ notes: 'keep me' }]);
  retryQueuedMutation(old.id, OWNER);
  await runSync(getToken, OWNER, currentUser);
  assert.deepEqual(idea, { title: 'new', notes: 'keep me' });
});

test('a newer change replayed from the queue also wins', async () => {
  const bodies = stubApi();
  const old = edit(1, 'old');
  pauseMutation(old.id, OWNER);
  edit(1, 'new');
  await runSync(getToken, OWNER, currentUser);
  assert.deepEqual(bodies, ['new']);
  assert.equal(retryQueuedMutation(old.id, OWNER), false);
});

test('a newer change that was not saved leaves the paused one alone', async () => {
  pauseMutation(edit(1, 'old').id, OWNER);
  for (const status of [400, 503]) {
    stubApi([status]);
    await patchNow({ title: 'new' }).catch(() => undefined);
    assert.deepEqual(pausedBodies(), [{ title: 'old' }], String(status));
  }
});

test('only older changes to the same idea and account are replaced', () => {
  setQueueOwner(OWNER);
  for (const id of [1, 2, 11]) pauseMutation(edit(id, `idea ${id}`).id, OWNER);
  const sentAt = Date.now();
  mock.timers.tick(1);
  pauseMutation(edit(1, 'made later').id, OWNER);
  const newer = { method: 'PATCH' as const, path: '/ideas/1', body: { title: 'new' } };
  supersedeOlderChanges(newer, 'account-b', sentAt);
  assert.equal(getQueueSize(OWNER), 4);
  supersedeOlderChanges(newer, OWNER, sentAt);
  assert.deepEqual(pausedBodies(), [{ title: 'idea 2' }, { title: 'idea 11' }, { title: 'made later' }]);
});

test('mark used and delete replace the older changes they cover', () => {
  const pause = (path: string, method: 'PATCH' | 'POST', body: unknown) =>
    pauseMutation(enqueue({ method, path, body }, OWNER).id, OWNER);
  pause('/ideas/1', 'PATCH', { isUsed: false, notes: 'note' });
  pause('/ideas/1/mark-used', 'POST', {});
  pause('/ideas/1/branches', 'POST', { title: 'branch' });
  supersedeOlderChanges({ method: 'POST', path: '/ideas/1/mark-used', body: {} }, OWNER);
  assert.deepEqual(pausedBodies(), [{ notes: 'note' }, { title: 'branch' }]);
  supersedeOlderChanges({ method: 'DELETE', path: '/ideas/1' }, OWNER);
  assert.deepEqual(pausedBodies(), [{ title: 'branch' }]);
});
