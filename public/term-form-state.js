// What the New Term form will do on save, as one state machine (table in docs/state-machines.md)
(function (root) {
  const Status = Object.freeze({
    NEW: 'new',
    COPY: 'copy',
    EDITING: 'editing',
  });

  const initial = Object.freeze({ status: Status.NEW });

  function transition(state, event) {
    switch (event.type) {
      case 'cleared':
        return initial;
      case 'copyLoaded':
        return { status: Status.COPY, sourceName: event.record.termName };
      case 'editLoaded':
        return { status: Status.EDITING, recordId: event.record.id, termName: event.record.termName };
      // A MyIIT paste replaces the copied courses, so the form is a plain new term again
      case 'pasted':
        return state.status === Status.COPY ? initial : state;
      default:
        return state;
    }
  }

  function isEditing(state, recordId) {
    return state.status === Status.EDITING && state.recordId === recordId;
  }

  const api = { Status, initial, transition, isEditing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TermFormState = api;
})(typeof window !== 'undefined' ? window : globalThis);
