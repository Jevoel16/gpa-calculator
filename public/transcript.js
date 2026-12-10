// Saved terms as a transcript: oldest first, grouped by grading system, with a running CGPA per term
(function (root) {
  const Scales = typeof module !== 'undefined' && module.exports ? require('./grading-scales') : root.GradingScales;

  // Records saved before per-term scales have no scaleId and are on the original scale
  const scaleOf = term => Scales.getScale(term.scaleId) || Scales.getScale(Scales.DEFAULT_SCALE_ID);

  function byDate(a, b) {
    return new Date(a.createdAt) - new Date(b.createdAt) || a.id - b.id;
  }

  // A CGPA only adds up terms on one system, so each system gets its own group and running total
  function buildTranscript(terms) {
    const groups = new Map();
    for (const term of [...terms].sort(byDate)) {
      const scale = scaleOf(term);
      if (!groups.has(scale.id)) groups.set(scale.id, { scale, terms: [], points: 0, gpaUnits: 0, creditedUnits: 0 });
      const group = groups.get(scale.id);
      const sum = Scales.sumCourses(term.courses, scale);
      group.points += sum.gradePointsTotal;
      group.gpaUnits += sum.units;
      group.creditedUnits += sum.creditedUnits;
      group.terms.push({
        id: term.id,
        termName: term.termName,
        createdAt: term.createdAt,
        courses: term.courses,
        creditedUnits: sum.creditedUnits,
        // null when nothing in the term is graded, e.g. all INC or P
        gpa: sum.units > 0 ? Number((sum.gradePointsTotal / sum.units).toFixed(5)) : null,
        cgpa: group.gpaUnits > 0 ? Number((group.points / group.gpaUnits).toFixed(5)) : null,
      });
    }
    return [...groups.values()].map(g => ({
      scale: g.scale,
      terms: g.terms,
      creditedUnits: g.creditedUnits,
      gpaUnits: g.gpaUnits,
      cgpa: g.gpaUnits > 0 ? Number((g.points / g.gpaUnits).toFixed(5)) : null,
    }));
  }

  // Quotes every field; a leading = + - @ is defused so a spreadsheet never runs a course name as a formula
  function csvField(value) {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  // One row per course, so the file sorts and filters cleanly in a spreadsheet
  function transcriptCsv(transcript) {
    const rows = [['Term', 'Grading system', 'Code', 'Course', 'Units', 'Grade', 'Term GPA', 'CGPA so far']];
    for (const group of transcript) {
      const format = gpa => (gpa === null ? '' : Scales.formatGpa(group.scale, gpa));
      for (const term of group.terms) {
        for (const c of term.courses) {
          rows.push([
            term.termName,
            group.scale.name,
            c.code || '',
            c.name,
            c.units ?? c.credits,
            c.grade,
            format(term.gpa),
            format(term.cgpa),
          ]);
        }
      }
    }
    return rows.map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
  }

  const api = { buildTranscript, transcriptCsv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Transcript = api;
})(typeof window !== 'undefined' ? window : globalThis);
