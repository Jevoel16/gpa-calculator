-- Run this in MySQL to set up the database
CREATE DATABASE IF NOT EXISTS gpa_app CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE gpa_app;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(191) NOT NULL UNIQUE,
  username VARCHAR(30) NULL UNIQUE,
  google_sub VARCHAR(64) NULL UNIQUE,
  github_id BIGINT UNSIGNED NULL UNIQUE,
  password_hash VARCHAR(191) NULL,
  -- Lifecycle in lib/account-status.js: active once a username and password are chosen
  status ENUM('pending_setup', 'active') NOT NULL DEFAULT 'pending_setup',
  -- Grading system preselected for new terms (an id from public/grading-scales.js)
  default_scale VARCHAR(40) NOT NULL DEFAULT 'msu-iit',
  -- When, and to which wording, the user agreed to storing grades (lib/grades-consent.js); NULL means not agreed
  grades_consent_at TIMESTAMP NULL DEFAULT NULL,
  grades_consent_version VARCHAR(10) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Session store table (created automatically by express-mysql-session, included for reference)
CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) NOT NULL PRIMARY KEY,
  expires INT(11) UNSIGNED NOT NULL,
  data MEDIUMTEXT,
  INDEX idx_sessions_expires (expires)
) ENGINE=InnoDB;

-- Failed sign-in and password-change attempts, shared by all server instances
-- (created automatically by lib/rate-limit.js, included for reference)
CREATE TABLE IF NOT EXISTS auth_attempts (
  attempt_key CHAR(64) NOT NULL PRIMARY KEY,
  count INT UNSIGNED NOT NULL,
  reset_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS gpa_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  term_name VARCHAR(100) NOT NULL,
  courses_json JSON NOT NULL,
  -- DECIMAL(8,5) fits percentage averages such as 92.45000
  gpa DECIMAL(8,5) NOT NULL,
  scale_id VARCHAR(40) NOT NULL DEFAULT 'msu-iit',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_gpa_user_created (user_id, created_at, id),
  CONSTRAINT fk_gpa_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cgpa_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  record_name VARCHAR(100) NOT NULL,
  cgpa_data JSON NOT NULL,
  cgpa DECIMAL(8,5) NOT NULL,
  scale_id VARCHAR(40) NOT NULL DEFAULT 'msu-iit',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cgpa_user_created (user_id, created_at, id),
  CONSTRAINT fk_cgpa_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;