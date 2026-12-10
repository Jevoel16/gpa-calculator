// The average needed next term to reach a target CGPA
(function (root) {
  // Best and worst counted grades; percentage-style scales use their range
  function gradeBounds(scale) {
    const points =
      scale.input === 'number'
        ? [scale.range.min, scale.range.max]
        : scale.grades.filter(g => g.points !== null).map(g => g.points);
    const lower = scale.better === 'lower';
    return {
      best: lower ? Math.min(...points) : Math.max(...points),
      worst: lower ? Math.max(...points) : Math.min(...points),
    };
  }

  // Rounds toward the stricter side, so hitting the shown average always reaches the target
  function roundStrict(value, lower) {
    const scaled = value * 100;
    return (lower ? Math.floor(scaled + 1e-9) : Math.ceil(scaled - 1e-9)) / 100;
  }

  // points/units: the current record's grade points and graded units. Returns null for unusable inputs.
  // kind: 'needs' (average to hit), 'unreachable' (better than the best grade), 'secured' (even the worst grade is enough)
  function requiredAverage(scale, { points, units, target, nextUnits }) {
    if (![points, units, target, nextUnits].every(Number.isFinite)) return null;
    if (units < 0 || nextUnits <= 0) return null;
    const { best, worst } = gradeBounds(scale);
    const lower = scale.better === 'lower';
    if (target < Math.min(best, worst) || target > Math.max(best, worst)) return null;

    const average = roundStrict((target * (units + nextUnits) - points) / nextUnits, lower);
    const betterThanBest = lower ? average < best : average > best;
    const worstIsEnough = lower ? average >= worst : average <= worst;
    if (betterThanBest) return { kind: 'unreachable', average };
    if (worstIsEnough) return { kind: 'secured', average };
    return { kind: 'needs', average };
  }

  const api = { gradeBounds, requiredAverage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TargetGpa = api;
})(typeof window !== 'undefined' ? window : globalThis);
