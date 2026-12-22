// Accounts: who may sign in, linking OAuth identities, passwords, setup and preferences
const pool = require('../db/db');
const { hashPassword, verifyPassword, needsRehash } = require('../lib/password');
const { resolveScale, getDefaultScaleId } = require('../lib/scales');
const Account = require('../lib/account-status');
const Consent = require('../lib/grades-consent');

const { ALLOWED_EMAIL_DOMAINS = '', ALLOW_EXTERNAL_EMAILS = 'true' } = process.env;

const allowedDomains = ALLOWED_EMAIL_DOMAINS.split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

// When enabled, any verified Google account (e.g. @gmail.com) may sign in, not only school domains
const allowExternal = ALLOW_EXTERNAL_EMAILS.toLowerCase() === 'true' || !allowedDomains.length;

function isAllowedGoogleAccount(payload) {
  if (!payload || payload.email_verified !== true || !payload.email) return false;
  if (allowExternal) return true;
  const hd = String(payload.hd || '').toLowerCase();
  const email = payload.email.toLowerCase();
  return allowedDomains.includes(hd) && email.endsWith(`@${hd}`);
}

// GitHub has no hd claim, so the school domain is checked from the email itself
function isAllowedEmail(email) {
  if (allowExternal) return true;
  const domain = email.toLowerCase().split('@')[1];
  return allowedDomains.includes(domain);
}

// MySQL's default text comparison ignores accents ("é" = "e"), so a match is confirmed here letter by letter
function exactMatch(rows, column, value) {
  return rows.find(row => String(row[column]).toLowerCase() === value) || null;
}

async function findByEmail(email) {
  const [rows] = await pool.query('SELECT id, email FROM users WHERE email = ?', [email]);
  return exactMatch(rows, 'email', email);
}

async function findOrCreateGoogleUser(payload) {
  const email = payload.email.toLowerCase();

  const [bySub] = await pool.query('SELECT id FROM users WHERE google_sub = ?', [payload.sub]);
  if (bySub.length) return bySub[0].id;

  // Link an existing account with the same email so its history is kept
  const sameEmail = await findByEmail(email);
  if (sameEmail) {
    await pool.query('UPDATE users SET google_sub = ? WHERE id = ?', [payload.sub, sameEmail.id]);
    return sameEmail.id;
  }

  const name = (payload.name || email.split('@')[0]).slice(0, 100);
  const [result] = await pool.query('INSERT INTO users (name, email, google_sub) VALUES (?, ?, ?)', [
    name,
    email,
    payload.sub,
  ]);
  return result.insertId;
}

async function findOrCreateGithubUser(ghUser, verifiedEmail) {
  const email = verifiedEmail.toLowerCase();

  const [byId] = await pool.query('SELECT id FROM users WHERE github_id = ?', [ghUser.id]);
  if (byId.length) return byId[0].id;

  // Link an existing (e.g. Google) account with the same verified email so its history is kept
  const sameEmail = await findByEmail(email);
  if (sameEmail) {
    await pool.query('UPDATE users SET github_id = ? WHERE id = ?', [ghUser.id, sameEmail.id]);
    return sameEmail.id;
  }

  const name = (ghUser.name || ghUser.login).slice(0, 100);
  const [result] = await pool.query('INSERT INTO users (name, email, github_id) VALUES (?, ?, ?)', [
    name,
    email,
    ghUser.id,
  ]);
  return result.insertId;
}

async function needsSetup(userId) {
  const [rows] = await pool.query('SELECT status FROM users WHERE id = ?', [userId]);
  return !rows.length || rows[0].status !== Account.AccountStatus.ACTIVE;
}

// Compared against when no account matches, so a wrong username takes as long as a wrong password
let dummyHash = null;

// Returns the id of the active account matching the username or email and password, or null
async function checkPassword(identifier, password) {
  const column = identifier.includes('@') ? 'email' : 'username';
  const [rows] = await pool.query(`SELECT id, password_hash, status, ${column} FROM users WHERE ${column} = ?`, [
    identifier,
  ]);
  // Only active accounts have a password to check
  const match = exactMatch(rows, column, identifier);
  const user = match && match.status === Account.AccountStatus.ACTIVE ? match : null;

  dummyHash = dummyHash || (await hashPassword('not-a-real-password'));
  if (!user || !user.password_hash) {
    await verifyPassword(password, dummyHash);
    return null;
  }

  // An older hash is quicker to check, so the dummy runs beside it to keep the timing the same
  const outdated = needsRehash(user.password_hash);
  const [matches] = await Promise.all([
    verifyPassword(password, user.password_hash),
    outdated && verifyPassword(password, dummyHash),
  ]);
  if (!matches) return null;
  if (outdated) {
    // Matching the old hash too means a password changed meanwhile is kept
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?', [
      await hashPassword(password),
      user.id,
      user.password_hash,
    ]);
  }
  return user.id;
}

// The name and email shown on /setup, or null when the account has nothing left to set up
async function getPendingSetup(userId) {
  const [rows] = await pool.query('SELECT name, email, status FROM users WHERE id = ?', [userId]);
  if (!rows.length || rows[0].status !== Account.AccountStatus.PENDING_SETUP) return null;
  return { name: rows[0].name, email: rows[0].email };
}

