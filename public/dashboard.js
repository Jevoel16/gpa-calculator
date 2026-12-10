const Scales = window.GradingScales;
const Cumulative = window.CumulativeState;
let defaultScaleId = Scales.DEFAULT_SCALE_ID; // the account's choice, set by loadMe()
let termScale = Scales.getScale(defaultScaleId); // scale of the term in the New Term form
let cumulativeScaleId = null; // scale picked in the Cumulative view; null until history loads
const MYIIT_SCALE_ID = 'msu-iit';
let additionalSubjects = [];
const TermForm = window.TermFormState;
const FormMode = TermForm.Status;
let termForm = TermForm.initial; // changed only by dispatchTermForm()
const Lists = window.ListState;
const ListStatus = Lists.Status;
const Calc = Cumulative.Status;
let cumulative = Cumulative.initial; // changed only by dispatchCumulative()
let cumulativeDone = Promise.resolve(); // settles when the latest calculation does
const Transcript = window.Transcript;
const TargetGpa = window.TargetGpa;
let trendTranscript = []; // the History chart's data, redrawn on resize and scale change
let trendWidth = 0; // width the chart was last drawn at; 0 while it still needs drawing
let accountName = ''; // printed on the transcript

const icons = {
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

const views = {
  term: { section: 'newTermSection', title: 'New Term' },
  cumulative: { section: 'cumulativeSection', title: 'Cumulative GPA' },
  history: { section: 'historySection', title: 'History' },
  settings: { section: 'settingsSection', title: 'Settings' },
};

const paneHints = {
  termsPane: 'Choose which terms to include.',
  subjectsPane: "Add subjects that aren't part of a saved term.",
  cgpaPane: '',
  targetPane: 'Measured from the terms and subjects you picked.',
};

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;

const $ = id => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
  );
}

