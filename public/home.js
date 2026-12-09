const tabs = Array.from(document.querySelectorAll('.home-tab'));
const panels = tabs.map(tab => document.querySelector(`[aria-labelledby="${tab.id}"]`));

function selectTab(index) {
  tabs.forEach((tab, i) => {
    const active = i === index;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    // until-found keeps the hidden panel searchable with find-in-page where the browser supports it
    if (active) panels[i].removeAttribute('hidden');
    else panels[i].setAttribute('hidden', 'until-found');
  });
}

tabs.forEach((tab, i) => tab.addEventListener('click', () => selectTab(i)));

// Arrow keys move between the tabs, as the ARIA tabs pattern expects
document.querySelector('.home-tabs').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const i = tabs.indexOf(document.activeElement);
  let next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : i + (e.key === 'ArrowRight' ? 1 : -1);
  next = (next + tabs.length) % tabs.length;
  e.preventDefault();
  tabs[next].focus();
  selectTab(next);
});

// Find-in-page opened a hidden panel: show its tab as selected too
panels.forEach((panel, i) => panel.addEventListener('beforematch', () => selectTab(i)));

// /#how opens the guide, so the sign-in page can link straight to it
function selectFromHash() {
  const i = panels.findIndex(panel => '#' + panel.id === window.location.hash);
  selectTab(i === -1 ? 0 : i);
}
window.addEventListener('hashchange', selectFromHash);
selectFromHash();
