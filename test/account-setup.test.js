// Finishing setup moves an account from pending_setup to active, once
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const express = require('express');
const pool = require('../db/db');
const crypto = require('node:crypto');
const { hashPassword } = require('../lib/password');
const authRoutes = require('../routes/auth');

// Each test sets the account row; attempt counters fall back to memory
let account;
let queries;
pool.query = async (sql, params) => {
  queries.push({ sql, params });
  if (sql.includes('auth_attempts')) throw new Error('no database in tests');
  if (sql.startsWith('SELECT id FROM users WHERE username = ? AND id')) return [[]];
  if (sql.startsWith('SELECT status FROM users')) return [account ? [{ status: account.status }] : []];
  if (sql.startsWith('SELECT name, email, status'))
    return [account ? [{ name: 'Ana', email: 'ana@x.edu', ...account }] : []];
  if (sql.startsWith('SELECT id, password_hash, status'))
    return [account ? [{ id: 5, username: 'ana.cruz', ...account }] : []];
  if (sql.startsWith('UPDATE users SET username')) {
    const changed = account && account.status === params[4];
    if (changed) account.status = params[2];
    return [{ affectedRows: changed ? 1 : 0 }];
  }
  return [[]];
};

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.session = {
    auth: { status: 'pending_setup', userId: 5 },
    cookie: {},
    regenerate: cb => cb(),
    save: cb => cb(),
  };
  next();
});
app.use('/api/auth', authRoutes);

let server;
let base;
test.before(async () => {
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => {
  queries = [];
});

const finishSetup = () =>
  fetch(base + '/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ana.cruz', password: 'long-enough-password' }),
  });

test('finishing setup makes the account active, guarded by its old status', async () => {
  account = { status: 'pending_setup' };
  assert.equal((await finishSetup()).status, 200);
  assert.equal(account.status, 'active');
  const update = queries.find(q => q.sql.startsWith('UPDATE users SET username'));
  assert.match(update.sql, /WHERE id = \? AND status = \?/);
  assert.deepEqual([update.params[2], update.params[4]], ['active', 'pending_setup']);
});

test('rejected: an account that is already active cannot be set up again', async () => {
  account = { status: 'active' };
  const res = await finishSetup();
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already set up/);
  assert.equal(
    queries.some(q => q.sql.startsWith('UPDATE users')),
    false
  );
});

test('rejected: a setup that loses the race to another tab changes nothing', async () => {
  account = { status: 'pending_setup' };
  const original = pool.query;
  // Another tab finishes setup between the status read and the update
  pool.query = async (sql, params) => {
    if (sql.startsWith('UPDATE users SET username')) account.status = 'active';
    return original(sql, params);
  };
  try {
    assert.equal((await finishSetup()).status, 409);
  } finally {
    pool.query = original;
  }
});

test('the setup page only answers while the account is still pending', async () => {
  account = { status: 'pending_setup' };
  assert.deepEqual(await (await fetch(base + '/api/auth/setup')).json(), { name: 'Ana', email: 'ana@x.edu' });
  account = { status: 'active' };
  assert.equal((await fetch(base + '/api/auth/setup')).status, 401);
});

const signIn = (password = 'right-password-1') =>
  fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'ana.cruz', password }),
  });

test('signing in replaces a hash made with an older cost', async () => {
  const old = `scrypt$abcd$${crypto.scryptSync('right-password-1', 'abcd', 64).toString('base64')}`;
  account = { status: 'active', password_hash: old };
  const rehash = () => queries.find(q => q.sql.startsWith('UPDATE users SET password_hash'));
  assert.equal((await signIn('wrong-password')).status, 401);
  assert.equal(rehash(), undefined);
  assert.equal((await signIn()).status, 200);
  assert.match(rehash().params[0], /^scrypt\$16384\$8\$5\$/);
  assert.deepEqual(rehash().params.slice(1), [5, old]);
});

test('password sign-in only works for active accounts', async () => {
  account = { status: 'pending_setup', password_hash: await hashPassword('right-password-1') };
  assert.equal((await signIn()).status, 401);
  account = { status: 'active', password_hash: await hashPassword('right-password-1') };
  assert.equal((await signIn()).status, 200);
});
