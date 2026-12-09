// The Cumulative view's calculation as one state machine (table in docs/state-machines.md)
(function (root) {
  const Status = Object.freeze({
    IDLE: 'idle',
    CALCULATING: 'calculating',
    READY: 'ready',
    FAILED: 'failed',
  });

  const initial = Object.freeze({ status: Status.IDLE });

  // Answers for an older request, or for no request at all, leave the state as it is
  function isCurrent(state, event) {
    return state.status === Status.CALCULATING && event.requestId === state.requestId;
  }

  // The last result stays on screen while a new one is calculated
  function shownResult(state) {
    if (state.status === Status.READY) return state.result;
    if (state.status === Status.CALCULATING) return state.previous;
    return null;
  }

  function transition(state, event) {
    switch (event.type) {
      case 'cleared':
        return initial;
      case 'started':
        return {
          status: Status.CALCULATING,
          requestId: event.requestId,
          inputs: event.inputs,
          previous: shownResult(state),
        };
      case 'succeeded':
        if (!isCurrent(state, event)) return state;
        return { status: Status.READY, inputs: state.inputs, result: event.result };
      case 'failed':
        if (!isCurrent(state, event)) return state;
        return { status: Status.FAILED, message: event.message };
      default:
        return state;
    }
  }

  // Only a finished result with counted units can be saved
  function canSave(state) {
    return state.status === Status.READY && state.result.gpaUnits > 0;
  }

  const api = { Status, initial, transition, shownResult, canSave };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CumulativeState = api;
})(typeof window !== 'undefined' ? window : globalThis);
