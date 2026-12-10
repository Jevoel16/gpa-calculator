const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const { DEMO_TERMS, isDemoDatabase } = require('../scripts/seed-demo');
const { sanitizeCourses } = require('../services/gpa');

test('the seed writes only to gpa_app_dev', () => {
  assert.equal(isDemoDatabase('gpa_app_dev'), true);
  for (const name of ['gpa_app', 'test', '', null, undefined, 'GPA_APP_DEV']) {
    assert.equal(isDemoDatabase(name), false, String(name));
  }
});

test('every demo term passes the same checks as a saved term', () => {
  for (const term of DEMO_TERMS) {
    const clean = sanitizeCourses(term.courses);
    assert.ok(clean, term.termName);
    assert.equal(clean.length, term.courses.length, term.termName);
  }
});

test('demo terms are in date order with unique names', () => {
  const dates = DEMO_TERMS.map(t => t.createdAt);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(new Set(DEMO_TERMS.map(t => t.termName)).size, DEMO_TERMS.length);
});
