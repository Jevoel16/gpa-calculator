// Google and GitHub sign-in from the callback on: new accounts, linking by email, refusals and logout
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const { OAuth2Client } = require('google-auth-library');
const pool = require('../db/db');
const app = require('../server');

// A tiny users table. Its email match ignores accents and case, as MySQL's default comparison does.
let users;
const fold = value => String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
pool.query = async (sql, params = []) => {
  if (sql.includes('auth_attempts')) throw new Error('no database in tests');
  const column = (sql.match(/^SELECT .* FROM users WHERE (\w+) = \?/) || [])[1];
  if (column === 'email') return [users.filter(u => fold(u.email) === fold(params[0]))];
  if (column) return [users.filter(u => u[column] === params[0])];
  const link = sql.match(/^UPDATE users SET (google_sub|github_id) = \? WHERE id = \?/);
  if (link) {
    users.find(u => u.id === params[1])[link[1]] = params[0];
    return [{ affectedRows: 1 }];
  }
  const insert = sql.match(/^INSERT INTO users \(name, email, (google_sub|github_id)\)/);
  if (insert) {
    const [name, email, providerId] = params;
    // The unique index compares the same way
    if (users.some(u => fold(u.email) === fold(email))) throw new Error('duplicate email');
    users.push({ id: users.length + 1, name, email, [insert[1]]: providerId, status: 'pending_setup' });
    return [{ insertId: users.length }];
  }
  return [[]];
};

// What each provider answers; every test sets its own
let google;
let github;
OAuth2Client.prototype.getToken = async () => ({ tokens: { id_token: 'token' } });
OAuth2Client.prototype.verifyIdToken = async () => ({ getPayload: () => google });
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('https://github.com/')) return Response.json(github.token);
  if (url === 'https://api.github.com/user') return Response.json(github.user);
  if (url === 'https://api.github.com/user/emails') return Response.json(github.emails);
  return realFetch(url, options);
};

let server;
let base;
test.before(async () => {
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => {
  users = [{ id: 1, name: 'Alice', email: 'alice@example.com', status: 'active' }];
  google = { sub: 'g-1', email: 'alice@example.com', email_verified: true, name: 'Alice' };
  github = {
    token: { access_token: 'token' },
    user: { id: 77, login: 'alice', name: 'Alice' },
    emails: [{ email: 'alice@example.com', primary: true, verified: true }],
  };
});

const cookieOf = res => res.headers.get('set-cookie')?.split(';')[0];

// Starts at the provider button, as a browser does, then returns with the state it was given
async function signIn(provider) {
  const start = await fetch(`${base}/api/auth/${provider}`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await fetch(`${base}/api/auth/${provider}/callback?code=abc&state=${state}`, {
    headers: { cookie: cookieOf(start) },
    redirect: 'manual',
  });
  return { location: res.headers.get('location'), cookie: cookieOf(res), startCookie: cookieOf(start) };
}
const status = async cookie => (await fetch(`${base}/api/auth/status`, { headers: { cookie } })).json();

test('a first Google sign-in creates an account that still has to be set up', async () => {
  google = { sub: 'g-2', email: 'New@Example.com', email_verified: true, name: 'New Student' };
  const { location, cookie } = await signIn('google');
  assert.equal(location, '/setup');
  assert.deepEqual(await status(cookie), { signedIn: false, pendingSetup: true });
  assert.equal(users[1].email, 'new@example.com');
  assert.equal(users[1].google_sub, 'g-2');
});

for (const provider of ['google', 'github']) {
  test(`${provider} links the account with the same verified email and opens the dashboard`, async () => {
    const { location, cookie, startCookie } = await signIn(provider);
    assert.equal(location, '/dashboard');
    assert.deepEqual(await status(cookie), { signedIn: true, pendingSetup: false });
    assert.notEqual(cookie, startCookie, 'the session id changes at sign-in');
    assert.equal(users.length, 1);
    assert.ok(provider === 'google' ? users[0].google_sub === 'g-1' : users[0].github_id === 77);
  });

  test(`${provider} never links a lookalike email with an accent`, async () => {
    const lookalike = 'alice@éxample.com';
    google = { ...google, email: lookalike };
    github.emails[0].email = lookalike;
    const { location } = await signIn(provider);
    assert.equal(location, '/login?error=oauth');
    assert.equal(users[0].google_sub, undefined);
    assert.equal(users[0].github_id, undefined);
  });
}

test('unverified emails are refused', async () => {
  google.email_verified = false;
  assert.equal((await signIn('google')).location, '/login?error=domain');
  github.emails[0].verified = false;
  assert.equal((await signIn('github')).location, '/login?error=email');
  assert.equal(users[0].google_sub, undefined);
});

test('a failed GitHub token exchange returns to the sign-in page', async () => {
  github.token = { error: 'bad_verification_code' };
  assert.equal((await signIn('github')).location, '/login?error=oauth');
});

test('an OAuth sign-in can replace a forgotten password once', async () => {
  const { cookie } = await signIn('google');
  const change = (cookies, body) =>
    fetch(`${base}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: cookies, Origin: base },
      body: JSON.stringify(body),
    });
  const canReset = async cookies =>
    (await (await fetch(`${base}/api/auth/me`, { headers: { cookie: cookies } })).json()).canResetPassword;
  assert.equal(await canReset(cookie), true);
  assert.equal((await change(cookie, { newPassword: 'short' })).status, 400);
  const res = await change(cookie, { newPassword: 'brand-new-pass' });
  assert.equal(res.status, 200);
  const next = cookieOf(res);
  assert.equal(await canReset(next), false);
  const again = await change(next, { newPassword: 'another-new-pass' });
  assert.equal(again.status, 400);
  assert.match((await again.json()).error, /current password/);
});

test('logout ends the session on the server, not only in the browser', async () => {
  const { cookie } = await signIn('google');
  const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie, Origin: base } });
  assert.equal(out.status, 200);
  assert.deepEqual(await status(cookie), { signedIn: false, pendingSetup: false });
});
