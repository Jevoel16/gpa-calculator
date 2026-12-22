// Cumulative view: picking saved terms, extra subjects, the CGPA calculation and saving it
import {
  $,
  Scales,
  account,
  escapeHtml,
  icons,
  toast,
  formatGpa,
  scaleOf,
  termGpa,
  scaleOptionsHtml,
  gradeControlHtml,
  api,
} from './shared.js';
import { listRows, loadList } from './lists.js';
import { ensureConsent } from './consent.js';
import { initTarget, renderTarget, renderTargetPresets } from './target.js';

const Cumulative = window.CumulativeState;
const Calc = Cumulative.Status;

let cumulativeScaleId = null; // scale picked in this view; null until history loads
let additionalSubjects = [];
let cumulative = Cumulative.initial; // changed only by dispatchCumulative()
let cumulativeDone = Promise.resolve(); // settles when the latest calculation does
let cumulativeRequestId = 0;

const paneHints = {
  termsPane: 'Choose which terms to include.',
  subjectsPane: "Add subjects that aren't part of a saved term.",
  cgpaPane: '',
  targetPane: 'Measured from the terms and subjects you picked.',
};

function cumulativeScale() {
  return Scales.getScale(cumulativeScaleId) || Scales.getScale(account.defaultScaleId);
}

// A CGPA only averages terms on one grading system, so the list shows that system's terms
function setCumulativeScale(id) {
  const previousScale = cumulativeScale();
  cumulativeScaleId = (Scales.getScale(id) || Scales.getScale(account.defaultScaleId)).id;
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

export function updateCumulativeTermsList() {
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
    const usesDefault = history.some(r => scaleOf(r).id === account.defaultScaleId);
    setCumulativeScale(usesDefault ? account.defaultScaleId : scaleOf(history[0]).id);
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
        <span class="term-pick-meta">GPA ${formatGpa(termGpa(record), scale)} · ${record.courses.length} courses</span>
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
  const units = unitsInput.value.trim();
  const grade = gradeInput.value.trim();

  if (!name) return toast('Subject name is required', 'error');
  if (!Scales.isValidUnits(units)) return toast(`Enter units from ${Scales.MIN_UNITS} to ${Scales.MAX_UNITS}`, 'error');
  if (!grade) return toast('Grade is required', 'error');
  if (!Scales.normalizeGrade(cumulativeScale(), grade))
    return toast(`Enter a grade on ${cumulativeScale().name}`, 'error');

  additionalSubjects.push({ name, units: Number(units), grade: Scales.normalizeGrade(cumulativeScale(), grade) });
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
        const cgpa = shown.gpaUnits > 0 ? shown.cumulativeGpa : null;
        setCumulativeValues(shown.totalUnits, Number(shown.totalGradePoints.toFixed(2)), formatGpa(cgpa, scale));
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

async function saveCgpa() {
  const recordName = $('cgpaRecordName').value.trim();
  if (!recordName) return toast('Record name is required', 'error');
  if (!(await ensureConsent())) return;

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

export function initCumulative() {
  initTarget(() => ({ scale: cumulativeScale(), shown: Cumulative.shownResult(cumulative) }));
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
  $('additionalSubjectGrade').outerHTML = gradeControlHtml(
    '',
    cumulativeScale(),
    'id="additionalSubjectGrade" aria-label="Grade"'
  );
  $('cumulativeScale').innerHTML = scaleOptionsHtml(cumulativeScale().id);
  $('cumulativeScale').addEventListener('change', e => setCumulativeScale(e.target.value));
  renderTargetPresets(cumulativeScale());
  $('addSubjectBtn').addEventListener('click', addAdditionalSubject);
  $('additionalSubjectName').addEventListener('keydown', e => {
    if (e.key === 'Enter') addAdditionalSubject();
  });
  $('saveCgpaBtn').addEventListener('click', saveCgpa);
  showPane('termsPane');
  displayAdditionalSubjects();
}
