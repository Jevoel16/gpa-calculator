const crypto = require('crypto');
const express = require('express');
const { OAuth2Client } = require('google-auth-library');
const pool = require('../db/db');
const logError = require('../lib/log-error');
const { hashPassword, verifyPassword } = require('../lib/password');
const rateLimit = require('../lib/rate-limit');
const APP_URL = require('../lib/app-url');
const { resolveScale, getDefaultScaleId } = require('../lib/scales');
const requireAuth = require('../middleware/auth');
const Account = require('../lib/account-status');
const Session = require('../lib/session-state');

const { SessionStatus, readSession } = Session;

const router = express.Router();

const {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GITHUB_CLIENT_ID,
  GITHUB_CLIENT_SECRET,
  ALLOWED_EMAIL_DOMAINS = '',
  ALLOW_EXTERNAL_EMAILS = 'true',
} = process.env;

const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || `${APP_URL}/api/auth/google/callback`;
const GITHUB_REDIRECT_URI = process.env.GITHUB_REDIRECT_URI || `${APP_URL}/api/auth/github/callback`;

const allowedDomains = ALLOWED_EMAIL_DOMAINS.split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

// When enabled, any verified Google account (e.g. @gmail.com) may sign in, not only school domains
const allowExternal = ALLOW_EXTERNAL_EMAILS.toLowerCase() === 'true' || !allowedDomains.length;

const client = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);

function isAllowedAccount(payload) {
  if (!payload || payload.email_verified !== true || !payload.email) return false;
  if (allowExternal) return true;
  const hd = String(payload.hd || '').toLowerCase();
  const email = payload.email.toLowerCase();
  return allowedDomains.includes(hd) && email.endsWith(`@${hd}`);
}

async function findOrCreateUser(payload) {
  const email = payload.email.toLowerCase();

  const [bySub] = await pool.query('SELECT id FROM users WHERE google_sub = ?', [payload.sub]);
  if (bySub.length) return bySub[0].id;

  // Link an existing account with the same email so its history is kept
  const [byEmail] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
  if (byEmail.length) {
    await pool.query('UPDATE users SET google_sub = ? WHERE id = ?', [payload.sub, byEmail[0].id]);
    return byEmail[0].id;
  }

  const name = (payload.name || email.split('@')[0]).slice(0, 100);
  const [result] = await pool.query('INSERT INTO users (name, email, google_sub) VALUES (?, ?, ?)', [
    name,
    email,
    payload.sub,
  ]);
  return result.insertId;
}

// GitHub has no hd claim, so the school domain is checked from the email itself
function isAllowedEmail(email) {
  if (allowExternal) return true;
  const domain = email.toLowerCase().split('@')[1];
  return allowedDomains.includes(domain);
}

async function findOrCreateGithubUser(ghUser, verifiedEmail) {
  const email = verifiedEmail.toLowerCase();

  const [byId] = await pool.query('SELECT id FROM users WHERE github_id = ?', [ghUser.id]);
  if (byId.length) return byId[0].id;

  // Link an existing (e.g. Google) account with the same verified email so its history is kept
  const [byEmail] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
  if (byEmail.length) {
    await pool.query('UPDATE users SET github_id = ? WHERE id = ?', [ghUser.id, byEmail[0].id]);
    return byEmail[0].id;
  }

  const name = (ghUser.name || ghUser.login).slice(0, 100);
  const [result] = await pool.query('INSERT INTO users (name, email, github_id) VALUES (?, ?, ?)', [
    name,
    email,
    ghUser.id,
  ]);
  return result.insertId;
}

// Fresh session against fixation; an unfinished setup only gets a short one
function startSession(req, auth, cb) {
  req.session.regenerate(err => {
    if (err) return cb(err);
    req.session.auth = auth;
    if (auth.status === SessionStatus.PENDING_SETUP) req.session.cookie.maxAge = SETUP_SESSION_MS;
    req.session.save(cb);
  });
}

// Visitors who aren't signed in get a short session for the OAuth round trip, so abandoned attempts expire quickly
async function beginOAuth(req, res, authUrl) {
  const key = `oauth-ip|${req.ip}`;
  if ((await rateLimit.getCount(key)) >= MAX_OAUTH_STARTS_PER_IP) return res.redirect('/login?error=busy');
  await rateLimit.recordFailure(key, LOGIN_WINDOW_MS);
  if (readSession(req.session).status !== SessionStatus.SIGNED_IN) req.session.cookie.maxAge = OAUTH_SESSION_MS;
  req.session.save(err => {
    if (err) {
      logError(req, err);
      return res.redirect('/login?error=oauth');
    }
    res.redirect(authUrl);
  });
}

