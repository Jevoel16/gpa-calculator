// History view: the grading-scale panel, the trend chart, saved term cards and transcript export
import {
  $,
  Scales,
  account,
  escapeHtml,
  icons,
  toast,
  confirmAction,
  gradeChipClass,
  toneClass,
  standing,
  formatGpa,
  scaleOf,
  termGpa,
  scaleOptionsHtml,
  api,
} from './shared.js';
import { goTo } from './nav.js';
import { listRows, listItems, listFailed, loadList } from './lists.js';
import { loadTermData, clearIfEditing } from './term.js';

const Transcript = window.Transcript;
let trendTranscript = []; // the chart's data, redrawn on resize and scale change
let trendWidth = 0; // width the chart was last drawn at; 0 while it still needs drawing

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

export function showHistoryScale(id) {
  $('historyScale').innerHTML = scaleOptionsHtml(id);
  renderScalePanel(Scales.getScale(id));
}

export function renderHistory() {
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
    const gpa = termGpa(r);
    // Credited units, as in the transcript: INC and DROP earn none
    const units = Scales.sumCourses(r.courses, scale).creditedUnits;
    const card = document.createElement('article');
    card.className = 'card term-card';
    card.innerHTML = `
      <div class="term-card-top">
        <div>
          <h3>${escapeHtml(r.termName)}</h3>
          <div class="date">${escapeHtml(new Date(r.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))}</div>
        </div>
        <span class="${gradeChipClass(gpa, scale)}">${escapeHtml(standing(gpa, scale) || 'No GPA')}</span>
      </div>
      <div class="gpa-pill${toneClass(gpa, scale)}">${formatGpa(gpa, scale)}</div>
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
  $('trendCard').classList.toggle('hidden', listFailed('terms') || (history !== null && !history.length));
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
  // The wrapper is what gets hidden: a table ignores .sr-only's 1px width and would widen the page on phones
  chart.innerHTML =
    window.TrendChart.trendChartSvg(group, width) +
    `<div class="sr-only"><table><caption>GPA by term, oldest first</caption><thead><tr><th>Term</th><th>Term GPA</th><th>CGPA so far</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function savedTerms() {
  return Transcript.buildTranscript(listItems('terms') || []);
}

function downloadCsv() {
  // The byte order mark makes Excel read the file as UTF-8, so en dashes in term names survive
  const blob = new Blob(['﻿', Transcript.transcriptCsv(savedTerms())], { type: 'text/csv;charset=utf-8' });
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
    <p>${escapeHtml(account.name)} · Printed ${escapeHtml(printed)}</p>
    ${groups.join('')}
    <p class="print-note">Made with GPA Calculator (${escapeHtml(location.host)}). Not an official school record.</p>`;
  document.body.classList.add('printing');
  window.addEventListener('afterprint', () => document.body.classList.remove('printing'), { once: true });
  window.print();
}

async function deleteRecord(id) {
  try {
    await api(`/api/gpa/${id}`, { method: 'DELETE' });
    clearIfEditing(id);
    await loadList('terms');
    toast('Record deleted');
  } catch (err) {
    toast('Failed to delete record: ' + err.message, 'error');
  }
}

export function initHistory() {
  showHistoryScale(account.defaultScaleId);
  $('historyScale').addEventListener('change', e => {
    renderScalePanel(Scales.getScale(e.target.value));
    drawTrend();
  });
  $('exportCsvBtn').addEventListener('click', downloadCsv);
  $('printBtn').addEventListener('click', printTranscript);
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width && Math.round(width) !== Math.round(trendWidth)) drawTrend();
  }).observe($('trendChart'));
}
