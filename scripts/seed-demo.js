// Creates or resets the local demo account used for README screenshots (npm run db:seed-demo)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pool = require('../db/db');
const { hashPassword } = require('../lib/password');
const Gpa = require('../services/gpa');
const { agreeToGrades } = require('../services/users');
const { CONSENT_VERSION } = require('../lib/grades-consent');

// The only database this script will write to; never the owner's gpa_app or the deployed one
const DEMO_DATABASE = 'gpa_app_dev';
const DEMO_USERNAME = 'demo';
const DEMO_EMAIL = 'demo@example.com';
const CREDENTIALS_FILE = path.join(__dirname, '..', '.claude', 'demo-account.txt');

const course = (code, name, units, grade) => ({ code, name, units, grade });

// Fixed sample terms, oldest first, so every reseed gives the same screenshots
const DEMO_TERMS = [
  {
    termName: '1st Sem AY 2024-2025',
    createdAt: '2024-08-20 09:00:00',
    courses: [
      course('CCC100', 'Fundamentals of Computing', 3, '1.75'),
      course('CCC101', 'Computer Programming 1', 3, '2.00'),
      course('MAT051', 'Analytic Geometry', 3, '2.25'),
      course('ENG101', 'Purposive Communication', 3, '1.50'),
      course('NSTP001', 'National Service Training Program 1', 3, 'P'),
    ],
  },
  {
    termName: '2nd Sem AY 2024-2025',
    createdAt: '2025-01-20 09:00:00',
    courses: [
      course('CCC102', 'Computer Programming 2', 3, '1.75'),
      course('CSC112', 'Discrete Structures 1', 3, '2.00'),
      course('MAT060', 'Calculus 1', 4, '2.50'),
      course('HIS101', 'Readings in Philippine History', 3, '1.50'),
      course('NSTP002', 'National Service Training Program 2', 3, 'P'),
    ],
  },
  {
    termName: '1st Sem AY 2025-2026',
    createdAt: '2025-08-18 09:00:00',
    courses: [
      course('CCC121', 'Data Structures and Algorithms', 3, '1.50'),
      course('CSC124', 'Discrete Structures 2', 3, '1.75'),
      course('MAT071', 'Calculus 2', 4, '2.00'),
      course('STS101', 'Science, Technology and Society', 3, '1.25'),
      course('PE003', 'Individual and Dual Sports', 2, '1.25'),
    ],
  },
  {
    termName: '2nd Sem AY 2025-2026',
    createdAt: '2026-01-19 09:00:00',
    courses: [
      course('CCC151', 'Information Management', 3, '1.25'),
      course('CSC145', 'Design and Analysis of Algorithms', 3, '1.50'),
      course('CSC151', 'Computer Organization', 3, '1.75'),
      course('STT101', 'Probability and Statistics', 3, '1.50'),
      course('ETH101', 'Ethics', 3, '1.25'),
    ],
  },
  {
    termName: '1st Sem AY 2026-2027',
    createdAt: '2026-08-17 09:00:00',
    courses: [
      course('CSC171', 'Operating Systems', 3, '1.25'),
      course('CSC173', 'Software Engineering 1', 3, '1.00'),
      course('CSC175', 'Automata and Formal Languages', 3, '1.50'),
      course('CCC181', 'Application Development', 3, '1.25'),
      course('CSC177', 'Networks and Communications', 3, '1.50'),
    ],
  },
];

// Saved from the first four terms, so the Saved CGPA tab isn't empty either
const DEMO_CGPA = { recordName: 'Through 2nd year', termCount: 4 };

function isDemoDatabase(name) {
  return name === DEMO_DATABASE;
}

// Reuses the demo row if it exists, so its id (and any screenshots' URLs) stay the same
async function upsertDemoUser(passwordHash) {
  const [rows] = await pool.query('SELECT id FROM users WHERE username = ?', [DEMO_USERNAME]);
  if (rows.length) {
    const id = rows[0].id;
    await pool.query("UPDATE users SET password_hash = ?, status = 'active', default_scale = 'msu-iit' WHERE id = ?", [
      passwordHash,
      id,
    ]);
    return id;
  }
  const [result] = await pool.query(
    "INSERT INTO users (name, email, username, password_hash, status, default_scale) VALUES (?, ?, ?, ?, 'active', 'msu-iit')",
    ['Demo Student', DEMO_EMAIL, DEMO_USERNAME, passwordHash]
  );
  return result.insertId;
}

async function main() {
  const [[{ db }]] = await pool.query('SELECT DATABASE() AS db');
  if (!isDemoDatabase(db)) {
    throw new Error(
      `Connected to "${db}", not ${DEMO_DATABASE}. Run it with DB_NAME=${DEMO_DATABASE} (see docs/setup.md).`
    );
  }

  const password = crypto.randomBytes(12).toString('base64url');
  const userId = await upsertDemoUser(await hashPassword(password));

  await agreeToGrades(userId, CONSENT_VERSION);

  await pool.query('DELETE FROM cgpa_records WHERE user_id = ?', [userId]);
  await pool.query('DELETE FROM gpa_records WHERE user_id = ?', [userId]);

  const termIds = [];
  for (const term of DEMO_TERMS) {
    const courses = Gpa.sanitizeCourses(term.courses);
    const [result] = await pool.query(
      "INSERT INTO gpa_records (user_id, term_name, courses_json, gpa, scale_id, created_at) VALUES (?, ?, ?, ?, 'msu-iit', ?)",
      [userId, term.termName, JSON.stringify(courses), Gpa.computeGpa(courses), term.createdAt]
    );
    termIds.push(result.insertId);
  }
  await Gpa.saveCgpa(userId, {
    recordName: DEMO_CGPA.recordName,
    scaleId: 'msu-iit',
    termIds: termIds.slice(0, DEMO_CGPA.termCount),
  });

  // Git-ignored with the rest of .claude/; the password changes on every reseed
  fs.mkdirSync(path.dirname(CREDENTIALS_FILE), { recursive: true });
  fs.writeFileSync(
    CREDENTIALS_FILE,
    `Demo account in ${DEMO_DATABASE} (README screenshots only)\nusername: ${DEMO_USERNAME}\npassword: ${password}\n`
  );

  console.log(`Demo account ready in ${DEMO_DATABASE}: ${DEMO_TERMS.length} terms and 1 saved CGPA.`);
  console.log(`Sign-in details written to ${path.relative(process.cwd(), CREDENTIALS_FILE)}.`);
}

if (require.main === module) {
  main()
    .catch(err => {
      console.error('Demo seed failed:', err.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = { DEMO_TERMS, DEMO_DATABASE, isDemoDatabase };
