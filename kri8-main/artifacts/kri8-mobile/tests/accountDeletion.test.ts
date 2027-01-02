import './reactNativeGlobals';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { clearLocalAccountData, requestAccountDeletion } from '../src/services/accountDeletion';
import { getEditIdeaDraft, getNewIdeaDraft, saveEditIdeaDraft, saveNewIdeaDraft, setDraftOwner } from '../src/services/DraftService';
import { getRecentSearches, saveRecentSearch } from '../src/services/SearchService';
import { enqueue, getQueueSize } from '../src/stores/offlineQueue';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return store.size; },
    key: (index: number) => [...store.keys()][index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

const originalFetch = globalThis.fetch;
const getToken = async () => 'token';
const respond = (status: number, body?: unknown) => {
  const fetchMock = mock.fn(async (_url: unknown, _init?: RequestInit) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

beforeEach(() => store.clear());
afterEach(() => { globalThis.fetch = originalFetch; });

test('sends the confirmation the server requires', async () => {
  const fetchMock = respond(204);
  await requestAccountDeletion(getToken);
  const [url, init] = fetchMock.mock.calls[0]!.arguments;
  assert.match(String(url), /\/api\/users\/me$/);
  assert.equal(init?.method, 'DELETE');
  assert.deepEqual(JSON.parse(String(init?.body)), { confirmation: 'DELETE' });
});

test('a lost response from an earlier attempt counts as deleted', async () => {
  respond(401, { error: 'gone', code: 'ACCOUNT_DELETED' });
  await requestAccountDeletion(getToken);
});

test('failures are never reported as a deleted account', async () => {
  respond(401, { error: 'Unauthorized' });
  await assert.rejects(requestAccountDeletion(getToken), /Unauthorized/);
  respond(502, { error: 'Please try again to finish.' });
  await assert.rejects(requestAccountDeletion(getToken), /try again to finish/);
  globalThis.fetch = (async () => { throw new TypeError('Network request failed'); }) as typeof fetch;
  await assert.rejects(requestAccountDeletion(getToken), /connection/);
  await assert.rejects(requestAccountDeletion(async () => null), /connection/);
});

test('removes one account from the device and leaves other accounts alone', () => {
  for (const owner of ['user_a', 'user_ab']) {
    setDraftOwner(owner);
    saveNewIdeaDraft({ title: `${owner} new` });
    saveEditIdeaDraft(5, { title: `${owner} edit` });
    enqueue({ method: 'POST', path: '/ideas', body: { title: owner } }, owner);
  }
  saveRecentSearch('private words');

  clearLocalAccountData('user_a');

  assert.deepEqual(getRecentSearches(), []);
  assert.equal(getQueueSize('user_a'), 0);
  assert.equal([...store.keys()].some((key) => key.includes('user_a:')), false);
  assert.equal(getQueueSize('user_ab'), 1);
  setDraftOwner('user_ab');
  assert.equal(getNewIdeaDraft()?.title, 'user_ab new');
  assert.equal(getEditIdeaDraft(5)?.title, 'user_ab edit');
});