const SetupResult = Object.freeze({ DONE: 'done', TAKEN: 'taken', ALREADY_SET_UP: 'alreadySetUp' });

async function completeSetup(userId, username, password) {
  const [taken] = await pool.query('SELECT id FROM users WHERE username = ? AND id <> ?', [username, userId]);
  if (taken.length) return SetupResult.TAKEN;

  const [accounts] = await pool.query('SELECT status FROM users WHERE id = ?', [userId]);
  const from = accounts.length ? accounts[0].status : null;
  const to = Account.transition(from, { type: 'setupCompleted' });
  if (!to) return SetupResult.ALREADY_SET_UP;

  let result;
  try {
    // The status guard makes a second setup racing this one change nothing
    [result] = await pool.query(
      'UPDATE users SET username = ?, password_hash = ?, status = ? WHERE id = ? AND status = ?',
      [username.toLowerCase(), await hashPassword(password), to, userId, from]
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return SetupResult.TAKEN;
    throw err;
  }
  return result.affectedRows ? SetupResult.DONE : SetupResult.ALREADY_SET_UP;
}

// null when the account is gone, otherwise whether the password matches
async function verifyCurrentPassword(userId, password) {
  const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!rows.length) return null;
  return verifyPassword(password, rows[0].password_hash);
}

// Stores the new password and ends every other session of the account
async function setPassword(userId, newPassword, keepSessionId) {
  await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(newPassword), userId]);
  // $.userId and $.pendingUserId catch sessions saved before session.auth
  await pool.query(
    "DELETE FROM sessions WHERE session_id <> ? AND (JSON_EXTRACT(data, '$.auth.userId') = ? OR JSON_EXTRACT(data, '$.userId') = ? OR JSON_EXTRACT(data, '$.pendingUserId') = ?)",
    [keepSessionId, userId, userId, userId]
  );
}

// Runs fn's queries together: all of them count, or none do
async function inTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await fn(conn);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function deleteGrades(conn, userId) {
  await conn.query('DELETE FROM cgpa_records WHERE user_id = ?', [userId]);
  await conn.query('DELETE FROM gpa_records WHERE user_id = ?', [userId]);
}

// { status, agreedAt } for storing this user's grades
async function getGradesConsent(userId) {
  const [rows] = await pool.query(
    'SELECT grades_consent_version AS version, grades_consent_at AS agreedAt FROM users WHERE id = ?',
    [userId]
  );
  const status = Consent.consentStatus(rows.length ? rows[0].version : null);
  return { status, agreedAt: status === Consent.ConsentStatus.GIVEN ? rows[0].agreedAt : null };
}

// Records the consent and returns it, or null when it is for another wording than today's
async function agreeToGrades(userId, version) {
  const { status } = await getGradesConsent(userId);
  if (!Consent.transition(status, { type: 'agreed', version })) return null;
  // Agreeing again keeps the first date
  if (status !== Consent.ConsentStatus.GIVEN) {
    await pool.query(
      'UPDATE users SET grades_consent_version = ?, grades_consent_at = CURRENT_TIMESTAMP WHERE id = ?',
      [version, userId]
    );
  }
  return getGradesConsent(userId);
}

// Consent was the only basis for keeping grades, so withdrawing it deletes them; the account stays
async function withdrawGradesConsent(userId) {
  await inTransaction(async conn => {
    await conn.query('UPDATE users SET grades_consent_version = NULL, grades_consent_at = NULL WHERE id = ?', [userId]);
    await deleteGrades(conn, userId);
  });
  return getGradesConsent(userId);
}

// Removes the account and everything tied to it.
// Records are deleted by name, not only through the foreign keys, which older TiDB versions don't enforce.
async function deleteAccount(userId) {
  await inTransaction(async conn => {
    await deleteGrades(conn, userId);
    await conn.query(
      "DELETE FROM sessions WHERE JSON_EXTRACT(data, '$.auth.userId') = ? OR JSON_EXTRACT(data, '$.userId') = ? OR JSON_EXTRACT(data, '$.pendingUserId') = ?",
      [userId, userId, userId]
    );
    await conn.query('DELETE FROM users WHERE id = ?', [userId]);
  });
}

async function getProfile(userId) {
  const [rows] = await pool.query('SELECT id, name, email, username FROM users WHERE id = ?', [userId]);
  if (!rows.length) return null;
  return { ...rows[0], defaultScale: await getDefaultScaleId(userId) };
}

// Returns the saved scale id, or null for an unknown grading system
async function setDefaultScale(userId, scaleId) {
  const scale = await resolveScale(userId, scaleId);
  if (!scale) return null;
  await pool.query('UPDATE users SET default_scale = ? WHERE id = ?', [scale.id, userId]);
  return scale.id;
}

module.exports = {
  allowedDomains,
  allowExternal,
  isAllowedGoogleAccount,
  isAllowedEmail,
  findOrCreateGoogleUser,
  findOrCreateGithubUser,
  needsSetup,
  checkPassword,
  getPendingSetup,
  SetupResult,
  completeSetup,
  verifyCurrentPassword,
  setPassword,
  getGradesConsent,
  agreeToGrades,
  withdrawGradesConsent,
  deleteAccount,
  getProfile,
  setDefaultScale,
};
