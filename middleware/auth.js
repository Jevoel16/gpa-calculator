const { SessionStatus, readSession } = require('../lib/session-state');

module.exports = function requireAuth(req, res, next) {
  const session = readSession(req.session);
  if (session.status !== SessionStatus.SIGNED_IN) return res.status(401).json({ error: 'Unauthorized' });
  req.userId = session.userId;
  next();
};
