// An account's lifecycle: waiting for setup, then active
const test = require('node:test');
const assert = require('node:assert/strict');
const { AccountStatus, transition } = require('../lib/account-status');

test('setupCompleted: pending_setup → active', () => {
  assert.equal(transition(AccountStatus.PENDING_SETUP, { type: 'setupCompleted' }), AccountStatus.ACTIVE);
});

test('rejected: an active account cannot be set up again', () => {
  assert.equal(transition(AccountStatus.ACTIVE, { type: 'setupCompleted' }), null);
});

test('rejected: unknown statuses and events', () => {
  assert.equal(transition('deleted', { type: 'setupCompleted' }), null);
  assert.equal(transition(AccountStatus.PENDING_SETUP, { type: 'reopened' }), null);
});
