// What a New Term course row still needs before it can be saved
(function (root) {
  const Scales = typeof module !== 'undefined' && module.exports ? require('./grading-scales') : root.GradingScales;

  const NEEDS = {
    name: 'a course name',
    units: `units from ${Scales.MIN_UNITS} to ${Scales.MAX_UNITS}`,
    grade: 'a grade from the scale',
  };

  const joinWords = words =>
    words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

  // Rows nobody typed in are skipped on save
  function isBlank(row) {
    return !row.code && !row.name && !row.units && !row.grade;
  }

  // The fields to fix, in the order they appear; every value is the text as typed
  function problems(row, scale) {
    if (isBlank(row)) return [];
    const fields = [];
    if (!row.name) fields.push('name');
    if (!Scales.isValidUnits(row.units)) fields.push('units');
    if (!Scales.normalizeGrade(scale, row.grade)) fields.push('grade');
    return fields;
  }

  // "Rows 1 and 3 need units from 0.25 to 30." with one sentence per kind of problem
  function describe(problemsByRow) {
    const groups = new Map();
    problemsByRow.forEach((fields, i) => {
      if (!fields.length) return;
      const needs = joinWords(fields.map(f => NEEDS[f]));
      groups.set(needs, [...(groups.get(needs) || []), i + 1]);
    });
    return [...groups]
      .map(([needs, rows]) =>
        rows.length > 1 ? `Rows ${joinWords(rows)} need ${needs}.` : `Row ${rows[0]} needs ${needs}.`
      )
      .join(' ');
  }

  const api = { isBlank, problems, describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CourseRow = api;
})(typeof window !== 'undefined' ? window : globalThis);
