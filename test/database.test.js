// The main flows on a real MySQL database. Skipped unless TEST_DATABASE_URL is set (how: docs/development.md)
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');

const url = process.env.TEST_DATABASE_URL;
// These tests delete every row, so only a database named *_test is accepted
if (url && !new URL(url).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must name a database ending in _test');
}

test('main flows on a real database', { skip: !url && 'TEST_DATABASE_URL is not set' }, async t => {
  // Outside "test" the server keeps sessions in MySQL, which is part of what this checks
  Object.assign(process.env, { DATABASE_URL: url, NODE_ENV: 'development' });
  const pool = require('../db/db');
  const Users = require('../services/users');
  const { hashPassword } = require('../lib/password');
  const { CONSENT_VERSION } = require('../lib/grades-consent');
  const app = require('../server');

  const PASSWORD = 'first-password-1';
  const course = (grade, units = 3) => ({ name: 'Calculus', units, grade });
  let alice;

  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await pool.end();
  });

  const send = async (method, path, { cookie, body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: base, ...(cookie ? { cookie } : {}) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  const signIn = (identifier, password = PASSWORD) =>
    send('POST', '/api/auth/login', { body: { identifier, password } });

  t.beforeEach(async () => {
    for (const table of ['cgpa_records', 'gpa_records', 'users', 'sessions', 'auth_attempts']) {
      await pool.query(`DELETE FROM ${table}`);
    }
    const hash = await hashPassword(PASSWORD);
    const add = async name => {
      const [result] = await pool.query(
        "INSERT INTO users (name, email, username, password_hash, status) VALUES (?, ?, ?, ?, 'active')",
        [name, `${name}@example.com`, name, hash]
      );
      await Users.agreeToGrades(result.insertId, CONSENT_VERSION);
      return result.insertId;
    };
    alice = await add('alice');
    await add('bob');
  });

  await t.test('sign in, then create, read, update and delete a term', async () => {
    const { status, cookie } = await signIn('alice');
    assert.equal(status, 200);
    const created = await send('POST', '/api/gpa/save', {
      cookie,
      body: { termName: 'Sem 1', courses: [course('1.50'), course('5.00')] },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.gpa, 3.25);

    const path = `/api/gpa/${created.body.id}`;
    const edit = { termName: 'Sem 1, fixed', courses: [course('1.25')] };
    assert.equal((await send('PUT', path, { cookie, body: edit })).status, 200);
    const [term] = (await send('GET', '/api/gpa/history', { cookie })).body.items;
    assert.deepEqual([term.termName, term.gpa, term.courses], ['Sem 1, fixed', 1.25, [course('1.25')]]);

    assert.equal((await send('DELETE', path, { cookie })).status, 200);
    assert.deepEqual((await send('GET', '/api/gpa/history', { cookie })).body.items, []);
  });

  await t.test('save, list and delete a cumulative GPA', async () => {
    const { cookie } = await signIn('alice@example.com');
    const termIds = [];
    for (const grade of ['1.00', '2.00']) {
      const saved = await send('POST', '/api/gpa/save', {
        cookie,
        body: { termName: grade, courses: [course(grade)] },
      });
      termIds.push(saved.body.id);
    }
    const saved = await send('POST', '/api/gpa/save-cgpa', { cookie, body: { recordName: 'Year 1', termIds } });
    assert.equal(saved.body.cumulativeGpa, 1.5);
    const { items } = (await send('GET', '/api/gpa/cgpa', { cookie })).body;
    assert.deepEqual([items.length, items[0].termCount, items[0].totalUnits], [1, 2, 6]);
    assert.equal((await send('DELETE', `/api/gpa/cgpa/${saved.body.id}`, { cookie })).status, 200);
  });

  await t.test("one user can't read, change or count another's term", async () => {
    const { cookie } = await signIn('alice');
    const term = await send('POST', '/api/gpa/save', { cookie, body: { termName: 'Mine', courses: [course('1.00')] } });
    const bob = (await signIn('bob')).cookie;
    const path = `/api/gpa/${term.body.id}`;
    const edit = { termName: 'Taken', courses: [course('5.00')] };
    assert.deepEqual((await send('GET', '/api/gpa/history', { cookie: bob })).body.items, []);
    assert.equal((await send('PUT', path, { cookie: bob, body: edit })).status, 404);
    assert.equal((await send('DELETE', path, { cookie: bob })).status, 404);
    const cumulative = { cookie: bob, body: { termIds: [term.body.id] } };
    assert.equal((await send('POST', '/api/gpa/calculate-cumulative', cumulative)).status, 400);
    assert.equal((await send('GET', '/api/gpa/history', { cookie })).body.items[0].termName, 'Mine');
  });

  await t.test('a password change signs out other devices, and logout ends the session', async () => {
    const [laptop, phone] = [await signIn('alice'), await signIn('alice')];
    const changed = await send('POST', '/api/auth/password', {
      cookie: laptop.cookie,
      body: { currentPassword: PASSWORD, newPassword: 'second-password-2' },
    });
    assert.equal(changed.status, 200);
    const me = cookie => send('GET', '/api/auth/me', { cookie });
    assert.equal((await me(phone.cookie)).status, 401);
    assert.equal((await me(changed.cookie)).status, 200);
    assert.equal((await signIn('alice')).status, 401, 'the old password stops working');

    assert.equal((await send('POST', '/api/auth/logout', { cookie: changed.cookie })).status, 200);
    assert.equal((await me(changed.cookie)).status, 401);
  });

  await t.test('withdrawing consent deletes the grades, blocks new ones and can be undone', async () => {
    const { cookie } = await signIn('alice');
    const bob = (await signIn('bob')).cookie;
    const term = { termName: 'Sem 1', courses: [course('1.00')] };
    for (const c of [cookie, bob])
      assert.equal((await send('POST', '/api/gpa/save', { cookie: c, body: term })).status, 201);
    const consent = async () => (await send('GET', '/api/auth/me', { cookie })).body.gradesConsent;
    assert.equal((await consent()).status, 'given');
    assert.ok(Math.abs(new Date((await consent()).agreedAt) - Date.now()) < 60_000);

    const withdrawn = await send('DELETE', '/api/auth/grades-consent', { cookie });
    assert.deepEqual(withdrawn.body, { status: 'needed', agreedAt: null });
    assert.deepEqual((await send('GET', '/api/gpa/history', { cookie })).body.items, []);
    assert.equal((await send('GET', '/api/gpa/history', { cookie: bob })).body.items.length, 1);
    assert.equal((await send('POST', '/api/gpa/save', { cookie, body: term })).status, 403);

    const again = await send('POST', '/api/auth/grades-consent', { cookie, body: { version: CONSENT_VERSION } });
    assert.equal(again.body.status, 'given');
    assert.equal((await send('POST', '/api/gpa/save', { cookie, body: term })).status, 201);
  });

  await t.test("deleting an account removes its records and sessions, and nobody else's", async () => {
    const [laptop, phone, bob] = [await signIn('alice'), await signIn('alice'), await signIn('bob')];
    const term = { termName: 'Sem 1', courses: [course('1.00')] };
    for (const { cookie } of [laptop, bob]) {
      const { id } = (await send('POST', '/api/gpa/save', { cookie, body: term })).body;
      await send('POST', '/api/gpa/save-cgpa', { cookie, body: { recordName: 'Year 1', termIds: [id] } });
    }
    const gone = await send('DELETE', '/api/auth/account', {
      cookie: laptop.cookie,
      body: { currentPassword: PASSWORD },
    });
    assert.equal(gone.status, 200);
    assert.equal((await send('GET', '/api/auth/me', { cookie: phone.cookie })).status, 401);
    for (const table of ['users', 'gpa_records', 'cgpa_records', 'sessions']) {
      const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n FROM ${table}`);
      assert.equal(Number(n), 1, `only Bob's row is left in ${table}`);
    }
  });

  await t.test('accents never match another account', async () => {
    assert.equal((await signIn('àlice')).status, 401);
    const github = { id: 42, login: 'mallory', name: 'Mallory' };
    // Depending on the collation this is refused as a duplicate or becomes its own account; never Alice's
    const linked = await Users.findOrCreateGithubUser(github, 'alice@éxample.com').catch(err => err.code);
    assert.notEqual(linked, alice);
    const [[row]] = await pool.query('SELECT github_id FROM users WHERE id = ?', [alice]);
    assert.equal(row.github_id, null);
  });

  await t.test('parallel wrong passwords stop at the limit', async () => {
    const tries = await Promise.all(Array.from({ length: 40 }, () => signIn('alice', 'wrong-password')));
    assert.ok(tries.filter(r => r.status === 401).length <= 10);
  });

  await t.test('history is sorted by the index', async () => {
    const [plan] = await pool.query(
      'EXPLAIN SELECT id FROM gpa_records WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 51',
      [alice]
    );
    assert.equal(plan[0].key, 'idx_gpa_user_created');
    assert.doesNotMatch(plan[0].Extra || '', /filesort/);
  });
});
