// Deleting your own account: what it needs, what it removes, and that a failure removes nothing
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const express = require('express');
const pool = require('../db/db');
const { hashPassword } = require('../lib/password');
const authRoutes = require('../routes/auth');

let hash;
let auth;
let calls;
let failOn;
let destroyed;
pool.query = async sql => {
  if (sql.includes('auth_attempts')) throw new Error('no database in tests');
  if (sql.startsWith('SELECT password_hash')) return [[{ password_hash: hash }]];
  return [[]];
};
pool.getConnection = async () => ({
  beginTransaction: async () => calls.push('begin'),
  commit: async () => calls.push('commit'),
  rollback: async () => calls.push('rollback'),
  release: () => calls.push('release'),
  query: async (sql, params) => {
    if (failOn && sql.includes(failOn)) throw new Error('database down');
    calls.push([sql.match(/FROM (\w+)/)[1], params]);
    return [{ affectedRows: 1 }];
  },
});

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.session = {
    auth,
    destroy: cb => {
      destroyed = true;
      cb();
    },
  };
  next();
});
app.use('/api/auth', authRoutes);
app.use((err, req, res, next) => res.status(500).json({ error: 'Server error' }));

let server;
let base;
test.before(async () => {
  hash = await hashPassword('my-password-1');
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => {
  auth = { status: 'signed_in', userId: 7 };
  calls = [];
  failOn = null;
  destroyed = false;
});

const remove = body =>
  fetch(base + '/api/auth/account', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

test('the right password deletes every record, session and the account itself, all or nothing', async () => {
  const res = await remove({ currentPassword: 'my-password-1' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /^gpa\.sid=;/);
  assert.equal(destroyed, true);
  assert.deepEqual(
    calls.map(c => (Array.isArray(c) ? c[0] : c)),
    ['begin', 'cgpa_records', 'gpa_records', 'sessions', 'users', 'commit', 'release']
  );
  for (const [, params] of calls.filter(Array.isArray)) assert.ok(params.every(p => p === 7));
});

test('a missing or wrong password, or no session, deletes nothing', async () => {
  assert.equal((await remove({})).status, 400);
  assert.equal((await remove({ currentPassword: 'wrong-password' })).status, 400);
  for (const other of [undefined, { status: 'pending_setup', userId: 7 }]) {
    auth = other;
    assert.equal((await remove({ currentPassword: 'my-password-1' })).status, 401);
  }
  assert.deepEqual(calls, []);
});

test('right after a Google or GitHub sign-in the password is not needed', async () => {
  auth.oauthAt = Date.now();
  assert.equal((await remove({})).status, 200);
});

test('a failure part-way rolls back and keeps the session', async () => {
  failOn = 'DELETE FROM users';
  assert.equal((await remove({ currentPassword: 'my-password-1' })).status, 500);
  assert.deepEqual(calls.slice(-2), ['rollback', 'release']);
  assert.equal(destroyed, false);
});
