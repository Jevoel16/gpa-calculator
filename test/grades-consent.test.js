// No grade is stored without consent, and withdrawing deletes what was stored
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./helpers/env');
const express = require('express');
const pool = require('../db/db');
const { ConsentStatus, CONSENT_VERSION, consentStatus, transition } = require('../lib/grades-consent');
const gpaRoutes = require('../routes/gpa');
const authRoutes = require('../routes/auth');

const { NEEDED, GIVEN } = ConsentStatus;

test('only the current version counts as consent', () => {
  assert.equal(consentStatus(CONSENT_VERSION), GIVEN);
  for (const old of [null, undefined, '', '2020-01-01']) assert.equal(consentStatus(old), NEEDED);
});

test('agreed: only to the current version; withdrawn: from any status', () => {
  for (const status of [NEEDED, GIVEN]) {
    assert.equal(transition(status, { type: 'agreed', version: CONSENT_VERSION }), GIVEN);
    assert.equal(transition(status, { type: 'withdrawn' }), NEEDED);
    assert.equal(transition(status, { type: 'agreed', version: '2020-01-01' }), null, 'rejected: another version');
    assert.equal(transition(status, { type: 'ignored' }), null, 'rejected: unknown event');
  }
});

test('the dialog shows the version it records, with the box unticked', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard.html'), 'utf8');
  assert.match(html, new RegExp(`id="consentDialog"[^>]*data-version="${CONSENT_VERSION}"`));
  const box = html.match(/<input[^>]*id="consentCheck"[^>]*>/)[0];
  assert.doesNotMatch(box, /checked/);
});

// One user, in memory
let user;
let writes;
const run = async (sql, params = []) => {
  if (sql.startsWith('SELECT grades_consent_version'))
    return [[{ version: user.version, agreedAt: user.version ? new Date(0) : null }]];
  if (sql.startsWith('SELECT default_scale')) return [[{ defaultScale: 'msu-iit' }]];
  if (sql.startsWith('SELECT scale_id')) return [[{ scaleId: 'msu-iit' }]];
  if (sql.startsWith('SELECT')) return [[]];
  writes.push(
    sql
      .match(/^(INSERT INTO|DELETE FROM|UPDATE) (\w+)/)
      .slice(1)
      .join(' ')
  );
  if (sql.startsWith('UPDATE users')) user.version = sql.includes('grades_consent_version = NULL') ? null : params[0];
  return [{ insertId: 1, affectedRows: 1 }];
};
pool.query = run;
pool.getConnection = async () => ({
  beginTransaction: async () => {},
  commit: async () => writes.push('commit'),
  rollback: async () => {},
  release: () => {},
  query: run,
});

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.session = { auth: { status: 'signed_in', userId: 7 } };
  next();
});
app.use('/api/gpa', gpaRoutes);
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
  user = { version: null };
  writes = [];
});

const send = (method, url, body) =>
  fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
const term = { termName: 'Sem 1', courses: [{ name: 'Calculus', units: 3, grade: '1.50' }] };
const cgpa = { recordName: 'Year 1', additionalSubjects: term.courses };

test('every way of storing a grade is refused without consent, or with an old one', async () => {
  for (const version of [null, '2020-01-01']) {
    user.version = version;
    for (const [method, url, body] of [
      ['POST', '/api/gpa/save', term],
      ['PUT', '/api/gpa/5', term],
      ['POST', '/api/gpa/save-cgpa', cgpa],
    ]) {
      const res = await send(method, url, body);
      assert.equal(res.status, 403, `${method} ${url}`);
      assert.match((await res.json()).error, /Agree to storing your grades/);
    }
  }
  assert.deepEqual(writes, []);
  // Calculating stores nothing, so it needs no consent
  assert.equal((await send('POST', '/api/gpa/calculate-cumulative', cgpa)).status, 200);
});

test('agreeing records the version and date, then grades can be saved', async () => {
  assert.equal((await send('POST', '/api/auth/grades-consent', { version: '2020-01-01' })).status, 409);
  assert.equal((await send('POST', '/api/auth/grades-consent', {})).status, 409);
  assert.equal(user.version, null);
  const res = await send('POST', '/api/auth/grades-consent', { version: CONSENT_VERSION });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: GIVEN, agreedAt: '1970-01-01T00:00:00.000Z' });
  assert.equal((await send('POST', '/api/gpa/save', term)).status, 201);
});

test('withdrawing deletes the saved grades and keeps the account', async () => {
  user.version = CONSENT_VERSION;
  const res = await send('DELETE', '/api/auth/grades-consent');
  assert.deepEqual(await res.json(), { status: NEEDED, agreedAt: null });
  assert.deepEqual(writes, ['UPDATE users', 'DELETE FROM cgpa_records', 'DELETE FROM gpa_records', 'commit']);
  assert.equal((await send('POST', '/api/gpa/save', term)).status, 403);
});
