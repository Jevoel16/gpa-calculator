// Password hashing with Node's built-in scrypt, stored as scrypt$<N>$<r>$<p>$<salt hex>$<hash base64>
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
// One of the settings OWASP lists; it needs 16 MB per hash, where others need up to 128 MB
const COST = Object.freeze({ N: 2 ** 14, r: 8, p: 5 });
// For hashes stored as scrypt$<salt>$<hash>, from before the cost was kept with them
const LEGACY_COST = Object.freeze({ N: 2 ** 14, r: 8, p: 1 });

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, KEY_LENGTH, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt, hash.toString('base64')].join('$');
}

// Returns { cost, salt, hash }, or null when the stored value is in neither format
function parseHash(stored) {
  const parts = String(stored || '').split('$');
  if (parts[0] !== 'scrypt' || parts.some(part => !part)) return null;
  if (parts.length === 3) return { cost: LEGACY_COST, salt: parts[1], hash: parts[2] };
  if (parts.length !== 6) return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  return { cost: { N, r, p }, salt: parts[4], hash: parts[5] };
}

async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const expected = Buffer.from(parsed.hash, 'base64');
  const hash = await scrypt(password, parsed.salt, expected.length, parsed.cost);
  return crypto.timingSafeEqual(hash, expected);
}

// True for a hash made with another cost than today's; it is replaced at the next sign-in
function needsRehash(stored) {
  const parsed = parseHash(stored);
  return parsed !== null && Object.keys(COST).some(key => parsed.cost[key] !== COST[key]);
}

module.exports = { hashPassword, verifyPassword, needsRehash };
