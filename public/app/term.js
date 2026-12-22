// New Term view: the course rows, live GPA, MyIIT paste and saving or updating a term
import {
  $,
  Scales,
  account,
  escapeHtml,
  icons,
  toast,
  formatGpa,
  standing,
  scaleOf,
  termGpa,
  scaleOptionsHtml,
  gradeControlHtml,
  api,
} from './shared.js';
import { goTo } from './nav.js';
import { loadList } from './lists.js';
import { ensureConsent } from './consent.js';

const TermForm = window.TermFormState;
const CourseRow = window.CourseRow;
const FormMode = TermForm.Status;
const MYIIT_SCALE_ID = 'msu-iit';

let termScale = Scales.getScale(account.defaultScaleId); // scale of the term in the form
let termForm = TermForm.initial; // changed only by dispatchTermForm()

// Typed grades are flagged as soon as they aren't on the scale; other fields just clear their flag
function bindCourseField(el) {
  el.addEventListener('input', () => {
    const typedGrade = el.classList.contains('course-grade') && el.tagName === 'INPUT' && el.value.trim();
    if (typedGrade && !Scales.normalizeGrade(termScale, el.value)) el.setAttribute('aria-invalid', 'true');
    else clearFlag(el);
    updateTermSummary();
  });
}

// Points the field at the error text, only while it is wrong, so screen readers read them together
function flag(el) {
  el.setAttribute('aria-invalid', 'true');
  el.setAttribute('aria-describedby', 'termError');
}

