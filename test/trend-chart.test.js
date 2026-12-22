// The History chart's SVG: better grades sit higher whatever the scale's direction
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTranscript } = require('../public/transcript');
const { trendChartSvg } = require('../public/trend-chart');

const term = (id, scaleId, grade, termName = `Term ${id}`) => ({
  id,
  termName,
  scaleId,
  createdAt: `2026-0${id}-01T00:00:00Z`,
  courses: [{ name: 'Course', units: 3, grade }],
});
const dotHeights = svg => [...svg.matchAll(/<circle[^>]* cy="([\d.]+)"/g)].map(m => Number(m[1]));

test('lower-is-better scales draw the better term higher', () => {
  const [group] = buildTranscript([term(1, 'msu-iit', '1.00'), term(2, 'msu-iit', '2.00')]);
  const [first, second] = dotHeights(trendChartSvg(group, 600));
  assert.ok(first < second);
});

test('higher-is-better scales draw the better term higher', () => {
  const [group] = buildTranscript([term(1, 'us-4pt', 'A'), term(2, 'us-4pt', 'C')]);
  const [first, second] = dotHeights(trendChartSvg(group, 600));
  assert.ok(first < second);
});

test('terms with no graded units are left out and names are escaped', () => {
  const [group] = buildTranscript([
    term(1, 'msu-iit', '1.00', '<b>1st</b>'),
    term(2, 'msu-iit', 'INC'),
    term(3, 'msu-iit', '1.50'),
  ]);
  const svg = trendChartSvg(group, 600);
  assert.equal(dotHeights(svg).length, 2);
  assert.ok(svg.includes('&lt;b&gt;1st&lt;/b&gt;'));
  assert.ok(!svg.includes('<b>'));
});

test('tables for screen readers are hidden by a wrapper, since a table ignores the 1px width', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app', 'history.js'), 'utf8');
  assert.match(source, /<div class="sr-only"><table>/);
  assert.doesNotMatch(source, /<table class="sr-only"/);
});
