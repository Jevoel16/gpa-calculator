const crypto = require('crypto');
const express = require('express');
const { OAuth2Client } = require('google-auth-library');
const logError = require('../lib/log-error');
const rateLimit = require('../lib/rate-limit');
const APP_URL = require('../lib/app-url');
const requireAuth = require('../middleware/auth');
const Session = require('../lib/session-state');
const Users = require('../services/users');

const { SessionStatus, readSession } = Session;
const { allowedDomains, allowExternal } = Users;

const router = express.Router();

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET } = process.env;

const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || `${APP_URL}/api/auth/google/callback`;
const GITHUB_REDIRECT_URI = process.env.GITHUB_REDIRECT_URI || `${APP_URL}/api/auth/github/callback`;

const client = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);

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
  const limit = { key: `oauth-ip|${req.ip}`, max: MAX_OAUTH_STARTS_PER_IP };
  if (!(await rateLimit.take([limit], LOGIN_WINDOW_MS))) return res.redirect('/login?error=busy');
  // Set only past the limit: touching the session makes express-session save a row
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;
  if (readSession(req.session).status !== SessionStatus.SIGNED_IN) req.session.cookie.maxAge = OAUTH_SESSION_MS;
  req.session.save(err => {
    if (err) {
      logError(req, err);
      return res.redirect('/login?error=oauth');
    }
    res.redirect(authUrl(state));
  });
}

// After OAuth: accounts still waiting for setup must finish it before they get a real session
async function logIn(req, res, userId) {
  const needsSetup = await Users.needsSetup(userId);
  const event = needsSetup ? { type: 'setupStarted', userId } : { type: 'signedIn', userId, oauthAt: Date.now() };
  const auth = Session.transition(readSession(req.session), event);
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

function loginLimits(req, identifier) {
  return [
    { key: `login|${req.ip}|${identifier}`, max: MAX_FAILED_PER_ACCOUNT },
    { key: `login-account|${identifier}`, max: MAX_FAILED_PER_ACCOUNT_ANY_IP },
    { key: `login-ip|${req.ip}`, max: MAX_FAILED_PER_IP },
  ];
}

// Start Google sign-in
router.get('/google', (req, res) => {
  return beginOAuth(req, res, state =>
    client.generateAuthUrl({
      scope: ['openid', 'email', 'profile'],
      state,
      // The hd hint limits Google's account chooser to the school domain, so skip it when external accounts are allowed
      ...(allowExternal ? {} : { hd: allowedDomains[0] }),
      prompt: 'select_account',
    })
  );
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

    if (!Users.isAllowedGoogleAccount(payload)) {
      return res.redirect('/login?error=domain');
    }

    const userId = await Users.findOrCreateGoogleUser(payload);
    await logIn(req, res, userId);
  } catch (err) {
    logError(req, err);
    res.redirect('/login?error=oauth');
  }
});

// Start GitHub sign-in
router.get('/github', (req, res) => {
  return beginOAuth(req, res, state => {
    const params = new URLSearchParams({
      client_id: GITHUB_CLIENT_ID,
      redirect_uri: GITHUB_REDIRECT_URI,
      scope: 'read:user user:email',
      state,
    });
    return `https://github.com/login/oauth/authorize?${params}`;
  });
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
    if (!Users.isAllowedEmail(primary.email)) return res.redirect('/login?error=domain');

    const userId = await Users.findOrCreateGithubUser(ghUser, primary.email);
    await logIn(req, res, userId);
  } catch (err) {
    logError(req, err);
    res.redirect('/login?error=oauth');
  }
});

// Sign in with a username (or email) and password
router.post('/login', async (req, res) => {
  const identifier = String(req.body.identifier ?? '')
    .trim()
    .toLowerCase();
  const { password } = req.body;
  if (!identifier || typeof password !== 'string' || !password || password.length > MAX_PASSWORD) {
    return res.status(400).json({ error: 'Enter your username or email and your password' });
  }

  const limits = loginLimits(req, identifier);
  if (!(await rateLimit.take(limits, LOGIN_WINDOW_MS))) return res.status(429).json({ error: TOO_MANY });

  const userId = await Users.checkPassword(identifier, password);
  if (!userId) return res.status(401).json({ error: 'Invalid username/email or password' });

  // Only the account counts reset; earlier failures still count against the IP, which limits spraying from it
  await Promise.all([
    rateLimit.clear(limits[0].key),
    rateLimit.clear(limits[1].key),
    rateLimit.giveBack(limits[2].key),
  ]);
  startSession(req, Session.transition(readSession(req.session), { type: 'signedIn', userId }), err => {
    if (err) {
      logError(req, err);
      return res.status(500).json({ error: 'Server error' });
    }
    res.json({ ok: true });
  });
});