// After OAuth: accounts still waiting for setup must finish it before they get a real session
async function logIn(req, res, userId) {
  const [rows] = await pool.query('SELECT status FROM users WHERE id = ?', [userId]);
  const needsSetup = !rows.length || rows[0].status !== Account.AccountStatus.ACTIVE;
  const auth = Session.transition(readSession(req.session), { type: needsSetup ? 'setupStarted' : 'signedIn', userId });
  startSession(req, auth, err => {
    if (err) {
      logError(req, err);
      return res.redirect('/login?error=oauth');
    }
    res.redirect(needsSetup ? '/setup' : '/dashboard');
  });
}

const USERNAME_PATTERN = /^[A-Za-z0-9_.]{3,30}$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;

function isValidPassword(value) {
  return typeof value === 'string' && value.length >= MIN_PASSWORD && value.length <= MAX_PASSWORD;
}

// Limits per account guess from one IP, per account from any IP (spread-out guessing) and per IP (spraying many accounts)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_PER_ACCOUNT = 10;
const MAX_FAILED_PER_ACCOUNT_ANY_IP = 30;
const MAX_FAILED_PER_IP = 50;
// Each OAuth start writes a session row, and each "username taken" answer reveals an account
const MAX_OAUTH_STARTS_PER_IP = 30;
const MAX_TAKEN_PER_SETUP = 20;
const TOO_MANY = 'Too many failed attempts. Please wait a few minutes and try again.';
const ALREADY_SET_UP = 'This account is already set up. Sign in with its username and password.';

// OAuth hand-offs and unfinished setups only need a short-lived session
const OAUTH_SESSION_MS = 10 * 60 * 1000;
const SETUP_SESSION_MS = 30 * 60 * 1000;

async function isThrottled(keys) {
  const counts = await Promise.all(keys.map(k => rateLimit.getCount(k.key)));
  return counts.some((count, i) => count >= keys[i].max);
}

function loginLimits(req, identifier) {
  return [
    { key: `login|${req.ip}|${identifier}`, max: MAX_FAILED_PER_ACCOUNT },
    { key: `login-account|${identifier}`, max: MAX_FAILED_PER_ACCOUNT_ANY_IP },
    { key: `login-ip|${req.ip}`, max: MAX_FAILED_PER_IP },
  ];
}

// Compared against when no account matches, so a wrong username takes as long as a wrong password
let dummyHash = null;

// Start Google sign-in
router.get('/google', (req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;

  const url = client.generateAuthUrl({
    scope: ['openid', 'email', 'profile'],
    state,
    // The hd hint limits Google's account chooser to the school domain, so skip it when external accounts are allowed
    ...(allowExternal ? {} : { hd: allowedDomains[0] }),
    prompt: 'select_account',
  });

  return beginOAuth(req, res, url);
});

// Google redirects back here
router.get('/google/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    const expectedState = req.session.oauthState;
    delete req.session.oauthState;

    if (!code || !state || !expectedState || state !== expectedState) {
      return res.redirect('/login?error=oauth');
    }

    const { tokens } = await client.getToken(code);
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();

    if (!isAllowedAccount(payload)) {
      return res.redirect('/login?error=domain');
    }

    const userId = await findOrCreateUser(payload);
    await logIn(req, res, userId);
  } catch (err) {
    logError(req, err);
    res.redirect('/login?error=oauth');
  }
});

// Start GitHub sign-in
router.get('/github', (req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;

  const params = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID,
    redirect_uri: GITHUB_REDIRECT_URI,
    scope: 'read:user user:email',
    state,
  });

  return beginOAuth(req, res, `https://github.com/login/oauth/authorize?${params}`);
});

