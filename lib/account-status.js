// An account's lifecycle as one state machine (table in docs/state-machines.md); stored in users.status
const AccountStatus = Object.freeze({
  PENDING_SETUP: 'pending_setup',
  ACTIVE: 'active',
});

// Returns the next status, or null when the event isn't allowed from this one
function transition(status, event) {
  switch (event.type) {
    case 'setupCompleted':
      return status === AccountStatus.PENDING_SETUP ? AccountStatus.ACTIVE : null;
    default:
      return null;
  }
}

module.exports = { AccountStatus, transition };
