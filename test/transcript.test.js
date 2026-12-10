// Saved terms as a transcript: order, groups per grading system, running CGPA and the CSV
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTranscript, transcriptCsv } = require('../public/transcript');

const course = (name, units, grade, code) => ({ name, units, grade, ...(code ? { code } : {}) });
const terms = [
  {
    id: 3,
    termName: '2nd Sem',
    scaleId: 'msu-iit',
    createdAt: '2026-05-01T00:00:00Z',
    courses: [course('Physics', 3, '2.00')],
  },
  {
    id: 1,
    termName: '1st Sem',
    scaleId: 'msu-iit',
    createdAt: '2025-12-01T00:00:00Z',
    courses: [course('Calculus', 3, '1.00', 'MAT101'), course('PE', 2, 'P')],
  },
  {
    id: 2,
    termName: 'Exchange',
    scaleId: 'us-4pt',
    createdAt: '2026-02-01T00:00:00Z',
    courses: [course('Art', 3, 'A')],
  },
  { id: 4, termName: 'Old', createdAt: '2026-06-01T00:00:00Z', courses: [course('Lab', 1, 'INC')] },
];

test('groups by grading system, oldest term first, with a running CGPA', () => {
  const [msu, us] = buildTranscript(terms);
  assert.equal(msu.scale.id, 'msu-iit');
  assert.deepEqual(
    msu.terms.map(t => [t.termName, t.gpa, t.cgpa]),
    [
      ['1st Sem', 1, 1],
      ['2nd Sem', 2, 1.5],
      ['Old', null, 1.5],
    ]
  );
  assert.equal(msu.cgpa, 1.5);
  assert.equal(msu.creditedUnits, 8);
  assert.equal(us.scale.id, 'us-4pt');
  assert.equal(us.cgpa, 4);
});

test('an empty history gives an empty transcript', () => {
  assert.deepEqual(buildTranscript([]), []);
});

test('CSV has one row per course with the term and running GPAs', () => {
  const lines = transcriptCsv(buildTranscript(terms)).trimEnd().split('\r\n');
  assert.equal(lines[0], '"Term","Grading system","Code","Course","Units","Grade","Term GPA","CGPA so far"');
  assert.equal(lines.length, 6);
  assert.equal(lines[1], '"1st Sem","MSU-IIT (1.00–5.00)","MAT101","Calculus","3","1.00","1.00000","1.00000"');
  assert.equal(lines[4], '"Old","MSU-IIT (1.00–5.00)","","Lab","1","INC","","1.50000"');
});

test('CSV escapes quotes and defuses formulas', () => {
  const evil = [
    {
      id: 1,
      termName: '=HYPERLINK("x")',
      scaleId: 'msu-iit',
      createdAt: '2026-01-01',
      courses: [course('A "B"', 3, '1.00')],
    },
  ];
  const row = transcriptCsv(buildTranscript(evil)).split('\r\n')[1];
  assert.ok(row.startsWith(`"'=HYPERLINK(""x"")"`));
  assert.ok(row.includes('"A ""B"""'));
});