// GitHub redirects back here
router.get('/github/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    const expectedState = req.session.oauthState;
    delete req.session.oauthState;

    if (!code || !state || !expectedState || state !== expectedState) {
      return res.redirect('/login?error=oauth');
    }

    // GitHub returns no ID token, so trade the code for an access token and read the profile from the API
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: GITHUB_REDIRECT_URI,
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      throw new Error(`GitHub token exchange failed: ${tokenData.error || tokenRes.status}`);
    }

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'gpa-calculator', // GitHub's API rejects requests without one
    };
    const [userRes, emailsRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers }),
      fetch('https://api.github.com/user/emails', { headers }),
    ]);
    if (!userRes.ok || !emailsRes.ok) {
      throw new Error(`GitHub API error: ${userRes.status}/${emailsRes.status}`);
    }
    const ghUser = await userRes.json();
    const emails = await emailsRes.json();

    // Only a primary, verified email is trusted (it may be private on the profile)
    const primary = emails.find(e => e.primary && e.verified);
    if (!primary) return res.redirect('/login?error=email');
    if (!isAllowedEmail(primary.email)) return res.redirect('/login?error=domain');

    const userId = await findOrCreateGithubUser(ghUser, primary.email);
    await logIn(req, res, userId);
  } catch (err) {
    logError(req, err);
    res.redirect('/login?error=oauth');
  }
});

// Sign in with a username (or email) and password
router.post('/login', async (req, res) => {
  try {
    const identifier = String(req.body.identifier ?? '')
      .trim()
      .toLowerCase();
    const { password } = req.body;
    if (!identifier || typeof password !== 'string' || !password || password.length > MAX_PASSWORD) {
      return res.status(400).json({ error: 'Enter your username or email and your password' });
    }

    const limits = loginLimits(req, identifier);
    if (await isThrottled(limits)) return res.status(429).json({ error: TOO_MANY });

    const column = identifier.includes('@') ? 'email' : 'username';
    const [rows] = await pool.query(`SELECT id, password_hash, status FROM users WHERE ${column} = ?`, [identifier]);
    // Only active accounts have a password to check
    const user = rows[0] && rows[0].status === Account.AccountStatus.ACTIVE ? rows[0] : null;

    if (!user || !user.password_hash) {
      dummyHash = dummyHash || (await hashPassword('not-a-real-password'));
      await verifyPassword(password, dummyHash);
    }
    if (!user || !user.password_hash || !(await verifyPassword(password, user.password_hash))) {
      await Promise.all(limits.map(l => rateLimit.recordFailure(l.key, LOGIN_WINDOW_MS)));
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }

    // Only the account counts reset; the per-IP count keeps limiting spraying from that address
    await Promise.all([rateLimit.clear(limits[0].key), rateLimit.clear(limits[1].key)]);
    startSession(req, Session.transition(readSession(req.session), { type: 'signedIn', userId: user.id }), err => {
      if (err) {
        logError(req, err);
        return res.status(500).json({ error: 'Server error' });
      }
      res.json({ ok: true });
    });
  } catch (err) {
    logError(req, err);
    res.status(500).json({ error: 'Server error' });
  }
});

