// Helpers every dashboard view uses: DOM lookup, escaping, toasts, the confirm dialog, the API and scale formatting
export const Scales = window.GradingScales;

// The signed-in account; filled in by loadMe() in settings.js
export const account = { name: '', defaultScaleId: Scales.DEFAULT_SCALE_ID, gradesConsent: null };

export const icons = {
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>',
  alert:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};

export const $ = id => document.getElementById(id);

export function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
  );
}

// Errors are announced immediately and stay longer; every toast can be dismissed
export function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  if (type === 'error') el.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.innerHTML = icons.close;
  close.addEventListener('click', () => el.remove());
  el.append(text, close);
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 8000 : 4000);
}

// Promise-based replacement for window.confirm() using the themed <dialog>
export function confirmAction(title, text, okLabel = 'Delete') {
  const dialog = $('confirmDialog');
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmOk').textContent = okLabel;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
  });
}

export function gradeChipClass(gpa, scale) {
  const tone = Scales.tone(scale, gpa);
  return tone ? `chip chip-${tone}` : 'chip';
}

// The grade-band accent: a GPA takes the colour of its band, next to the standing in words
export function toneClass(gpa, scale) {
  const tone = Scales.tone(scale, gpa);
  return tone ? ` tone-${tone}` : '';
}

export function standing(gpa, scale) {
  return Scales.standing(scale, gpa);
}

export function formatGpa(gpa, scale) {
  return Scales.formatGpa(scale, gpa);
}

// The API answers 0 for a term with nothing graded (all INC, DROP or P); null tells that apart from a real 0
export function termGpa(term) {
  return Scales.sumCourses(term.courses, scaleOf(term)).units > 0 ? term.gpa : null;
}

// Records saved before per-term scales have no scaleId and are on the original scale
export function scaleOf(record) {
  return Scales.getScale(record && record.scaleId) || Scales.getScale(Scales.DEFAULT_SCALE_ID);
}

export function scaleOptionsHtml(selectedId) {
  return Scales.listScales()
    .map(
      s => `<option value="${escapeHtml(s.id)}" ${s.id === selectedId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`
    )
    .join('');
}

// A dropdown for scales with a fixed list of grades, a text field for percentage-style scales
export function gradeControlHtml(selected, scale, attrs = 'class="course-grade" aria-label="Grade"') {
  const current = Scales.normalizeGrade(scale, selected || '') || '';
  if (scale.input === 'number') {
    const marks = scale.grades.map(g => g.value).join(', ');
    return `<input type="text" inputmode="decimal" autocomplete="off" maxlength="6" ${attrs} placeholder="e.g. 92" title="${scale.range.min}–${scale.range.max}, or ${escapeHtml(marks)}" value="${escapeHtml(current)}"/>`;
  }
  return (
    `<select ${attrs}><option value="">Grade</option>` +
    scale.grades
      .map(
        g =>
          `<option value="${escapeHtml(g.value)}" ${current === g.value ? 'selected' : ''}>${escapeHtml(g.value)}</option>`
      )
      .join('') +
    '</select>'
  );
}

export async function api(path, opts = {}) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  if (res.status === 401) {
    window.location.href = '/login';
    throw new Error('Signed out');
  }
  // A proxy or platform error page may not be JSON
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

// List endpoints are paginated; the views need every row, so follow nextOffset to the end
export async function apiList(path) {
  const items = [];
  let offset = 0;
  while (offset !== null) {
    const page = await api(`${path}?limit=100&offset=${offset}`);
    items.push(...page.items);
    offset = Number.isInteger(page.nextOffset) ? page.nextOffset : null;
  }
  return items;
}
