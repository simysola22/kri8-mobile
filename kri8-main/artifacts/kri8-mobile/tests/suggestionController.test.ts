import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createSuggestionController,
  hasEnoughContext,
  type SuggestionContext,
  type SuggestionState,
} from '../src/lib/suggestionController';

type Suggestions = { title?: string };

function setup(fetchSuggestions: (context: SuggestionContext) => Promise<Suggestions>) {
  let calls = 0;
  let state: SuggestionState<Suggestions> | undefined;
  const controller = createSuggestionController<SuggestionContext, Suggestions>({
    fetchSuggestions: (context) => {
      calls += 1;
      return fetchSuggestions(context);
    },
    onStateChange: (next) => { state = next; },
  });
  return { controller, calls: () => calls, state: () => state };
}

const idea = { title: 'House hunting in Lagos' };

test('typing never starts a paid AI request', () => {
  const { controller, calls } = setup(async () => ({ title: 'x' }));
  const text = 'A long idea title typed one character at a time';
  for (let length = 1; length <= text.length; length += 1) {
    controller.contextChanged({ title: text.slice(0, length) });
  }
  assert.equal(calls(), 0);
});

test('one tap makes one request and repeated taps while loading are ignored', async () => {
  const { controller, calls, state } = setup(async () => ({ title: 'Better title' }));
  await Promise.all([controller.request(idea), controller.request(idea), controller.request(idea)]);
  assert.equal(calls(), 1);
  assert.deepEqual(state()?.suggestions, { title: 'Better title' });
  assert.equal(state()?.isLoading, false);
});

test('unchanged content reuses the previous answer after dismissal', async () => {
  const { controller, calls, state } = setup(async () => ({ title: 'Better title' }));
  await controller.request(idea);
  controller.dismiss();
  assert.deepEqual(state()?.suggestions, {});
  await controller.request(idea);
  assert.equal(calls(), 1);
  assert.deepEqual(state()?.suggestions, { title: 'Better title' });
  await controller.request({ title: 'A different idea' });
  assert.equal(calls(), 2);
});

test('failures are reported and can be retried by the user', async () => {
  let fail = true;
  const { controller, calls, state } = setup(async () => {
    if (fail) throw new Error('offline');
    return { title: 'Recovered' };
  });
  await controller.request(idea);
  assert.equal(state()?.isError, true);
  assert.equal(calls(), 1);
  fail = false;
  await controller.request(idea);
  assert.equal(state()?.isError, false);
  assert.deepEqual(state()?.suggestions, { title: 'Recovered' });
});

test('a response arriving after the idea is cleared is discarded', async () => {
  let resolve: (value: Suggestions) => void = () => undefined;
  const { controller, state } = setup(() => new Promise((done) => { resolve = done; }));
  const pending = controller.request(idea);
  controller.contextChanged({ title: '' });
  resolve({ title: 'Stale' });
  await pending;
  assert.deepEqual(state(), { suggestions: {}, isLoading: false, isError: false, isEmpty: false });
});

test('an empty answer is surfaced instead of looking like nothing happened', async () => {
  const { controller, state } = setup(async () => ({}));
  await controller.request(idea);
  assert.equal(state()?.isEmpty, true);
});

test('too little content never reaches the API', async () => {
  const { controller, calls } = setup(async () => ({ title: 'x' }));
  await controller.request({ title: 'abc', insight: 'short' });
  assert.equal(calls(), 0);
  assert.equal(hasEnoughContext({ title: 'abcd' }), true);
});
