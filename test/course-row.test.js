// Incomplete course rows must stop a save instead of vanishing from the GPA
const test = require('node:test');
const assert = require('node:assert/strict');
const Scales = require('../public/grading-scales');
const { problems, describe } = require('../public/course-row');

const msu = Scales.getScale('msu-iit');
const row = { code: '', name: 'Calculus', units: '3', grade: '5.00' };

test('a complete row and an untouched row have no problems', () => {
  assert.deepEqual(problems(row, msu), []);
  assert.deepEqual(problems({ code: '', name: '', units: '', grade: '' }, msu), []);
});

test('a started row lists every field it still needs', () => {
  assert.deepEqual(problems({ ...row, units: '' }, msu), ['units']);
  assert.deepEqual(problems({ ...row, units: '31' }, msu), ['units']);
  assert.deepEqual(problems({ ...row, units: '0' }, msu), ['units']);
  assert.deepEqual(problems({ ...row, grade: '4.00' }, msu), ['grade'], 'not on the MSU-IIT scale');
  assert.deepEqual(problems({ code: 'MAT060', name: '', units: '', grade: '' }, msu), ['name', 'units', 'grade']);
});

test('the message names the rows, grouped by what they need', () => {
  assert.equal(describe([[], ['units']]), 'Row 2 needs units from 0.25 to 30.');
  assert.equal(
    describe([['units'], [], ['units'], ['name', 'grade']]),
    'Rows 1 and 3 need units from 0.25 to 30. Row 4 needs a course name and a grade from the scale.'
  );
  assert.equal(describe([[], []]), '');
});
