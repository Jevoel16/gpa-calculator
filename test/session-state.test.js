// Who a session belongs to: anonymous, waiting for setup, or signed in
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const {
  SessionStatus,
  readSession,
  transition,
  canResetPassword,
  upgradeLegacySession,
} = require('../lib/session-state');
const app = require('../server');

const anonymous = readSession({});
const pending = { status: SessionStatus.PENDING_SETUP, userId: 5 };
const signedIn = { status: SessionStatus.SIGNED_IN, userId: 7 };

test('a session with no auth is anonymous', () => {
  assert.equal(readSession(undefined).status, SessionStatus.ANONYMOUS);
  assert.equal(anonymous.status, SessionStatus.ANONYMOUS);
  assert.equal(readSession({ auth: signedIn }), signedIn);
});

test('signedIn: any state → signed_in as that user', () => {
  for (const state of [anonymous, pending, signedIn]) {
    assert.deepEqual(transition(state, { type: 'signedIn', userId: 9 }), {
      status: SessionStatus.SIGNED_IN,
      userId: 9,
    });
  }
});

test('setupStarted: any state → pending_setup for that user', () => {
  for (const state of [anonymous, pending, signedIn]) {
    assert.deepEqual(transition(state, { type: 'setupStarted', userId: 9 }), {
      status: SessionStatus.PENDING_SETUP,
      userId: 9,
    });
  }
});

test('setupCompleted: pending_setup → signed_in as the same user', () => {
  assert.deepEqual(transition(pending, { type: 'setupCompleted' }), { status: SessionStatus.SIGNED_IN, userId: 5 });
});

test('passwordChanged: signed_in stays signed_in, without the reset', () => {
  assert.deepEqual(transition(signedIn, { type: 'passwordChanged' }), signedIn);
  assert.deepEqual(transition({ ...signedIn, oauthAt: 1000 }, { type: 'passwordChanged' }), signedIn);
});

test('a password can be reset only in the 10 minutes after an OAuth sign-in', () => {
  const state = transition(anonymous, { type: 'signedIn', userId: 7, oauthAt: 1000 });
  assert.deepEqual(state, { ...signedIn, oauthAt: 1000 });
  const minutes = 60 * 1000;
  assert.equal(canResetPassword(state, 1000 + 9 * minutes), true);
  assert.equal(canResetPassword(state, 1000 + 10 * minutes), false);
  assert.equal(canResetPassword(signedIn), false, 'a password sign-in never allows it');
  assert.equal(canResetPassword({ ...pending, oauthAt: 1000 }, 1000), false);
});

test('rejected: setup can only be finished from pending_setup', () => {
  assert.equal(transition(anonymous, { type: 'setupCompleted' }), null);
  assert.equal(transition(signedIn, { type: 'setupCompleted' }), null);
});

test('rejected: only a signed-in session can change the password', () => {
  assert.equal(transition(anonymous, { type: 'passwordChanged' }), null);
  assert.equal(transition(pending, { type: 'passwordChanged' }), null);
});

test('rejected: unknown events', () => {
  assert.equal(transition(signedIn, { type: 'signedOut' }), null);
});

test('sessions saved before session.auth are converted once', () => {
  const old = { userId: 7 };
  upgradeLegacySession(old);
  assert.deepEqual(old, { auth: signedIn });
  const oldPending = { pendingUserId: 5 };
  upgradeLegacySession(oldPending);
  assert.deepEqual(oldPending, { auth: pending });
  const current = { auth: signedIn, oauthState: 'abc' };
  upgradeLegacySession(current);
  assert.deepEqual(current, { auth: signedIn, oauthState: 'abc' });
});

test('/api/auth/status keeps its shape', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/status`);
    assert.deepEqual(await res.json(), { signedIn: false, pendingSetup: false });
  } finally {
    server.close();
  }
});
