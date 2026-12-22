// Settings view: account details, the default grading system and changing the password
import { $, Scales, account, toast, confirmAction, scaleOptionsHtml, api } from './shared.js';

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;

// Fills in the account, the header chip and the Settings details
export async function loadMe() {
  const me = await api('/api/auth/me', { method: 'GET' });
  const initial = (me.name || '?').trim().charAt(0).toUpperCase();
  account.name = me.name;
  account.gradesConsent = me.gradesConsent;
  $('welcome').textContent = me.name;
  $('avatar').textContent = initial;
  $('settingsAvatar').textContent = initial;
  $('settingsName').textContent = me.name;
  $('settingsHandle').textContent = me.username ? `@${me.username}` : '';
  $('settingsUsername').textContent = me.username || 'Not set';
  $('settingsEmail').textContent = me.email;
  $('pwUsername').value = me.username || me.email;
  showPasswordMode(me.canResetPassword);
  if (Scales.getScale(me.defaultScale)) account.defaultScaleId = me.defaultScale;
  $('defaultScale').innerHTML = scaleOptionsHtml(account.defaultScaleId);
}

// Right after a Google or GitHub sign-in the current password isn't asked for
function showPasswordMode(canReset) {
  $('currentPasswordField').classList.toggle('hidden', canReset);
  $('passwordResetNote').classList.toggle('hidden', !canReset);
  $('deletePasswordField').classList.toggle('hidden', canReset);
}

async function saveDefaultScale() {
  const select = $('defaultScale');
  const previous = account.defaultScaleId;
  select.disabled = true;
  try {
    const saved = await api('/api/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify({ defaultScale: select.value }),
    });
    account.defaultScaleId = saved.defaultScale;
    toast(`New terms will use ${Scales.getScale(account.defaultScaleId).name}`);
  } catch (err) {
    select.value = previous;
    toast(err.message, 'error');
  } finally {
    select.disabled = false;
  }
}

async function changePassword(event) {
  event.preventDefault();
  const resetting = $('currentPasswordField').classList.contains('hidden');
  const currentPassword = resetting ? undefined : $('currentPassword').value;
  const newPassword = $('newPassword').value;
  const confirmPassword = $('confirmPassword').value;
  const errorBox = $('passwordError');
  errorBox.textContent = '';

  let problem = '';
  if (!resetting && !currentPassword) problem = 'Enter your current password';
  else if (newPassword.length < MIN_PASSWORD || newPassword.length > MAX_PASSWORD)
    problem = `New password must be ${MIN_PASSWORD}–${MAX_PASSWORD} characters`;
  else if (newPassword !== confirmPassword) problem = "New passwords don't match";
  else if (newPassword === currentPassword) problem = 'New password must be different from the current one';
  if (problem) {
    errorBox.textContent = problem;
    return;
  }

  const btn = $('passwordSaveBtn');
  btn.disabled = true;
  try {
    await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
    $('passwordForm').reset();
    showPasswordMode(false);
    toast('Password updated. Other devices were signed out.');
  } catch (err) {
    if (err.message === 'Signed out') return;
    // The 10 minutes can run out while the form is open; the current password is needed again then
    if (resetting) showPasswordMode(false);
    errorBox.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function deleteAccount(event) {
  event.preventDefault();
  const errorBox = $('deleteError');
  const field = $('deletePassword');
  const needsPassword = !$('deletePasswordField').classList.contains('hidden');
  errorBox.textContent = needsPassword && !field.value ? 'Enter your current password' : '';
  if (errorBox.textContent) return field.focus();
  const sure = await confirmAction(
    'Delete your account?',
    "Your account, saved terms and CGPA records will be removed. This can't be undone.",
    'Delete account'
  );
  if (!sure) return;

  const btn = $('deleteAccountBtn');
  btn.disabled = true;
  try {
    await api('/api/auth/account', {
      method: 'DELETE',
      body: JSON.stringify(needsPassword ? { currentPassword: field.value } : {}),
    });
    window.location.replace('/');
  } catch (err) {
    if (err.message === 'Signed out') return;
    if (!needsPassword) showPasswordMode(false);
    errorBox.textContent = err.message;
    btn.disabled = false;
  }
}

export function initSettings() {
  $('defaultScale').innerHTML = scaleOptionsHtml(account.defaultScaleId);
  $('defaultScale').addEventListener('change', saveDefaultScale);
  $('passwordForm').addEventListener('submit', changePassword);
  $('deleteForm').addEventListener('submit', deleteAccount);
}
