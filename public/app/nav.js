// The four dashboard views, addressed by the URL hash
import { $ } from './shared.js';

const views = {
  term: { section: 'newTermSection', title: 'New Term' },
  cumulative: { section: 'cumulativeSection', title: 'Cumulative GPA' },
  history: { section: 'historySection', title: 'History' },
  settings: { section: 'settingsSection', title: 'Settings' },
};

export function showView(name) {
  // hasOwn so hashes like #constructor don't match inherited Object properties
  const key = Object.hasOwn(views, name) ? name : 'term';
  const view = views[key];
  // On phones the page itself scrolls, so a new view should start at the top
  if ($(view.section).classList.contains('hidden')) window.scrollTo(0, 0);
  for (const [k, v] of Object.entries(views)) {
    $(v.section).classList.toggle('hidden', v !== view);
    const tab = document.querySelector(`.tab[data-view="${k}"]`);
    tab.classList.toggle('active', v === view);
    if (v === view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  $('pageTitle').textContent = view.title;
  document.title = `${view.title} • GPA Calculator`;
  // Unknown or missing hashes are normalised without adding a history entry
  if (location.hash !== `#${key}`) history.replaceState(null, '', `#${key}`);
}

// The nav links, back/forward and bookmarks all go through hashchange
export function goTo(name) {
  if (location.hash === `#${name}`) showView(name);
  else location.hash = name;
}

export function initNav() {
  window.addEventListener('hashchange', () => {
    showView(location.hash.slice(1));
    // Moves screen readers and keyboard focus to the new view, like a page load would
    $('main').focus({ preventScroll: true });
  });
}
