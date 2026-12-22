// What page view counts may contain (docs/security.md)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { filterEvent } = require('../public/analytics');

const SITE = 'https://gpa.example';
const view = url => ({ type: 'pageview', url: SITE + url });

test('nothing is sent when the browser asks not to be tracked', () => {
  assert.equal(filterEvent(view('/'), { globalPrivacyControl: true }), null);
  assert.equal(filterEvent(view('/'), { doNotTrack: '1' }), null);
});

test('query strings and hashes are dropped', () => {
  assert.deepEqual(filterEvent(view('/login?error=domain&x=secret#top'), {}), view('/login'));
  assert.deepEqual(filterEvent(view('/dashboard#history'), { doNotTrack: '0' }), view('/dashboard'));
  assert.deepEqual(filterEvent(view('/'), {}), view('/'));
});

test('an unknown address is counted as /404, not sent as typed', () => {
  assert.deepEqual(filterEvent(view('/reset/abc123token'), {}), view('/404'));
});

test('every page sets the filter before the analytics script, and says the theme is saved', () => {
  const dir = path.join(__dirname, '..', 'public');
  for (const page of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(dir, page), 'utf8');
    const filter = html.indexOf('<script src="/analytics.js"></script>');
    assert.ok(filter > 0 && filter < html.indexOf('/_vercel/insights/script.js'), page);
    assert.match(html.slice(html.indexOf('<footer')), /theme choice is saved in this browser/, page);
  }
});
