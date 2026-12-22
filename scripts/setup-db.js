// Creates or upgrades the tables (npm run db:setup); safe to run more than once
const fs = require('fs');
const path = require('path');
const pool = require('../db/db');

// Table and column names below are constants from this file, never user input
async function columnInfo(table, column) {
  const [rows] = await pool.query(
    `SELECT NUMERIC_PRECISION AS numericPrecision, NUMERIC_SCALE AS numericScale
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return rows[0] || null;
}

async function ensureColumn(table, column, definition) {
  if (await columnInfo(table, column)) return false;
  await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  console.log(`OK   ALTER TABLE ${table} ADD COLUMN ${column}`);
  return true;
}

async function ensureDecimal(table, column, precision, scale) {
  const info = await columnInfo(table, column);
  if (!info || Number(info.numericPrecision) >= precision) return;
  await pool.query(`ALTER TABLE ${table} MODIFY COLUMN ${column} DECIMAL(${precision},${scale}) NOT NULL`);
  console.log(`OK   ALTER TABLE ${table} MODIFY COLUMN ${column} DECIMAL(${precision},${scale})`);
}

async function ensureIndex(table, name, columns) {
  const [rows] = await pool.query(
    'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
    [table, name]
  );
  if (rows.length) return;
  await pool.query(`ALTER TABLE ${table} ADD INDEX ${name} (${columns})`);
  console.log(`OK   ALTER TABLE ${table} ADD INDEX ${name}`);
}

async function main() {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');

  // The connection already points at the right database, so skip the local-only CREATE DATABASE / USE lines
  // Comments go first: one may contain a semicolon
  const statements = schema
    .replace(/^\s*--.*$/gm, '')
    .split(';')
    .map(s => s.trim())
    .filter(s => s && !/^(CREATE DATABASE|USE)\b/i.test(s));

  for (const sql of statements) {
    await pool.query(sql);
    console.log('OK  ', sql.split('\n')[0]);
  }

  // Add later columns to old tables; TiDB can't add a column and its unique index in one ALTER
  await ensureColumn('users', 'username', 'VARCHAR(30) NULL AFTER email');
  await ensureColumn('users', 'default_scale', "VARCHAR(40) NOT NULL DEFAULT 'msu-iit' AFTER password_hash");
  const statusDefinition = "ENUM('pending_setup', 'active') NOT NULL DEFAULT 'pending_setup' AFTER password_hash";
  if (await ensureColumn('users', 'status', statusDefinition)) {
    // Accounts that already finished setup have both; everyone else still has to
    await pool.query("UPDATE users SET status = 'active' WHERE username IS NOT NULL AND password_hash IS NOT NULL");
    console.log('OK   UPDATE users SET status = active for finished setups');
  }
  await ensureColumn('users', 'grades_consent_at', 'TIMESTAMP NULL DEFAULT NULL AFTER default_scale');
  await ensureColumn('users', 'grades_consent_version', 'VARCHAR(10) NULL AFTER grades_consent_at');
  await ensureColumn('gpa_records', 'scale_id', "VARCHAR(40) NOT NULL DEFAULT 'msu-iit' AFTER gpa");
  await ensureColumn('cgpa_records', 'scale_id', "VARCHAR(40) NOT NULL DEFAULT 'msu-iit' AFTER cgpa");
  // Percentage scales need GPAs up to 100.00000, which DECIMAL(6,5) can't hold
  await ensureDecimal('gpa_records', 'gpa', 8, 5);
  await ensureDecimal('cgpa_records', 'cgpa', 8, 5);

  const [indexes] = await pool.query(
    "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'username' AND NON_UNIQUE = 0"
  );
  if (!indexes.length) {
    await pool.query('ALTER TABLE users ADD UNIQUE INDEX username (username)');
    console.log('OK   ALTER TABLE users ADD UNIQUE INDEX username');
  }
  // Lists read one user's rows newest first; the session store deletes expired rows on a timer
  await ensureIndex('gpa_records', 'idx_gpa_user_created', 'user_id, created_at, id');
  await ensureIndex('cgpa_records', 'idx_cgpa_user_created', 'user_id, created_at, id');
  await ensureIndex('sessions', 'idx_sessions_expires', 'expires');
  console.log('Database is ready.');
}

main()
  .catch(err => {
    console.error('Database setup failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
