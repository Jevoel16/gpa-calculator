// Loading a list from the API (saved terms, saved CGPAs) as one state machine (table in docs/state-machines.md)
(function (root) {
  const Status = Object.freeze({
    LOADING: 'loading',
    LOADED: 'loaded',
    FAILED: 'failed',
  });

  // Pages open with the skeleton already showing, so a list starts out loading
  const initial = Object.freeze({ status: Status.LOADING, requestId: 0, previous: null });

  function isCurrent(state, event) {
    return state.status === Status.LOADING && event.requestId === state.requestId;
  }

  // Rows on screen: the loaded ones, or while reloading the ones from before
  function shownItems(state) {
    if (state.status === Status.LOADED) return state.items;
    if (state.status === Status.LOADING) return state.previous;
    return null;
  }

  function transition(state, event) {
    switch (event.type) {
      case 'started':
        return { status: Status.LOADING, requestId: event.requestId, previous: shownItems(state) };
      case 'loaded':
        if (!isCurrent(state, event)) return state;
        return { status: Status.LOADED, items: event.items };
      case 'failed':
        if (!isCurrent(state, event)) return state;
        return { status: Status.FAILED, message: event.message };
      default:
        return state;
    }
  }

  const api = { Status, initial, transition, shownItems };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ListState = api;
})(typeof window !== 'undefined' ? window : globalThis);
