// Consent to storing grades, as one state machine (table in docs/state-machines.md); stored in users.grades_consent_*
const ConsentStatus = Object.freeze({
  NEEDED: 'needed',
  GIVEN: 'given',
});

// The date of the wording in dashboard.html's consent dialog. A new date asks everyone again.
const CONSENT_VERSION = '2026-12-23';

// Agreeing to an older wording doesn't cover the current one
function consentStatus(storedVersion) {
  return storedVersion === CONSENT_VERSION ? ConsentStatus.GIVEN : ConsentStatus.NEEDED;
}

// Returns the next status, or null when the event isn't allowed from this one
function transition(status, event) {
  switch (event.type) {
    case 'agreed':
      return event.version === CONSENT_VERSION ? ConsentStatus.GIVEN : null;
    // Also from needed: grades saved before consent was asked can be deleted the same way
    case 'withdrawn':
      return ConsentStatus.NEEDED;
    default:
      return null;
  }
}

module.exports = { ConsentStatus, CONSENT_VERSION, consentStatus, transition };
