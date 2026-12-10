// Saved CGPA tab: the list of saved cumulative GPAs, each with its own delete
import { $, escapeHtml, icons, toast, confirmAction, toneClass, formatGpa, scaleOf, api } from './shared.js';
import { listRows, loadList } from './lists.js';

export function renderCgpaRecords() {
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
