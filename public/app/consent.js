// Consent to storing grades: the question before the first save, the notice for older accounts and the Settings card
import { $, account, toast, confirmAction, api } from './shared.js';
import { listItems, loadList } from './lists.js';

let onWithdrawn = () => {};

const given = () => account.gradesConsent?.status === 'given';
const savedCount = () => (listItems('terms') || []).length + (listItems('cgpa') || []).length;

// Drawn again whenever the account or a list loads
export function renderConsent() {
  if (!account.gradesConsent) return;
  const saved = savedCount();
  // Someone with no grades yet is asked at their first save instead
  $('consentNotice').classList.toggle('hidden', given() || !saved);
  $('consentStatus').textContent = given()
    ? `You agreed on ${new Date(account.gradesConsent.agreedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}. Withdrawing deletes your saved terms and CGPA records. Your account stays.`
    : "You haven't agreed to storing your grades, so new ones can't be saved.";
  $('consentReviewBtn').classList.toggle('hidden', given());
  $('withdrawBtn').textContent = given() ? 'Withdraw consent' : 'Delete saved grades';
  $('withdrawBtn').classList.toggle('hidden', !given() && !saved);
}

async function agree() {
  account.gradesConsent = await api('/api/auth/grades-consent', {
    method: 'POST',
    // The version of the wording on this page, so an outdated tab can't agree to a newer one
    body: JSON.stringify({ version: $('consentDialog').dataset.version }),
  });
  renderConsent();
}

// True once the user has agreed; asks when they haven't. "Not now" and Escape mean no.
export async function ensureConsent() {
  if (given()) return true;
  const dialog = $('consentDialog');
  const box = $('consentCheck');
  box.checked = false;
  box.removeAttribute('aria-invalid');
  $('consentError').textContent = '';
  dialog.returnValue = '';
  dialog.showModal();
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  if (dialog.returnValue !== 'agree') return false;
  try {
    await agree();
    return true;
  } catch (err) {
    if (err.message !== 'Signed out') toast(err.message, 'error');
    return false;
  }
}

async function withdraw() {
  const sure = await confirmAction(
    given() ? 'Withdraw consent?' : 'Delete saved grades?',
    "All your saved terms and CGPA records will be deleted. This can't be undone. Download your transcript in History first to keep a copy.",
    'Delete grades'
  );
  if (!sure) return;
  const btn = $('withdrawBtn');
  btn.disabled = true;
  try {
    const terms = listItems('terms') || [];
    account.gradesConsent = await api('/api/auth/grades-consent', { method: 'DELETE' });
    onWithdrawn(terms);
    await Promise.all([loadList('terms'), loadList('cgpa')]);
    renderConsent();
    toast('Your saved grades were deleted');
  } catch (err) {
    if (err.message !== 'Signed out') toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function review() {
  if (await ensureConsent()) toast('Thanks. You can withdraw in Settings at any time.');
}

export function initConsent(options) {
  onWithdrawn = options.onWithdrawn;
  $('consentNoticeBtn').addEventListener('click', review);
  $('consentReviewBtn').addEventListener('click', review);
  $('withdrawBtn').addEventListener('click', withdraw);
  $('consentCheck').addEventListener('change', () => {
    $('consentCheck').removeAttribute('aria-invalid');
    $('consentError').textContent = '';
  });
  $('consentForm').addEventListener('submit', event => {
    if (event.submitter?.value !== 'agree' || $('consentCheck').checked) return;
    event.preventDefault();
    $('consentCheck').setAttribute('aria-invalid', 'true');
    $('consentError').textContent = 'Tick the box to agree, or choose Not now.';
    $('consentCheck').focus();
  });
}
