// The average needed next term to reach a target CGPA
const test = require('node:test');
const assert = require('node:assert/strict');
const Scales = require('../public/grading-scales');
const { gradeBounds, requiredAverage } = require('../public/target-gpa');

const msu = Scales.getScale('msu-iit');
const us = Scales.getScale('us-4pt');
const percent = Scales.getScale('ph-percent');

// A 1.50 CGPA over 20 units on MSU-IIT, a 3.0 over 20 units on the US scale
const msuRecord = { points: 30, units: 20 };
const usRecord = { points: 60, units: 20 };

test('grade bounds follow the scale direction and skip uncounted marks', () => {
  assert.deepEqual(gradeBounds(msu), { best: 1, worst: 5 });
  assert.deepEqual(gradeBounds(us), { best: 4, worst: 0 });
  assert.deepEqual(gradeBounds(percent), { best: 100, worst: 0 });
});

test('lower-is-better: the average needed to reach the target', () => {
  assert.deepEqual(requiredAverage(msu, { ...msuRecord, target: 1.45, nextUnits: 20 }), {
    kind: 'needs',
    average: 1.4,
  });
});

test('lower-is-better rounds down, so the shown average still reaches the target', () => {
  const result = requiredAverage(msu, { ...msuRecord, target: 1.45, nextUnits: 21 });
  assert.deepEqual(result, { kind: 'needs', average: 1.4 });
  assert.ok((30 + result.average * 21) / 41 <= 1.45);
});

test('higher-is-better rounds up', () => {
  assert.deepEqual(requiredAverage(us, { ...usRecord, target: 3.2, nextUnits: 15 }), { kind: 'needs', average: 3.47 });
});

test('the best grade exactly is still reachable', () => {
  assert.deepEqual(requiredAverage(us, { ...usRecord, target: 3.5, nextUnits: 20 }), { kind: 'needs', average: 4 });
});

test('a target past the best grade is unreachable', () => {
  assert.equal(requiredAverage(msu, { ...msuRecord, target: 1.2, nextUnits: 10 }).kind, 'unreachable');
  assert.equal(requiredAverage(us, { ...usRecord, target: 3.6, nextUnits: 20 }).kind, 'unreachable');
});

test('a target the worst grade still meets is secured', () => {
  assert.equal(requiredAverage(msu, { ...msuRecord, target: 3, nextUnits: 10 }).kind, 'secured');
  assert.equal(requiredAverage(us, { ...usRecord, target: 1, nextUnits: 10 }).kind, 'secured');
});

test('unusable inputs return null', () => {
  assert.equal(requiredAverage(msu, { ...msuRecord, target: 1.45, nextUnits: 0 }), null);
  assert.equal(requiredAverage(msu, { ...msuRecord, target: Number.NaN, nextUnits: 10 }), null);
  assert.equal(requiredAverage(msu, { ...msuRecord, target: 0.5, nextUnits: 10 }), null);
  assert.equal(requiredAverage(percent, { points: 1800, units: 20, target: 101, nextUnits: 10 }), null);
});

test('only the 1–5 scales carry Latin honors cut-offs', () => {
  assert.deepEqual(
    msu.honors.map(h => h.limit),
    [1.2, 1.45, 1.75]
  );
  assert.ok(Scales.getScale('ph-1to5').honors);
  assert.equal(us.honors, undefined);
});