function clearFlag(el) {
  el.removeAttribute('aria-invalid');
  el.removeAttribute('aria-describedby');
  if (!document.querySelector('#newTermSection [aria-describedby="termError"]')) $('termError').textContent = '';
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
    <td>${gradeControlHtml(values.grade, termScale)}</td>
    <td><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove course" title="Remove">${icons.trash}</button></td>
  `;
  tr.querySelector('button').addEventListener('click', () => {
    tr.remove();
    renumberRows();
    // The row numbers in the message may be off now; the next save writes a new one
    $('termError').textContent = '';
    updateTermSummary();
  });
  tr.querySelectorAll('input, select').forEach(bindCourseField);
  tbody.appendChild(tr);
  renumberRows();
  updateTermSummary();
  return tr;
}

// Every row as typed, with the fields it still needs
function readRows() {
  return Array.from(document.querySelectorAll('#coursesBody tr'), tr => {
    const value = field => tr.querySelector(`.course-${field}`).value.trim();
    const values = { code: value('code'), name: value('name'), units: value('units'), grade: value('grade') };
    return { tr, values, problems: CourseRow.problems(values, termScale) };
  });
}

// The complete rows, ready to count and save
function readCourses() {
  return readRows()
    .filter(r => !r.problems.length && !CourseRow.isBlank(r.values))
    .map(r => ({ ...r.values, units: Number(r.values.units) }));
}

// Says what is missing and focuses the first field to fix; returns false when the term can't be saved yet
function checkForm() {
  document.querySelectorAll('#newTermSection [aria-invalid]').forEach(clearFlag);
  const rows = readRows();
  const wrong = rows.flatMap(r => r.problems.map(field => r.tr.querySelector(`.course-${field}`)));
  const messages = [CourseRow.describe(rows.map(r => r.problems))];
  if (rows.every(r => CourseRow.isBlank(r.values))) messages.unshift('Add at least one course.');
  if (!$('termName').value.trim()) {
    messages.unshift('Add a term name.');
    wrong.unshift($('termName'));
  }
  const text = messages.filter(Boolean).join(' ');
  $('termError').textContent = text;
  wrong.forEach(flag);
  if (wrong.length) wrong[0].focus();
  return !text;
}

function updateTermSummary() {
  const courses = readCourses();
  const gpa = Scales.computeGpa(courses, termScale);
  const sum = Scales.sumCourses(courses, termScale);
  const units = sum.creditedUnits;
  // On higher-is-better scales an all-failing term really is 0, so "no GPA" means no graded units
  const hasGpa = sum.units > 0;
  $('termGpaDisplay').textContent = formatGpa(hasGpa ? gpa : null, termScale);
  $('termGpaSub').textContent = hasGpa ? standing(gpa, termScale) : 'Add courses to compute';
  $('termUnitsDisplay').textContent = units;
  $('termCoursesDisplay').textContent = courses.length;
}

// Switching scales rebuilds each grade picker; grades the new scale doesn't have are cleared and flagged
function setTermScale(id) {
  const from = termScale;
  termScale = Scales.getScale(id) || Scales.getScale(account.defaultScaleId);
  $('termScale').innerHTML = scaleOptionsHtml(termScale.id);
  let cleared = 0;
  for (const control of document.querySelectorAll('#coursesBody .course-grade')) {
    const previous = control.value.trim();
    const cell = control.parentElement;
    cell.innerHTML = gradeControlHtml(Scales.carryGrade(from, termScale, previous) || '', termScale);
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

export function resetTermForm() {
  $('termName').value = '';
  clearFlag($('termName'));
  $('termError').textContent = '';
  $('coursesBody').innerHTML = '';
  dispatchTermForm({ type: 'cleared' });
  setTermScale(account.defaultScaleId);
  addRow();
  addRow();
  addRow();
}

// A fresh form follows the account default; one the user already started is left alone
export function followDefaultScale() {
  if (termForm.status !== FormMode.EDITING && !readCourses().length && !$('termName').value.trim())
    setTermScale(account.defaultScaleId);
}

// Deleting the term being edited clears the form
export function clearIfEditing(recordId) {
  if (TermForm.isEditing(termForm, recordId)) resetTermForm();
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

export function loadTermData(record, { edit = false } = {}) {
  $('termName').value = record.termName;
  clearFlag($('termName'));
  $('termError').textContent = '';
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
  if (!checkForm() || !(await ensureConsent())) return;
  const termName = $('termName').value.trim();
  const courses = readCourses();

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
    toast(`${editing ? 'Updated' : 'Saved'} “${saved.termName}” · GPA ${formatGpa(termGpa(saved), termScale)}`);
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
    markMissing([row]);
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
  $('termError').textContent = '';
  const missing = markMissing(rows);
  if (missing.length) missing[0].focus();
  toast(
    `Pasted ${courses.length} course${courses.length === 1 ? '' : 's'} from MyIIT.` +
      note +
      (missing.length ? ' Fill in the highlighted fields to compute your GPA.' : '') +
      (moreTerms ? ' Only the first term was used.' : '')
  );
}

function fillRow(row, course) {
  row.querySelector('.course-code').value = course.code;
  row.querySelector('.course-name').value = course.name;
  if (course.units) row.querySelector('.course-units').value = course.units;
  if (course.grade) row.querySelector('.course-grade').value = Scales.normalizeGrade(termScale, course.grade) || '';
}

// A MyIIT copy has no units, and may have a grade this scale doesn't; both are flagged until filled in
function markMissing(rows) {
  const missing = rows
    .flatMap(row => [row.querySelector('.course-units'), row.querySelector('.course-grade')])
    .filter(field => !field.value);
  missing.forEach(field => field.setAttribute('aria-invalid', 'true'));
  return missing;
}

export function initTerm() {
  $('termName').addEventListener('input', () => clearFlag($('termName')));
  $('termScale').addEventListener('change', changeTermScale);
  $('addRowBtn').addEventListener('click', () => {
    addRow();
    document.querySelector('#coursesBody tr:last-child .course-name').focus();
  });
  $('clearBtn').addEventListener('click', resetTermForm);
  $('saveBtn').addEventListener('click', saveTerm);
  $('newTermSection').addEventListener('paste', handleTermPaste);
}
