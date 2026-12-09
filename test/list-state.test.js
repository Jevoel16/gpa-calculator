// Loading a list from the API: skeleton, rows, error, reloads
const test = require('node:test');
const assert = require('node:assert/strict');
const { Status, initial, transition, shownItems } = require('../public/list-state');

const items = [{ id: 1 }, { id: 2 }];
const started = (requestId, from = initial) => transition(from, { type: 'started', requestId });
const loaded = () => transition(started(1), { type: 'loaded', requestId: 1, items });
const failed = () => transition(started(1), { type: 'failed', requestId: 1, message: 'Server error' });

test('starts loading with nothing to show', () => {
  assert.equal(initial.status, Status.LOADING);
  assert.equal(shownItems(initial), null);
});

test('started: loading → loading with the new request', () => {
  assert.deepEqual(started(1), { status: Status.LOADING, requestId: 1, previous: null });
});

test('loaded: loading → loaded with the rows', () => {
  assert.deepEqual(loaded(), { status: Status.LOADED, items });
});

test('failed: loading → failed, keeping only the message', () => {
  assert.deepEqual(failed(), { status: Status.FAILED, message: 'Server error' });
});

test('started: loaded → loading keeps the rows on screen', () => {
  const state = started(2, loaded());
  assert.equal(state.status, Status.LOADING);
  assert.equal(shownItems(state), items);
});

test('started: failed → loading shows the skeleton again', () => {
  assert.equal(shownItems(started(2, failed())), null);
});

test('an empty list is loaded, not missing', () => {
  const state = transition(started(1), { type: 'loaded', requestId: 1, items: [] });
  assert.equal(state.status, Status.LOADED);
  assert.deepEqual(shownItems(state), []);
});

test('rejected: an answer to an older request is ignored', () => {
  const state = started(2, started(1));
  assert.equal(transition(state, { type: 'loaded', requestId: 1, items }), state);
  assert.equal(transition(state, { type: 'failed', requestId: 1, message: 'x' }), state);
});

test('rejected: an answer with no load running is ignored', () => {
  for (const state of [loaded(), failed()]) {
    assert.equal(transition(state, { type: 'loaded', requestId: 1, items: [] }), state);
  }
});

test('rejected: unknown events change nothing', () => {
  const state = loaded();
  assert.equal(transition(state, { type: 'cleared' }), state);
});