// Errors are announced immediately and stay longer; every toast can be dismissed
function toast(message, type = 'success') {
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
function confirmAction(title, text, okLabel = 'Delete') {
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

function gradeChipClass(gpa, scale = termScale) {
  const tone = Scales.tone(scale, gpa);
  return tone ? `chip chip-${tone}` : 'chip';
}

// The grade-band accent: a GPA takes the colour of its band, next to the standing in words
function toneClass(gpa, scale = termScale) {
  const tone = Scales.tone(scale, gpa);
  return tone ? ` tone-${tone}` : '';
}

function standing(gpa, scale = termScale) {
  return Scales.standing(scale, gpa);
}

function formatGpa(gpa, scale = termScale) {
  return Scales.formatGpa(scale, gpa);
}

// Records saved before per-term scales have no scaleId and are on the original scale
function scaleOf(record) {
  return Scales.getScale(record && record.scaleId) || Scales.getScale(Scales.DEFAULT_SCALE_ID);
}

function scaleOptionsHtml(selectedId) {
  return Scales.listScales()
    .map(
      s => `<option value="${escapeHtml(s.id)}" ${s.id === selectedId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`
    )
    .join('');
}

// Groups neighbouring grades with the same label, e.g. "1.25–1.50 Very good"
function scaleRows(scale) {
  const rows = [];
  // Percentage-style scales have no grade list, so their bands come from the standings
  if (scale.input === 'number') {
    scale.standings.forEach((b, i) => {
      const grade = b.limit === null ? `Below ${scale.standings[i - 1].limit}` : `${b.limit}+`;
      rows.push({ from: grade, to: null, label: b.label.replace(/ standing$/, ''), points: null });
    });
  }
  for (const g of scale.grades) {
    const last = rows[rows.length - 1];
    if (last && last.label === g.label && g.points !== null && last.points !== null) {
      last.to = g.value;
    } else {
      rows.push({ from: g.value, to: null, label: g.label, points: g.points });
    }
  }
  return rows.map(r => ({ grade: r.to ? `${r.from}–${r.to}` : r.from, label: r.label }));
}

function renderScalePanel(scale) {
  $('scaleList').innerHTML = scaleRows(scale)
    .map(r => `<div><span>${escapeHtml(r.grade)}</span><span>${escapeHtml(r.label)}</span></div>`)
    .join('');
}

async function api(path, opts = {}) {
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
async function apiList(path) {
  const items = [];
  let offset = 0;
  while (offset !== null) {
    const page = await api(`${path}?limit=100&offset=${offset}`);
    items.push(...page.items);
    offset = Number.isInteger(page.nextOffset) ? page.nextOffset : null;
  }
  return items;
}

async function loadMe() {
  const me = await api('/api/auth/me', { method: 'GET' });
  const initial = (me.name || '?').trim().charAt(0).toUpperCase();
  accountName = me.name;
  $('welcome').textContent = me.name;
  $('avatar').textContent = initial;
  $('settingsAvatar').textContent = initial;
  $('settingsName').textContent = me.name;
  $('settingsHandle').textContent = me.username ? `@${me.username}` : '';
  $('settingsUsername').textContent = me.username || 'Not set';
  $('settingsEmail').textContent = me.email;
  $('pwUsername').value = me.username || me.email;
  if (Scales.getScale(me.defaultScale)) defaultScaleId = me.defaultScale;
  $('defaultScale').innerHTML = scaleOptionsHtml(defaultScaleId);
  $('historyScale').innerHTML = scaleOptionsHtml(defaultScaleId);
  renderScalePanel(Scales.getScale(defaultScaleId));
  // A fresh form follows the account default; one the user already started is left alone
  if (termForm.status !== FormMode.EDITING && !readCourses().length && !$('termName').value.trim())
    setTermScale(defaultScaleId);
}

async function saveDefaultScale() {
  const select = $('defaultScale');
  const previous = defaultScaleId;
  select.disabled = true;
  try {
    const saved = await api('/api/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify({ defaultScale: select.value }),
    });
    defaultScaleId = saved.defaultScale;
    toast(`New terms will use ${Scales.getScale(defaultScaleId).name}`);
  } catch (err) {
    select.value = previous;
    toast(err.message, 'error');
  } finally {
    select.disabled = false;
  }
}

function showView(name) {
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

// Views are addressed by the URL hash, so the nav links, back/forward and bookmarks all go through hashchange
function goTo(name) {
  if (location.hash === `#${name}`) showView(name);
  else location.hash = name;
}

// A dropdown for scales with a fixed list of grades, a text field for percentage-style scales
function gradeControlHtml(selected = '', scale = termScale, attrs = 'class="course-grade" aria-label="Grade"') {
  const current = Scales.normalizeGrade(scale, selected) || '';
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

// Typed grades are flagged as soon as they aren't on the scale; other fields just clear their flag
function bindCourseField(el) {
  el.addEventListener('input', () => {
    const typedGrade = el.classList.contains('course-grade') && el.tagName === 'INPUT' && el.value.trim();
    if (typedGrade && !Scales.normalizeGrade(termScale, el.value)) el.setAttribute('aria-invalid', 'true');
    else el.removeAttribute('aria-invalid');
    updateTermSummary();
  });
}

function renumberRows() {
  document.querySelectorAll('#coursesBody tr').forEach((tr, i) => {
    tr.querySelector('.course-row-index').textContent = i + 1;
  });
}

function addRow(values = {}) {
  const tbody = $('coursesBody');
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td class="course-row-index"></td>
    <td class="col-code"><input type="text" maxlength="20" placeholder="Code" class="course-code" aria-label="Course code" value="${escapeHtml(values.code)}"/></td>
    <td><input type="text" placeholder="e.g. Calculus I" class="course-name" aria-label="Course name" value="${escapeHtml(values.name)}"/></td>
    <td><input type="number" min="0" step="0.5" inputmode="decimal" placeholder="Units" class="course-units" aria-label="Units" value="${escapeHtml(values.units)}"/></td>
    <td>${gradeControlHtml(values.grade)}</td>
    <td><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove course" title="Remove">${icons.trash}</button></td>
  `;
  tr.querySelector('button').addEventListener('click', () => {
    tr.remove();
    renumberRows();
    updateTermSummary();
  });
  tr.querySelectorAll('input, select').forEach(bindCourseField);
  tbody.appendChild(tr);
  renumberRows();
  updateTermSummary();
  return tr;
}

function readCourses() {
  const rows = Array.from(document.querySelectorAll('#coursesBody tr'));
  return rows
    .map(r => ({
      code: r.querySelector('.course-code').value.trim(),
      name: r.querySelector('.course-name').value.trim(),
      units: Number(r.querySelector('.course-units').value) || 0,
      grade: r.querySelector('.course-grade').value.trim(),
    }))
    .filter(c => c.name && c.units > 0 && c.grade);
}

function updateTermSummary() {
  const courses = readCourses();
  const gpa = Scales.computeGpa(courses, termScale);
  const sum = Scales.sumCourses(courses, termScale);
  const units = sum.creditedUnits;
  // On higher-is-better scales an all-failing term really is 0, so "no GPA" means no graded units
  const hasGpa = sum.units > 0;
  $('termGpaDisplay').textContent = hasGpa ? formatGpa(gpa) : '—';
  $('termGpaSub').textContent = hasGpa ? standing(gpa) || 'Below passing' : 'Add courses to compute';
  $('termUnitsDisplay').textContent = units;
  $('termCoursesDisplay').textContent = courses.length;
}

// Switching scales rebuilds each grade picker; grades the new scale doesn't have are cleared and flagged
function setTermScale(id) {
  const from = termScale;
  termScale = Scales.getScale(id) || Scales.getScale(defaultScaleId);
  $('termScale').innerHTML = scaleOptionsHtml(termScale.id);
  let cleared = 0;
  for (const control of document.querySelectorAll('#coursesBody .course-grade')) {
    const previous = control.value.trim();
    const cell = control.parentElement;
    cell.innerHTML = gradeControlHtml(Scales.carryGrade(from, termScale, previous) || '');
    const next = cell.querySelector('.course-grade');
    bindCourseField(next);
    if (previous && !next.value) {
      next.setAttribute('aria-invalid', 'true');
      cleared++;
    }
  }
  updateTermSummary();
  return cleared;
}

function changeTermScale() {
  const cleared = setTermScale($('termScale').value);
  if (cleared)
    toast(
      `Cleared ${cleared} grade${cleared === 1 ? '' : 's'} that don’t carry over to ${termScale.name}. Re-enter them on the new scale.`,
      'error'
    );
}

function resetTermForm() {
  $('termName').value = '';
  $('coursesBody').innerHTML = '';
  dispatchTermForm({ type: 'cleared' });
  setTermScale(defaultScaleId);
  addRow();
  addRow();
  addRow();
}

function renderTermForm() {
  const banner = $('editingBanner');
  switch (termForm.status) {
    case FormMode.NEW:
      $('saveBtn').textContent = 'Save record';
      banner.textContent = '';
      $('calcMsg').textContent = '';
      break;
    case FormMode.COPY:
      $('saveBtn').textContent = 'Save record';
      banner.textContent = '';
      $('calcMsg').textContent = `Loaded a copy of “${termForm.sourceName}”. Saving creates a new record.`;
      break;
    case FormMode.EDITING:
      $('saveBtn').textContent = 'Update record';
      banner.textContent = `Editing “${termForm.termName}” — saving will update this record.`;
      $('calcMsg').textContent = '';
      break;
    default:
      throw new Error(`Unknown term form status: ${termForm.status}`);
  }
  banner.classList.toggle('hidden', termForm.status !== FormMode.EDITING);
}

function dispatchTermForm(event) {
  termForm = TermForm.transition(termForm, event);
  renderTermForm();
}

function loadTermData(record, { edit = false } = {}) {
  $('termName').value = record.termName;
  $('coursesBody').innerHTML = '';
  setTermScale(scaleOf(record).id);
  for (const course of record.courses) addRow(course);
  if (!record.courses.length) addRow();
  dispatchTermForm({ type: edit ? 'editLoaded' : 'copyLoaded', record });
  goTo('term');
  $('coursesScroll').scrollTop = 0;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function saveTerm() {
  const termName = $('termName').value.trim();
  const courses = readCourses();

  if (!termName || courses.length === 0) {
    toast('Add a term name and at least one complete course', 'error');
    return;
  }

  const btn = $('saveBtn');
  btn.disabled = true;
  // The mode at the click decides the request, even if another term is opened while it runs
  const mode = termForm;
  const editing = mode.status === FormMode.EDITING;
  try {
    const body = JSON.stringify({ termName, courses, scaleId: termScale.id });
    const saved = editing
      ? await api(`/api/gpa/${mode.recordId}`, { method: 'PUT', body })
      : await api('/api/gpa/save', { method: 'POST', body });
    toast(`${editing ? 'Updated' : 'Saved'} “${saved.termName}” · GPA ${formatGpa(saved.gpa)}`);
    if (termForm === mode) resetTermForm();
    await loadList('terms');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

// Pasting grades copied from MyIIT into any New Term field fills the whole form
function handleTermPaste(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  const text = event.clipboardData && event.clipboardData.getData('text/plain');
  if (!text || !window.MyiitPaste) return;
  const { termName, courses, moreTerms } = window.MyiitPaste.parseMyiitGrades(text);

  // MyIIT grades only exist on the MSU-IIT scale, so a paste switches the form to it
  const switchScale = () => {
    if (termScale.id === MYIIT_SCALE_ID) return '';
    setTermScale(MYIIT_SCALE_ID);
    return ` Switched to ${termScale.name}.`;
  };

  // One course line pasted into a row fills just that row
  const row = target.closest('#coursesBody tr');
  if (!termName && courses.length === 1 && row) {
    event.preventDefault();
    const note = switchScale();
    if (note) toast(note.trim());
    fillRow(row, courses[0]);
    markMissingUnits([row]);
    updateTermSummary();
    return;
  }
  // Otherwise only take over the paste when it really looks like a MyIIT copy
  if (!termName && courses.length < 2) return;
  if (!courses.length) return; // a bare header pasted into the term name stays a normal paste

  event.preventDefault();
  if (termName) $('termName').value = termName;
  $('coursesBody').innerHTML = '';
  const note = switchScale();
  const rows = courses.map(course => addRow(course));
  dispatchTermForm({ type: 'pasted' });
  const missing = markMissingUnits(rows);
  if (missing.length) missing[0].focus();
  toast(
    `Pasted ${courses.length} course${courses.length === 1 ? '' : 's'} from MyIIT.` +
      note +
      (missing.length ? ' Fill in the units to compute your GPA.' : '') +
      (moreTerms ? ' Only the first term was used.' : '')
  );
}

function fillRow(row, course) {
  row.querySelector('.course-code').value = course.code;
  row.querySelector('.course-name').value = course.name;
  if (course.units) row.querySelector('.course-units').value = course.units;
  if (course.grade) row.querySelector('.course-grade').value = Scales.normalizeGrade(termScale, course.grade) || '';
}

// Units aren't in the MyIIT copy, so empty ones are flagged until the user fills them in
function markMissingUnits(rows) {
  const missing = [];
  for (const row of rows) {
    const input = row.querySelector('.course-units');
    if (!input.value) {
      input.setAttribute('aria-invalid', 'true');
      missing.push(input);
    }
  }
  return missing;
}

function renderHistory() {
  const container = $('historyList');
  const history = listRows(container, 'terms');
  renderTrend(history);
  if (!history) return;
  if (!history.length) {
    container.innerHTML = `
      <div class="card empty-state">
        <div class="transcript-sheet" aria-hidden="true"><span>Course</span><span>Units</span><span>Grade</span></div>
        <h3>No terms yet</h3>
        <p>Add your first semester to start your transcript.</p>
        <button class="btn" type="button" id="emptyNewTerm">Create a term</button>
      </div>`;
    $('emptyNewTerm').addEventListener('click', () => goTo('term'));
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'history-grid';
  // The scale is only worth a chip when the history mixes grading systems
  const mixed = new Set(history.map(r => scaleOf(r).id)).size > 1;
  for (const r of history) {
    const scale = scaleOf(r);
    const units = r.courses.reduce((sum, c) => sum + (Number(c.units ?? c.credits) || 0), 0);
    const card = document.createElement('article');
    card.className = 'card term-card';
    card.innerHTML = `
      <div class="term-card-top">
        <div>
          <h3>${escapeHtml(r.termName)}</h3>
          <div class="date">${escapeHtml(new Date(r.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))}</div>
        </div>
        <span class="${gradeChipClass(r.gpa, scale)}">${escapeHtml(standing(r.gpa, scale) || 'No GPA')}</span>
      </div>
      <div class="gpa-pill${toneClass(r.gpa, scale)}">${formatGpa(r.gpa, scale)}</div>
      <div class="meta">
        <span class="chip">${r.courses.length} course${r.courses.length === 1 ? '' : 's'}</span>
        <span class="chip">${units} units</span>
        ${mixed ? `<span class="chip">${escapeHtml(scale.name)}</span>` : ''}
      </div>
      <div class="actions">
        <button class="btn btn-ghost btn-sm" type="button" data-action="edit" aria-label="Edit ${escapeHtml(r.termName)}">${icons.edit} Edit</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="copy" aria-label="Copy ${escapeHtml(r.termName)} into a new term" title="Start a new term from this one">${icons.copy} Copy</button>
        <button class="btn btn-danger btn-sm" type="button" data-action="delete" aria-label="Delete ${escapeHtml(r.termName)}">${icons.trash} Delete</button>
      </div>`;
    card.querySelector('[data-action="edit"]').addEventListener('click', () => loadTermData(r, { edit: true }));
    card.querySelector('[data-action="copy"]').addEventListener('click', () => loadTermData(r));
    card.querySelector('[data-action="delete"]').addEventListener('click', async () => {
      if (
        await confirmAction(
          `Delete “${r.termName}”?`,
          "This term will be removed from your history. This can't be undone."
        )
      )
        await deleteRecord(r.id);
    });
    grid.appendChild(card);
  }
  container.innerHTML = '';
  container.appendChild(grid);
}

// history is null while the list loads or after it failed; the chart keeps its skeleton while loading
function renderTrend(history) {
  const failed = lists.terms.state.status === ListStatus.FAILED;
  $('trendCard').classList.toggle('hidden', failed || (history !== null && !history.length));
  $('exportCsvBtn').disabled = $('printBtn').disabled = !history || !history.length;
  if (!history || !history.length) return;
  trendTranscript = Transcript.buildTranscript(history);
  $('trendChart').removeAttribute('aria-busy');
  drawTrend();
}

// The chart follows the system picked in the scale panel, or the one with the most terms
function drawTrend() {
  if (!trendTranscript.length) return;
  const chart = $('trendChart');
  const group =
    trendTranscript.find(g => g.scale.id === $('historyScale').value) ||
    trendTranscript.reduce((a, b) => (b.terms.length > a.terms.length ? b : a));
  $('trendScaleName').textContent = trendTranscript.length > 1 ? group.scale.name : '';
  const graded = group.terms.filter(t => t.gpa !== null);
  if (graded.length < 2) {
    chart.innerHTML = '<p class="note trend-empty">Save a second term to see your trend.</p>';
    return;
  }
  // Hidden views have no width; the ResizeObserver draws once the view shows
  const width = chart.clientWidth;
  trendWidth = width;
  if (!width) return;
  const format = v => formatGpa(v, group.scale);
  const rows = graded
    .map(
      t => `<tr><th scope="row">${escapeHtml(t.termName)}</th><td>${format(t.gpa)}</td><td>${format(t.cgpa)}</td></tr>`
    )
    .join('');
  chart.innerHTML =
    window.TrendChart.trendChartSvg(group, width) +
    `<table class="sr-only"><caption>GPA by term, oldest first</caption><thead><tr><th>Term</th><th>Term GPA</th><th>CGPA so far</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function savedTerms() {
  return Transcript.buildTranscript(Lists.shownItems(lists.terms.state) || []);
}

function downloadCsv() {
  // The byte order mark makes Excel read the file as UTF-8, so en dashes in term names survive
  const blob = new Blob(['\ufeff', Transcript.transcriptCsv(savedTerms())], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `transcript-${new Date().toLocaleDateString('en-CA')}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The browser's print dialog saves the PDF; the print stylesheet shows only this transcript
function printTranscript() {
  const transcript = savedTerms();
  const printed = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const groups = transcript.map(group => {
    const format = v => (v === null ? '—' : formatGpa(v, group.scale));
    const terms = group.terms
      .map(t => {
        const rows = t.courses
          .map(
            c =>
              `<tr><td>${escapeHtml(c.code || '')}</td><td>${escapeHtml(c.name)}</td><td class="num">${escapeHtml(c.units ?? c.credits)}</td><td class="num">${escapeHtml(c.grade)}</td></tr>`
          )
          .join('');
        return `
          <table>
            <caption><strong>${escapeHtml(t.termName)}</strong> <span>GPA ${format(t.gpa)} · CGPA ${format(t.cgpa)}</span></caption>
            <thead><tr><th>Code</th><th>Course</th><th class="num">Units</th><th class="num">Grade</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>`;
      })
      .join('');
    return `
      <section>
        <h2>${escapeHtml(group.scale.name)}</h2>
        ${terms}
        <p class="print-total">CGPA ${format(group.cgpa)} · ${group.creditedUnits} units</p>
      </section>`;
  });
  $('printTranscript').innerHTML = `
    <h1>Unofficial transcript</h1>
    <p>${escapeHtml(accountName)} · Printed ${escapeHtml(printed)}</p>
    ${groups.join('')}
    <p class="print-note">Made with GPA Calculator (${escapeHtml(location.host)}). Not an official school record.</p>`;
  document.body.classList.add('printing');
  window.addEventListener('afterprint', () => document.body.classList.remove('printing'), { once: true });
  window.print();
}

async function deleteRecord(id) {
  try {
    await api(`/api/gpa/${id}`, { method: 'DELETE' });
    if (TermForm.isEditing(termForm, id)) resetTermForm();
    await loadList('terms');
    toast('Record deleted');
  } catch (err) {
    toast('Failed to delete record: ' + err.message, 'error');
  }
}

function cumulativeScale() {
  return Scales.getScale(cumulativeScaleId) || Scales.getScale(defaultScaleId);
}

// A CGPA only averages terms on one grading system, so the list shows that system's terms
function setCumulativeScale(id) {
  const previousScale = cumulativeScale();
  cumulativeScaleId = (Scales.getScale(id) || Scales.getScale(defaultScaleId)).id;
  const scale = cumulativeScale();
  $('cumulativeScale').innerHTML = scaleOptionsHtml(scale.id);
  renderTargetPresets(scale);
  $('additionalSubjectGrade').outerHTML = gradeControlHtml('', scale, 'id="additionalSubjectGrade" aria-label="Grade"');
  const before = additionalSubjects.length;
  additionalSubjects = additionalSubjects.filter(s => Scales.carryGrade(previousScale, scale, s.grade));
  if (additionalSubjects.length < before)
    toast(`Removed additional subjects whose grades don’t carry over to ${scale.name}`, 'error');
  displayAdditionalSubjects();
  updateCumulativeTermsList();
}

function updateCumulativeTermsList() {
  const list = $('termsCheckList');
  const history = listRows(list, 'terms');
  if (!history) return;
  list.innerHTML = '';
  if (!history.length) {
    list.innerHTML = '<p class="note">No saved terms yet. Create and save a term first.</p>';
    updateCumulativeGpa();
    return;
  }
  // First load: use the account default when it has terms, otherwise the newest term's scale
  if (!cumulativeScaleId) {
    const usesDefault = history.some(r => scaleOf(r).id === defaultScaleId);
    setCumulativeScale(usesDefault ? defaultScaleId : scaleOf(history[0]).id);
    return;
  }
  const scale = cumulativeScale();
  const terms = history.filter(r => scaleOf(r).id === scale.id);
  if (!terms.length) {
    list.innerHTML = `<p class="note">No saved terms on ${escapeHtml(scale.name)}. Pick another grading system or add subjects.</p>`;
  }
  for (const record of terms) {
    const label = document.createElement('label');
    label.className = 'term-pick';
    label.innerHTML = `
      <input type="checkbox" class="cumulative-term" data-term-id="${record.id}" checked />
      <span class="check">${icons.check}</span>
      <span>
        <span class="term-pick-name">${escapeHtml(record.termName)}</span><br/>
        <span class="term-pick-meta">GPA ${formatGpa(record.gpa, scale)} · ${record.courses.length} courses</span>
      </span>`;
    label.querySelector('input').addEventListener('change', updateCumulativeGpa);
    list.appendChild(label);
  }
  updateCumulativeGpa();
}

function addAdditionalSubject() {
  const nameInput = $('additionalSubjectName');
  const unitsInput = $('additionalSubjectUnits');
  const gradeInput = $('additionalSubjectGrade');

  const name = nameInput.value.trim();
  const units = Number(unitsInput.value);
  const grade = gradeInput.value.trim();

  if (!name) return toast('Subject name is required', 'error');
  if (!units || units <= 0) return toast('Units must be a positive number', 'error');
  if (!grade) return toast('Grade is required', 'error');
  if (!Scales.normalizeGrade(cumulativeScale(), grade))
    return toast(`Enter a grade on ${cumulativeScale().name}`, 'error');

  additionalSubjects.push({ name, units, grade: Scales.normalizeGrade(cumulativeScale(), grade) });
  nameInput.value = '';
  unitsInput.value = '';
  gradeInput.value = '';
  nameInput.focus();

  displayAdditionalSubjects();
  updateCumulativeGpa();
}

function removeAdditionalSubject(index) {
  additionalSubjects.splice(index, 1);
  displayAdditionalSubjects();
  updateCumulativeGpa();
}

function displayAdditionalSubjects() {
  const tbody = $('additionalSubjectsBody');
  tbody.innerHTML = '';

  if (additionalSubjects.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="4">No additional subjects added</td></tr>';
    return;
  }

  additionalSubjects.forEach((subject, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(subject.name)}</td>
      <td class="num">${escapeHtml(subject.units)}</td>
      <td class="num">${escapeHtml(subject.grade)}</td>
      <td><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove subject" title="Remove">${icons.trash}</button></td>`;
    tr.querySelector('button').addEventListener('click', () => removeAdditionalSubject(i));
    tbody.appendChild(tr);
  });
}

// Honors presets exist only on scales that define them; every scale can take a custom target
function renderTargetPresets(scale) {
  const honors = scale.honors || [];
  $('targetPresetField').classList.toggle('hidden', !honors.length);
  $('targetPreset').innerHTML =
    honors
      .map(h => `<option value="${h.limit}">${escapeHtml(h.label)} (${h.limit.toFixed(2)} or better)</option>`)
      .join('') + '<option value="">Custom CGPA</option>';
  syncTargetPreset();
}

function syncTargetPreset() {
  const custom = !$('targetPreset').value;
  $('targetCgpaField').classList.toggle('hidden', !custom);
  renderTarget();
}

function renderTarget() {
  const box = $('targetResult');
  const scale = cumulativeScale();
  const shown = Cumulative.shownResult(cumulative);
  if (!shown || !(shown.gpaUnits > 0)) {
    box.innerHTML = '<p class="note">Pick terms on Saved terms first. The target is measured from them.</p>';
    return;
  }
  const preset = $('targetPreset').value;
  const typed = $('targetCgpa').value.trim();
  const unitsTyped = $('targetUnits').value.trim();
  const now = `<p class="note-sm">Now: CGPA ${formatGpa(shown.cumulativeGpa, scale)} over ${shown.gpaUnits} graded units.</p>`;
  if ((!preset && !typed) || !unitsTyped) {
    box.innerHTML = `${now}<p class="note">Enter your target and next term's units.</p>`;
    return;
  }
  const target = Number(preset || typed);
  const nextUnits = Number(unitsTyped);
  const result = TargetGpa.requiredAverage(scale, {
    points: shown.totalGradePoints,
    units: shown.gpaUnits,
    target,
    nextUnits,
  });
  if (!result) {
    const { best, worst } = TargetGpa.gradeBounds(scale);
    const places = scale.input === 'number' ? 0 : 2;
    const [min, max] = [Math.min(best, worst), Math.max(best, worst)].map(v => v.toFixed(places));
    box.innerHTML = `${now}<p class="note">Enter a target from ${min} to ${max} and units above 0.</p>`;
    return;
  }
  const goal = target.toFixed(2);
  const honorsNote = preset
    ? '<p class="note-sm">Common Philippine cut-offs. Your school may use others or add rules, like no failed subjects.</p>'
    : '';
  let message;
  switch (result.kind) {
    case 'needs':
      message = `<div class="target-number${toneClass(result.average, scale)}">${result.average.toFixed(2)}</div>
        <p>Average ${result.average.toFixed(2)} or better over ${nextUnits} units next term to finish at ${goal} or better.</p>`;
      break;
    case 'unreachable':
      message = `<div class="target-number tone-danger">Out of reach</div>
        <p>You'd need ${result.average.toFixed(2)}, past the best grade, in a ${nextUnits}-unit term. More units next term or a later term can still get you there.</p>`;
      break;
    case 'secured':
      message = `<div class="target-number tone-success">Already there</div>
        <p>Whatever you get next term, your CGPA stays at ${goal} or better.</p>`;
      break;
    default:
      throw new Error(`Unknown target result: ${result.kind}`);
  }
  box.innerHTML = now + message + honorsNote;
}

function setCumulativeValues(units, points, gpa) {
  $('totalUnitsDisplay').textContent = units;
  $('gradePointsDisplay').textContent = points;
  $('cumulativeGpaDisplay').textContent = gpa;
}

function renderCumulative() {
  const shown = Cumulative.shownResult(cumulative);
  switch (cumulative.status) {
    case Calc.IDLE:
      setCumulativeValues('0', '0.00', '0.00');
      break;
    case Calc.CALCULATING:
    case Calc.READY:
      if (shown) {
        const scale = Scales.getScale(shown.scaleId) || cumulativeScale();
        setCumulativeValues(shown.totalUnits, shown.totalGradePoints, formatGpa(shown.cumulativeGpa, scale));
      } else setCumulativeValues('—', '—', '—');
      break;
    case Calc.FAILED:
      setCumulativeValues('—', '—', '—');
      break;
    default:
      throw new Error(`Unknown cumulative status: ${cumulative.status}`);
  }
  if (cumulative.status === Calc.CALCULATING) $('cumulativeStats').setAttribute('aria-busy', 'true');
  else $('cumulativeStats').removeAttribute('aria-busy');
  updateSaveRow();
  renderTarget();
}

function dispatchCumulative(event) {
  const next = Cumulative.transition(cumulative, event);
  if (next === cumulative) return;
  cumulative = next;
  renderCumulative();
  if (cumulative.status === Calc.FAILED && cumulative.message !== 'Signed out')
    toast(`Couldn't calculate your CGPA: ${cumulative.message}`, 'error');
}

// Shown on the Saved terms tab once there is a CGPA to save; it stays put while saveCgpa() waits for a new one
function updateSaveRow() {
  const onTerms = !$('termsPane').classList.contains('hidden');
  const shown = Cumulative.shownResult(cumulative);
  $('cgpaSaveSection').classList.toggle('hidden', !(onTerms && shown && shown.gpaUnits > 0));
}

function updateCumulativeGpa() {
  const selectedTermIds = Array.from(document.querySelectorAll('.cumulative-term:checked')).map(el =>
    Number(el.dataset.termId)
  );
  if (selectedTermIds.length === 0 && additionalSubjects.length === 0) {
    dispatchCumulative({ type: 'cleared' });
    return;
  }
  calculateCumulativeGpaServer(selectedTermIds, additionalSubjects);
}

let cumulativeRequestId = 0;

function calculateCumulativeGpaServer(termIds, subjects) {
  const requestId = ++cumulativeRequestId;
  // The server recomputes the CGPA from these inputs when it is saved
  const inputs = { scaleId: cumulativeScale().id, termIds, additionalSubjects: [...subjects] };
  dispatchCumulative({ type: 'started', requestId, inputs });
  cumulativeDone = api('/api/gpa/calculate-cumulative', { method: 'POST', body: JSON.stringify(inputs) }).then(
    result => dispatchCumulative({ type: 'succeeded', requestId, result }),
    err => dispatchCumulative({ type: 'failed', requestId, message: err.message })
  );
}

function renderCgpaRecords() {
  const container = $('cgpaRecordsList');
  const records = listRows(container, 'cgpa');
  if (!records) return;
  $('cgpaTab').textContent = records.length ? `Saved CGPA (${records.length})` : 'Saved CGPA';
  if (!records.length) {
    container.innerHTML = '<p class="note">No saved CGPA records yet.</p>';
    return;
  }
  const rows = records
    .map(
      r => `
    <tr data-id="${r.id}">
      <td><strong>${escapeHtml(r.recordName)}</strong><br/><span class="note-sm">${escapeHtml(new Date(r.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))} · ${r.totalUnits} units</span></td>
      <td class="num${toneClass(r.cumulativeGpa, scaleOf(r))}">${formatGpa(r.cumulativeGpa, scaleOf(r))}</td>
      <td><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Delete CGPA record" title="Delete">${icons.trash}</button></td>
    </tr>`
    )
    .join('');
  container.innerHTML = `
    <div class="table-wrap"><table class="table">
      <thead><tr><th>Record</th><th class="num">CGPA</th><th class="col-action"><span class="sr-only">Delete</span></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  container.querySelectorAll('tbody tr').forEach((tr, i) => {
    tr.querySelector('button').addEventListener('click', async () => {
      const record = records[i];
      if (
        !(await confirmAction(
          `Delete “${record.recordName}”?`,
          "This saved CGPA record will be removed. This can't be undone."
        ))
      )
        return;
      try {
        await api(`/api/gpa/cgpa/${record.id}`, { method: 'DELETE' });
        toast('CGPA record deleted');
        await loadList('cgpa');
      } catch (err) {
        toast('Failed to delete record: ' + err.message, 'error');
      }
    });
  });
}

async function saveCgpa() {
  const recordName = $('cgpaRecordName').value.trim();
  if (!recordName) return toast('Record name is required', 'error');

  const btn = $('saveCgpaBtn');
  btn.disabled = true;
  try {
    // Save what is on screen once it is final, never the selection from before the last click
    while (cumulative.status === Calc.CALCULATING) await cumulativeDone;
    if (!Cumulative.canSave(cumulative)) {
      toast('No CGPA calculated. Select terms or add subjects.', 'error');
      return;
    }
    const saved = await api('/api/gpa/save-cgpa', {
      method: 'POST',
      body: JSON.stringify({ recordName, ...cumulative.inputs }),
    });
    toast(`Saved “${saved.recordName}” · CGPA ${formatGpa(saved.cumulativeGpa, scaleOf(saved))}`);
    $('cgpaRecordName').value = '';
    await loadList('cgpa');
  } catch (e) {
    toast('Error: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

function showPane(paneId) {
  document.querySelectorAll('.seg').forEach(seg => {
    const active = seg.dataset.pane === paneId;
    seg.classList.toggle('active', active);
    seg.setAttribute('aria-selected', String(active));
    seg.tabIndex = active ? 0 : -1;
    $(seg.dataset.pane).classList.toggle('hidden', !active);
  });
  $('paneHint').textContent = paneHints[paneId];
  updateSaveRow();
}

async function changePassword(event) {
  event.preventDefault();
  const currentPassword = $('currentPassword').value;
  const newPassword = $('newPassword').value;
  const confirmPassword = $('confirmPassword').value;
  const errorBox = $('passwordError');
  errorBox.textContent = '';

  let problem = '';
  if (!currentPassword) problem = 'Enter your current password';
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
    toast('Password updated. Other devices were signed out.');
  } catch (err) {
    if (err.message !== 'Signed out') errorBox.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

function initializeEventListeners() {
  window.addEventListener('hashchange', () => {
    showView(location.hash.slice(1));
    // Moves screen readers and keyboard focus to the new view, like a page load would
    $('main').focus({ preventScroll: true });
  });
  document.querySelectorAll('.seg').forEach(seg => seg.addEventListener('click', () => showPane(seg.dataset.pane)));
  // Arrow keys move between the segmented tabs, as the ARIA tabs pattern expects
  document.querySelector('.segmented').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const segs = Array.from(document.querySelectorAll('.seg'));
    const i = segs.indexOf(document.activeElement);
    let next = e.key === 'Home' ? 0 : e.key === 'End' ? segs.length - 1 : i + (e.key === 'ArrowRight' ? 1 : -1);
    next = (next + segs.length) % segs.length;
    e.preventDefault();
    segs[next].focus();
    showPane(segs[next].dataset.pane);
  });
  $('accountBtn').addEventListener('click', () => goTo('settings'));
  $('passwordForm').addEventListener('submit', changePassword);
  $('additionalSubjectGrade').outerHTML = gradeControlHtml(
    '',
    cumulativeScale(),
    'id="additionalSubjectGrade" aria-label="Grade"'
  );
  $('cumulativeScale').innerHTML = scaleOptionsHtml(cumulativeScale().id);
  $('defaultScale').innerHTML = scaleOptionsHtml(defaultScaleId);
  $('historyScale').innerHTML = scaleOptionsHtml(defaultScaleId);
  renderScalePanel(Scales.getScale(defaultScaleId));
  $('termScale').addEventListener('change', changeTermScale);
  $('cumulativeScale').addEventListener('change', e => setCumulativeScale(e.target.value));
  $('historyScale').addEventListener('change', e => {
    renderScalePanel(Scales.getScale(e.target.value));
    drawTrend();
  });
  renderTargetPresets(cumulativeScale());
  $('targetPreset').addEventListener('change', syncTargetPreset);
  $('targetCgpa').addEventListener('input', renderTarget);
  $('targetUnits').addEventListener('input', renderTarget);
  $('exportCsvBtn').addEventListener('click', downloadCsv);
  $('printBtn').addEventListener('click', printTranscript);
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width && Math.round(width) !== Math.round(trendWidth)) drawTrend();
  }).observe($('trendChart'));
  $('defaultScale').addEventListener('change', saveDefaultScale);
  $('addSubjectBtn').addEventListener('click', addAdditionalSubject);
  $('additionalSubjectName').addEventListener('keydown', e => {
    if (e.key === 'Enter') addAdditionalSubject();
  });
  $('addRowBtn').addEventListener('click', () => {
    addRow();
    document.querySelector('#coursesBody tr:last-child .course-name').focus();
  });
  $('clearBtn').addEventListener('click', resetTermForm);
  $('saveBtn').addEventListener('click', saveTerm);
  $('newTermSection').addEventListener('paste', handleTermPaste);
  $('saveCgpaBtn').addEventListener('click', saveCgpa);
  $('logoutBtn').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {}
    window.location.href = '/login';
  });
}

const loadingMarkup = {};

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

const lists = {
  terms: {
    state: Lists.initial,
    path: '/api/gpa/history',
    title: "Couldn't load your saved terms",
    render: () => {
      renderHistory();
      updateCumulativeTermsList();
    },
  },
  cgpa: {
    state: Lists.initial,
    path: '/api/gpa/cgpa',
    title: "Couldn't load your saved CGPA records",
    render: () => renderCgpaRecords(),
  },
};
let listRequestId = 0;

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
function listRows(container, name) {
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
async function loadList(name) {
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

async function initializePage() {
  for (const id of ['historyList', 'termsCheckList', 'cgpaRecordsList']) loadingMarkup[id] = $(id).innerHTML;
  showView(location.hash.slice(1));
  showPane('termsPane');
  displayAdditionalSubjects();
  resetTermForm();
  try {
    await loadMe();
  } catch {}
  await Promise.all([loadList('terms'), loadList('cgpa')]);
}

document.addEventListener('DOMContentLoaded', () => {
  initializeEventListeners();
  initializePage();
});
