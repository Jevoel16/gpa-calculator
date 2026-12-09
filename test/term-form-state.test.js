// The New Term form's mode: new, copy of a saved term, or editing one
const test = require('node:test');
const assert = require('node:assert/strict');
const { Status, initial, transition, isEditing } = require('../public/term-form-state');

const record = { id: 7, termName: 'First Sem' };
const copy = () => transition(initial, { type: 'copyLoaded', record });
const editing = () => transition(initial, { type: 'editLoaded', record });

test('starts as a new term', () => {
  assert.equal(initial.status, Status.NEW);
});

test('copyLoaded: any mode → copy, keeping only the source name', () => {
  assert.deepEqual(copy(), { status: Status.COPY, sourceName: 'First Sem' });
  assert.deepEqual(transition(editing(), { type: 'copyLoaded', record }), copy());
});

test('editLoaded: any mode → editing that record', () => {
  assert.deepEqual(editing(), { status: Status.EDITING, recordId: 7, termName: 'First Sem' });
  const other = transition(editing(), { type: 'editLoaded', record: { id: 8, termName: 'Second Sem' } });
  assert.equal(other.recordId, 8);
  assert.deepEqual(transition(copy(), { type: 'editLoaded', record }), editing());
});

test('cleared: every mode → new', () => {
  for (const state of [initial, copy(), editing()]) {
    assert.equal(transition(state, { type: 'cleared' }), initial);
  }
});

test('pasted: copy → new', () => {
  assert.equal(transition(copy(), { type: 'pasted' }), initial);
});

test('rejected: pasting keeps new and editing as they are', () => {
  assert.equal(transition(initial, { type: 'pasted' }), initial);
  const state = editing();
  assert.equal(transition(state, { type: 'pasted' }), state);
});

test('rejected: unknown events change nothing', () => {
  const state = editing();
  assert.equal(transition(state, { type: 'saved' }), state);
});

test('isEditing matches only the record being edited', () => {
  assert.equal(isEditing(editing(), 7), true);
  assert.equal(isEditing(editing(), 8), false);
  assert.equal(isEditing(copy(), 7), false);
  assert.equal(isEditing(initial, 7), false);
});