// The account waiting for a username and password after its first OAuth sign-in
router.get('/setup', async (req, res) => {
  const session = readSession(req.session);
  if (session.status !== SessionStatus.PENDING_SETUP) return res.status(401).json({ error: 'Unauthorized' });
  const pending = await Users.getPendingSetup(session.userId);
  // An account already set up (say, in another tab) has nothing left to do here
  if (!pending) return res.status(401).json({ error: 'Unauthorized' });
  res.json(pending);
});

router.post('/setup', async (req, res) => {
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
  if (!(await rateLimit.take(limits, LOGIN_WINDOW_MS))) return res.status(429).json({ error: TOO_MANY });
  const result = await Users.completeSetup(userId, username, password);
  if (result === Users.SetupResult.TAKEN) return res.status(409).json({ error: 'That username is taken' });
  // Only "username taken" answers count
  await Promise.all(limits.map(l => rateLimit.giveBack(l.key)));
  if (result === Users.SetupResult.ALREADY_SET_UP) return res.status(409).json({ error: ALREADY_SET_UP });

  startSession(req, auth, err => {
    if (err) {
      logError(req, err);
      return res.status(500).json({ error: 'Server error' });
    }
    res.json({ ok: true });
  });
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

function endSession(req, res) {
  req.session.destroy(() => {
    res.clearCookie('gpa.sid', { path: '/', httpOnly: true, sameSite: 'lax', secure: req.secure });
    res.json({ ok: true });
  });
}

router.post('/logout', (req, res) => {
  if (!req.session) return res.json({ ok: true });
  endSession(req, res);
});

// Checks the current password for a change only the owner may make. Returns null, or the { status, error } to answer.
async function checkCurrentPassword(userId, password) {
  if (typeof password !== 'string' || !password || password.length > MAX_PASSWORD) {
    return { status: 400, error: 'Enter your current password' };
  }
  const limit = { key: `password|${userId}`, max: MAX_FAILED_PER_ACCOUNT };
  if (!(await rateLimit.take([limit], LOGIN_WINDOW_MS))) return { status: 429, error: TOO_MANY };
  const matches = await Users.verifyCurrentPassword(userId, password);
  if (matches === null) return { status: 401, error: 'Unauthorized' };
  if (!matches) return { status: 400, error: 'Current password is incorrect' };
  await rateLimit.clear(limit.key);
  return null;
}

// Change the password of the signed-in account; other devices are signed out.
// Right after an OAuth sign-in the current password isn't needed, which is how a forgotten one is replaced.
router.post('/password', async (req, res) => {
  const session = readSession(req.session);
  const auth = Session.transition(session, { type: 'passwordChanged' });
  if (!auth) return res.status(401).json({ error: 'Unauthorized' });
  const { userId } = session;

  const { currentPassword, newPassword } = req.body;
  const resetting = Session.canResetPassword(session);
  if (!isValidPassword(newPassword)) {
    return res.status(400).json({ error: `New password must be ${MIN_PASSWORD}–${MAX_PASSWORD} characters` });
  }
  if (!resetting && newPassword === currentPassword) {
    return res.status(400).json({ error: 'New password must be different from the current one' });
  }

  if (!resetting) {
    const refusal = await checkCurrentPassword(userId, currentPassword);
    if (refusal) return res.status(refusal.status).json({ error: refusal.error });
  }

  await Users.setPassword(userId, newPassword, req.sessionID);

  startSession(req, auth, err => {
    if (err) {
      logError(req, err);
      return res.status(500).json({ error: 'Server error' });
    }
    res.json({ ok: true });
  });
});

// Deletes the signed-in account and all its records, for good
router.delete('/account', requireAuth, async (req, res) => {
  if (!Session.canResetPassword(readSession(req.session))) {
    const refusal = await checkCurrentPassword(req.userId, req.body.currentPassword);
    if (refusal) return res.status(refusal.status).json({ error: refusal.error });
  }
  await Users.deleteAccount(req.userId);
  endSession(req, res);
});

router.get('/me', requireAuth, async (req, res) => {
  const profile = await Users.getProfile(req.userId);
  if (!profile) return res.status(404).json({ error: 'Not found' });
  res.json({
    ...profile,
    canResetPassword: Session.canResetPassword(readSession(req.session)),
    gradesConsent: await Users.getGradesConsent(req.userId),
  });
});

// Agree to storing grades, before the first one is saved
router.post('/grades-consent', requireAuth, async (req, res) => {
  const consent = await Users.agreeToGrades(req.userId, req.body.version);
  if (!consent) return res.status(409).json({ error: 'The wording has changed. Reload the page and read it again.' });
  res.json(consent);
});

// Withdraw it, which deletes every saved term and CGPA
router.delete('/grades-consent', requireAuth, async (req, res) => {
  res.json(await Users.withdrawGradesConsent(req.userId));
});

// Save account preferences; today only the default grading system for new terms
router.put('/preferences', requireAuth, async (req, res) => {
  const defaultScale = await Users.setDefaultScale(req.userId, req.body && req.body.defaultScale);
  if (!defaultScale) return res.status(400).json({ error: 'Unknown grading system' });
  res.json({ defaultScale });
});

module.exports = router;
