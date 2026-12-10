// Loading the saved terms and saved CGPAs: skeleton, rows or error, through the list machine
import { $, escapeHtml, icons, apiList } from './shared.js';

const Lists = window.ListState;
const ListStatus = Lists.Status;

// The skeleton markup each list starts with, put back whenever it loads with nothing on screen
const loadingMarkup = {};

const lists = {
  terms: { state: Lists.initial, path: '/api/gpa/history', title: "Couldn't load your saved terms", render: null },
  cgpa: { state: Lists.initial, path: '/api/gpa/cgpa', title: "Couldn't load your saved CGPA records", render: null },
};
let listRequestId = 0;

// The views that draw a list register here; dashboard.js does the wiring
export function setListRenderer(name, render) {
  lists[name].render = render;
}

export function initLists() {
  for (const id of ['historyList', 'termsCheckList', 'cgpaRecordsList']) loadingMarkup[id] = $(id).innerHTML;
}

// The rows on screen, or null while loading with none yet or after a failure
export function listItems(name) {
  return Lists.shownItems(lists[name].state);
}

export function listFailed(name) {
  return lists[name].state.status === ListStatus.FAILED;
}

function showLoadError(container, title, message, retry) {
  container.removeAttribute('aria-busy');
  container.innerHTML = `
    <div class="empty-state is-error" role="alert">
      <div class="icon">${icons.alert}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(message)}</p>
      <button class="btn btn-ghost" type="button">Try again</button>
    </div>`;
  container.querySelector('button').addEventListener('click', retry);
}

function dispatchList(name, event) {
  const list = lists[name];
  const next = Lists.transition(list.state, event);
  if (next === list.state) return;
  list.state = next;
  // A reload leaves the rows on screen until the new ones arrive
  if (event.type === 'started' && Lists.shownItems(next)) return;
  list.render();
}

// Draws the skeleton or the error for a list; returns the rows to draw, or null when there are none
export function listRows(container, name) {
  const { state, title } = lists[name];
  const rows = Lists.shownItems(state);
  switch (state.status) {
    case ListStatus.LOADING:
      if (rows) break;
      container.innerHTML = loadingMarkup[container.id];
      container.setAttribute('aria-busy', 'true');
      return null;
    case ListStatus.LOADED:
      break;
    case ListStatus.FAILED:
      showLoadError(container, title, state.message, () => loadList(name));
      return null;
    default:
      throw new Error(`Unknown list status: ${state.status}`);
  }
  container.removeAttribute('aria-busy');
  return rows;
}

// Never throws: a failure shows in the list itself, with its own retry
export async function loadList(name) {
  const requestId = ++listRequestId;
  dispatchList(name, { type: 'started', requestId });
  let items;
  try {
    items = await apiList(lists[name].path);
  } catch (err) {
    if (err.message === 'Signed out') return;
    // fetch() rejects with a TypeError when the network is down
    const message = err instanceof TypeError ? 'Check your connection and try again.' : err.message;
    dispatchList(name, { type: 'failed', requestId, message });
    return;
  }
  dispatchList(name, { type: 'loaded', requestId, items });
}
