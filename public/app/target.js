// Target tab: the average next term needs to reach a CGPA or a Latin honors cut-off
import { $, escapeHtml, formatGpa, toneClass } from './shared.js';

const TargetGpa = window.TargetGpa;

// Returns { scale, shown }: the Cumulative view's grading system and the CGPA result on screen
let readBase;

// Honors presets exist only on scales that define them; every scale can take a custom target
export function renderTargetPresets(scale) {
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

export function renderTarget() {
  const box = $('targetResult');
  const { scale, shown } = readBase();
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

export function initTarget(getBase) {
  readBase = getBase;
  $('targetPreset').addEventListener('change', syncTargetPreset);
  $('targetCgpa').addEventListener('input', renderTarget);
  $('targetUnits').addEventListener('input', renderTarget);
}