// The account waiting for a username and password after its first OAuth sign-in
router.get('/setup', async (req, res) => {
  try {
    const session = readSession(req.session);
    if (session.status !== SessionStatus.PENDING_SETUP) return res.status(401).json({ error: 'Unauthorized' });
    const [rows] = await pool.query('SELECT name, email, status FROM users WHERE id = ?', [session.userId]);
    // An account already set up (say, in another tab) has nothing left to do here
    if (!rows.length || rows[0].status !== Account.AccountStatus.PENDING_SETUP) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    res.json({ name: rows[0].name, email: rows[0].email });
  } catch (err) {
    logError(req, err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/setup', async (req, res) => {
  try {
    const session = readSession(req.session);
    const auth = Session.transition(session, { type: 'setupCompleted' });
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
    const { userId } = session;

    const username = String(req.body.username ?? '').trim();
    const { password } = req.body;
    if (!USERNAME_PATTERN.test(username)) {
      return res.status(400).json({ error: 'Username must be 3–30 characters: letters, numbers, dots or underscores' });
    }
    if (!isValidPassword(password)) {
      return res.status(400).json({ error: `Password must be ${MIN_PASSWORD}–${MAX_PASSWORD} characters` });
    }

    const limits = [
      { key: `setup|${userId}`, max: MAX_TAKEN_PER_SETUP },
      { key: `setup-ip|${req.ip}`, max: MAX_FAILED_PER_IP },
    ];
    if (await isThrottled(limits)) return res.status(429).json({ error: TOO_MANY });
    const usernameTaken = async () => {
      await Promise.all(limits.map(l => rateLimit.recordFailure(l.key, LOGIN_WINDOW_MS)));
      return res.status(409).json({ error: 'That username is taken' });
    };

    const [taken] = await pool.query('SELECT id FROM users WHERE username = ? AND id <> ?', [username, userId]);
    if (taken.length) return usernameTaken();

    const [accounts] = await pool.query('SELECT status FROM users WHERE id = ?', [userId]);
    const from = accounts.length ? accounts[0].status : null;
    const to = Account.transition(from, { type: 'setupCompleted' });
    if (!to) return res.status(409).json({ error: ALREADY_SET_UP });

    let result;
    try {
      // The status guard makes a second setup racing this one change nothing
      [result] = await pool.query(
        'UPDATE users SET username = ?, password_hash = ?, status = ? WHERE id = ? AND status = ?',
        [username.toLowerCase(), await hashPassword(password), to, userId, from]
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') return usernameTaken();
      throw err;
    }
    if (!result.affectedRows) return res.status(409).json({ error: ALREADY_SET_UP });

    startSession(req, auth, err => {
      if (err) {
        logError(req, err);
        return res.status(500).json({ error: 'Server error' });
      }
      res.json({ ok: true });
    });
  } catch (err) {
    logError(req, err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Lets public pages check the session without a 401 showing up as a console error
router.get('/status', (req, res) => {
  const { status } = readSession(req.session);
  res.json({ signedIn: status === SessionStatus.SIGNED_IN, pendingSetup: status === SessionStatus.PENDING_SETUP });
});

// Exposes the sign-in policy so the login page can describe it
router.get('/config', (req, res) => {
  res.json({ allowedDomains, allowExternal });
});

router.post('/logout', (req, res) => {
  if (!req.session) return res.json({ ok: true });
  req.session.destroy(() => {
    res.clearCookie('gpa.sid', { path: '/', httpOnly: true, sameSite: 'lax', secure: req.secure });
    res.json({ ok: true });
  });
});

// Change the password of the signed-in account; other devices are signed out
router.post('/password', async (req, res) => {
  try {
    const session = readSession(req.session);
    const auth = Session.transition(session, { type: 'passwordChanged' });
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
    const { userId } = session;

    const { currentPassword, newPassword } = req.body;
    if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > MAX_PASSWORD) {
      return res.status(400).json({ error: 'Enter your current password' });
    }
    if (!isValidPassword(newPassword)) {
      return res.status(400).json({ error: `New password must be ${MIN_PASSWORD}–${MAX_PASSWORD} characters` });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: 'New password must be different from the current one' });
    }

    const limit = { key: `password|${userId}`, max: MAX_FAILED_PER_ACCOUNT };
    if (await isThrottled([limit])) return res.status(429).json({ error: TOO_MANY });

    const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [userId]);
    if (!rows.length) return res.status(401).json({ error: 'Unauthorized' });
    if (!(await verifyPassword(currentPassword, rows[0].password_hash))) {
      await rateLimit.recordFailure(limit.key, LOGIN_WINDOW_MS);
      return res.status(400).json({ error: 'Current password is incorrect' });
    }

    await rateLimit.clear(limit.key);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(newPassword), userId]);
    // Ends the account's other sessions; $.userId and $.pendingUserId catch ones saved before session.auth
    await pool.query(
      "DELETE FROM sessions WHERE session_id <> ? AND (JSON_EXTRACT(data, '$.auth.userId') = ? OR JSON_EXTRACT(data, '$.userId') = ? OR JSON_EXTRACT(data, '$.pendingUserId') = ?)",
      [req.sessionID, userId, userId, userId]
    );

    startSession(req, auth, err => {
      if (err) {
        logError(req, err);
        return res.status(500).json({ error: 'Server error' });
      }
      res.json({ ok: true });
    });
  } catch (err) {
    logError(req, err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id, name, email, username FROM users WHERE id = ?', [req.userId]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ...rows[0], defaultScale: await getDefaultScaleId(req.userId) });
  } catch (err) {
    logError(req, err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Save account preferences; today only the default grading system for new terms
router.put('/preferences', requireAuth, async (req, res) => {
  try {
    const scale = await resolveScale(req.userId, req.body && req.body.defaultScale);
    if (!scale) return res.status(400).json({ error: 'Unknown grading system' });
    await pool.query('UPDATE users SET default_scale = ? WHERE id = ?', [scale.id, req.userId]);
    res.json({ defaultScale: scale.id });
  } catch (err) {
    logError(req, err);
    res.status(500).json({ error: 'Failed to save preferences' });
  }
});

module.exports = router;
