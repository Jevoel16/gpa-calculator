// Who a session belongs to, as one state machine (table in docs/state-machines.md); stored as session.auth
const SessionStatus = Object.freeze({
  ANONYMOUS: 'anonymous',
  PENDING_SETUP: 'pending_setup',
  SIGNED_IN: 'signed_in',
});

const ANONYMOUS = Object.freeze({ status: SessionStatus.ANONYMOUS });

// How long after a Google or GitHub sign-in a forgotten password can be replaced without typing it
const PASSWORD_RESET_MS = 10 * 60 * 1000;

function readSession(session) {
  return (session && session.auth) || ANONYMOUS;
}

// Returns the next state, or null when the event isn't allowed from this one
function transition(state, event) {
  switch (event.type) {
    case 'signedIn':
      return {
        status: SessionStatus.SIGNED_IN,
        userId: event.userId,
        ...(event.oauthAt ? { oauthAt: event.oauthAt } : {}),
      };
    case 'setupStarted':
      return { status: SessionStatus.PENDING_SETUP, userId: event.userId };
    case 'setupCompleted':
      return state.status === SessionStatus.PENDING_SETUP
        ? { status: SessionStatus.SIGNED_IN, userId: state.userId }
        : null;
    case 'passwordChanged':
      // Without oauthAt, so one OAuth sign-in resets the password once
      return state.status === SessionStatus.SIGNED_IN
        ? { status: SessionStatus.SIGNED_IN, userId: state.userId }
        : null;
    default:
      return null;
  }
}

function canResetPassword(state, now = Date.now()) {
  return state.status === SessionStatus.SIGNED_IN && now - (state.oauthAt || 0) < PASSWORD_RESET_MS;
}

// Sessions saved before session.auth kept userId or pendingUserId; each is converted on its next request
function upgradeLegacySession(session) {
  if (!session || session.auth || !(session.userId || session.pendingUserId)) return;
  session.auth = session.userId
    ? { status: SessionStatus.SIGNED_IN, userId: session.userId }
    : { status: SessionStatus.PENDING_SETUP, userId: session.pendingUserId };
  delete session.userId;
  delete session.pendingUserId;
}

module.exports = { SessionStatus, readSession, transition, canResetPassword, upgradeLegacySession };
