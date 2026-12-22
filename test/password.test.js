const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { hashPassword, verifyPassword, needsRehash } = require('../lib/password');

test('hashes from before the cost was stored still verify, and ask for a new hash', async () => {
  const old = `scrypt$abcd$${crypto.scryptSync('s3cret-pass', 'abcd', 64).toString('base64')}`;
  assert.equal(await verifyPassword('s3cret-pass', old), true);
  assert.equal(await verifyPassword('wrong-pass', old), false);
  assert.equal(needsRehash(old), true);
  assert.equal(needsRehash(await hashPassword('s3cret-pass')), false);
});

test('hashes with scrypt and a random salt', async () => {
  const a = await hashPassword('correct horse battery');
  const b = await hashPassword('correct horse battery');
  assert.match(a, /^scrypt\$16384\$8\$5\$[0-9a-f]{32}\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(a, b);
  assert.ok(!a.includes('correct horse'));
});

test('verifies the right password only', async () => {
  const hash = await hashPassword('s3cret-pass');
  assert.equal(await verifyPassword('s3cret-pass', hash), true);
  assert.equal(await verifyPassword('wrong-pass', hash), false);
});

test('rejects stored values that are not scrypt hashes', async () => {
  assert.equal(await verifyPassword('anything', null), false);
  assert.equal(await verifyPassword('anything', 'plaintext'), false);
  assert.equal(await verifyPassword('anything', 'bcrypt$abc$def'), false);
});
