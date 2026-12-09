// The Cumulative view's calculation state machine
const test = require('node:test');
const assert = require('node:assert/strict');
const { Status, initial, transition, shownResult, canSave } = require('../public/cumulative-state');

const inputs = { scaleId: 'msu-iit', termIds: [1, 2], additionalSubjects: [] };
const result = { scaleId: 'msu-iit', totalUnits: 21, totalGradePoints: 31.5, cumulativeGpa: 1.5, gpaUnits: 21 };

const calculating = (requestId, from = initial) => transition(from, { type: 'started', requestId, inputs });
const ready = () => transition(calculating(1), { type: 'succeeded', requestId: 1, result });
const failed = () => transition(calculating(1), { type: 'failed', requestId: 1, message: 'Server error' });

test('starts idle', () => {
  assert.equal(initial.status, Status.IDLE);
  assert.equal(shownResult(initial), null);
});

test('started: idle → calculating with nothing to show yet', () => {
  const state = calculating(1);
  assert.deepEqual(state, { status: Status.CALCULATING, requestId: 1, inputs, previous: null });
});

test('succeeded: calculating → ready with the inputs that produced it', () => {
  assert.deepEqual(ready(), { status: Status.READY, inputs, result });
});

test('failed: calculating → failed, keeping only the message', () => {
  assert.deepEqual(failed(), { status: Status.FAILED, message: 'Server error' });
});

test('started: ready → calculating keeps the last result on screen', () => {
  const state = calculating(2, ready());
  assert.equal(state.status, Status.CALCULATING);
  assert.equal(shownResult(state), result);
});

test('started: calculating → calculating replaces the request and keeps the last result', () => {
  const state = calculating(3, calculating(2, ready()));
  assert.equal(state.requestId, 3);
  assert.equal(shownResult(state), result);
});

test('started: failed → calculating shows nothing until the new answer', () => {
  assert.equal(shownResult(calculating(2, failed())), null);
});

test('cleared: every state goes back to idle', () => {
  for (const state of [initial, calculating(1), ready(), failed()]) {
    assert.equal(transition(state, { type: 'cleared' }), initial);
  }
});

test('rejected: an answer to an older request is ignored', () => {
  const state = calculating(2, calculating(1));
  assert.equal(transition(state, { type: 'succeeded', requestId: 1, result }), state);
  assert.equal(transition(state, { type: 'failed', requestId: 1, message: 'x' }), state);
});

test('rejected: an answer with no calculation running is ignored', () => {
  for (const state of [initial, ready(), failed()]) {
    assert.equal(transition(state, { type: 'succeeded', requestId: 1, result }), state);
  }
});

test('rejected: unknown events change nothing', () => {
  const state = ready();
  assert.equal(transition(state, { type: 'saved' }), state);
});

test('canSave only for a finished result with counted units', () => {
  assert.equal(canSave(initial), false);
  assert.equal(canSave(calculating(2, ready())), false);
  assert.equal(canSave(failed()), false);
  assert.equal(canSave(ready()), true);
  const noUnits = transition(calculating(1), { type: 'succeeded', requestId: 1, result: { ...result, gpaUnits: 0 } });
  assert.equal(canSave(noUnits), false);
});
