// Dashboard entry: wires the views in app/ together and loads the page
import { $, account, api } from './app/shared.js';
import { initNav, goTo, showView } from './app/nav.js';
import { initLists, loadList, setListRenderer } from './app/lists.js';
import { initTerm, resetTermForm, followDefaultScale, clearIfEditing } from './app/term.js';
import { initHistory, renderHistory, showHistoryScale } from './app/history.js';
import { initCumulative, updateCumulativeTermsList } from './app/cumulative.js';
import { renderCgpaRecords } from './app/saved-cgpa.js';
import { initSettings, loadMe } from './app/settings.js';
import { initConsent, renderConsent } from './app/consent.js';

// Saved terms show in History and in the Cumulative term picker
setListRenderer('terms', () => {
  renderHistory();
  updateCumulativeTermsList();
  renderConsent();
});
setListRenderer('cgpa', () => {
  renderCgpaRecords();
  renderConsent();
});

initNav();
initTerm();
initHistory();
initCumulative();
initSettings();
initConsent({ onWithdrawn: terms => terms.forEach(term => clearIfEditing(term.id)) });
$('accountBtn').addEventListener('click', () => goTo('settings'));
$('logoutBtn').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) });
  } catch {}
  window.location.href = '/login';
});

initLists();
showView(location.hash.slice(1));
resetTermForm();
try {
  await loadMe();
  renderConsent();
  showHistoryScale(account.defaultScaleId);
  followDefaultScale();
} catch {}
await Promise.all([loadList('terms'), loadList('cgpa')]);
