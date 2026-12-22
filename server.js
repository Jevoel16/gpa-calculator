require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const pool = require('./db/db');
const APP_URL = require('./lib/app-url');
const sameOrigin = require('./middleware/same-origin');
const logError = require('./lib/log-error');
const { SessionStatus, readSession, upgradeLegacySession } = require('./lib/session-state');

const { SESSION_SECRET, NODE_ENV, PORT = 3000 } = process.env;

const requiredEnv = [
  'SESSION_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GITHUB_CLIENT_ID',
  'GITHUB_CLIENT_SECRET',
];
const missingEnv = requiredEnv.filter(k => !process.env[k]);
if (missingEnv.length) {
  // Throwing (rather than process.exit) surfaces the message in Vercel's function logs
  throw new Error(`Missing required environment variables: ${missingEnv.join(', ')}`);
}

const isProduction = NODE_ENV === 'production' || Boolean(process.env.VERCEL);

const app = express();
app.disable('x-powered-by');
// Vercel and most hosts terminate HTTPS at a proxy; trusting it lets secure cookies work
if (isProduction) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  });
  if (isProduction) res.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  next();
});

app.use(express.json({ limit: '100kb' }));
// Express 5 leaves req.body undefined for non-JSON or empty requests; routes expect an object
app.use((req, res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});

// API responses are per-user, so no browser or CDN may store them
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Reuse the app's pool on serverless; tests have no database, so they keep sessions in memory
const sessionStore =
  NODE_ENV === 'test' ? new session.MemoryStore() : new MySQLStore({ createDatabaseTable: true }, pool);

app.use(
  session({
    name: 'gpa.sid',
    secret: SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    // Each request pushes the expiry forward, so maxAge is an idle timeout
    rolling: true,
    proxy: isProduction,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  })
);

app.use((req, res, next) => {
  upgradeLegacySession(req.session);
  next();
});

app.use('/api', sameOrigin);

// Old .html links redirect to clean URLs; the strict pattern blocks //evil.com.html open redirects
app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) || !/^\/[\w-]+\.html$/.test(req.path)) return next();
  res.redirect(301, req.path.slice(0, -'.html'.length) + req.originalUrl.slice(req.path.length));
});

// On Vercel the CDN serves public/ directly and this is skipped; it serves the files when running locally
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// The database check is cached briefly so the public endpoint can't be used to hammer the database
const HEALTH_CACHE_MS = 30 * 1000;
let lastHealth = null;

app.get('/api/health', async (req, res) => {
  if (!lastHealth || Date.now() - lastHealth.at > HEALTH_CACHE_MS) {
    let db = true;
    try {
      await pool.query('SELECT 1');
    } catch (err) {
      console.error('health: database unreachable', err.code || err.message);
      db = false;
    }
    lastHealth = { db, at: Date.now() };
  }
  res.status(lastHealth.db ? 200 : 503).json({ ok: lastHealth.db, db: lastHealth.db });
});

// Built from APP_URL so the absolute URLs match whichever domain the app is deployed on
app.get('/robots.txt', (req, res) => {
  res
    .type('txt')
    .send(
      [
        'User-agent: *',
        'Allow: /$',
        'Allow: /login',
        'Allow: /accessibility',
        'Allow: /privacy',
        'Disallow: /dashboard',
        'Disallow: /setup',
        'Disallow: /api/',
        '',
        `Sitemap: ${APP_URL}/sitemap.xml`,
        '',
      ].join('\n')
    );
});

app.get('/sitemap.xml', (req, res) => {
  res
    .type('application/xml')
    .send(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `  <url><loc>${APP_URL}/</loc><changefreq>monthly</changefreq><priority>1.0</priority></url>\n` +
        `  <url><loc>${APP_URL}/login</loc><changefreq>yearly</changefreq><priority>0.5</priority></url>\n` +
        `  <url><loc>${APP_URL}/accessibility</loc><changefreq>yearly</changefreq><priority>0.3</priority></url>\n` +
        `  <url><loc>${APP_URL}/privacy</loc><changefreq>yearly</changefreq><priority>0.3</priority></url>\n` +
        '</urlset>\n'
    );
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/gpa', require('./routes/gpa'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.get('/', (req, res) => {
  const { status } = readSession(req.session);
  if (status === SessionStatus.SIGNED_IN) return res.redirect('/dashboard');
  if (status === SessionStatus.PENDING_SETUP) return res.redirect('/setup');
  // home.html, not index.html, so the static handler can't skip the redirects above
  res.sendFile(path.join(__dirname, 'public', 'home.html'));
});

// Anything left over is an unknown page; browsers get the 404 page, other clients a plain message
app.use((req, res) => {
  res.status(404);
  if (req.accepts('html')) return res.sendFile(path.join(__dirname, 'public', '404.html'));
  res.type('txt').send('Not found');
});

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
  // Other bodies the parser refuses, e.g. an unsupported charset (415)
  if (err.expose && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: 'Unsupported request' });
  }
  logError(req, err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Server error' });
});

// Vercel imports the app as a function; locally `node server.js` starts a listener
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

module.exports = app;
