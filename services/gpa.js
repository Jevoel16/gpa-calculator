// Terms and cumulative GPAs: validation, GPA maths and the queries, all scoped to one user
const pool = require('../db/db');
const { toPage } = require('../lib/page');
const scales = require('../public/grading-scales');
const { resolveScale, scaleForRequest } = require('../lib/scales');

const MAX_NAME_LENGTH = 100; // matches the VARCHAR(100) name columns
const MAX_CODE_LENGTH = 20;
const MAX_COURSES = 100;

// Thrown for requests the service refuses; routes answer with its status and message
class GpaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isValidName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_NAME_LENGTH;
}

// Returns a clean copy of the courses, or null when any course is malformed
function sanitizeCourses(courses, scale = defaultScale()) {
  if (!Array.isArray(courses) || courses.length === 0 || courses.length > MAX_COURSES) return null;
  const clean = [];
  for (const c of courses) {
    if (!c || typeof c !== 'object' || !isValidName(c.name)) return null;
    const rawUnits = c.units ?? c.credits;
    if (!scales.isValidUnits(rawUnits)) return null;
    const units = Number(rawUnits);
    const grade = scales.normalizeGrade(scale, c.grade);
    if (!grade) return null;
    // Course code is optional (e.g. "CCC100" from a MyIIT paste); stored only when given
    const code = c.code == null ? '' : c.code;
    if (typeof code !== 'string' || code.trim().length > MAX_CODE_LENGTH) return null;
    const course = { name: c.name.trim(), units, grade };
    if (code.trim()) course.code = code.trim();
    clean.push(course);
  }
  return clean;
}

// Helpers and the import script fall back to the app default; the term functions always pass the term's own scale
const defaultScale = () => scales.getScale(scales.DEFAULT_SCALE_ID);
const sumCourses = (courses, scale = defaultScale()) => scales.sumCourses(courses, scale);
const computeGpa = (courses, scale = defaultScale()) => scales.computeGpa(courses, scale);

function parseCourses(value) {
  try {
    const courses = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(courses) ? courses : [];
  } catch {
    return [];
  }
}

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function checkName(value, label) {
  if (!isValidName(value)) throw new GpaError(400, `${label} is required (max ${MAX_NAME_LENGTH} characters)`);
  return value.trim();
}

function checkCourses(courses, scale) {
  const clean = sanitizeCourses(courses, scale);
  if (!clean) throw new GpaError(400, `Each course needs a name, valid units and a grade on the ${scale.name} scale`);
  return clean;
}

// Shared by calculating and saving a CGPA so saved CGPAs are recomputed server-side; terms must share one scale
async function computeCumulative(userId, requestedScaleId, termIds, additionalSubjects) {
  const ids = Array.isArray(termIds) ? [...new Set(termIds.map(parseId).filter(Boolean))].slice(0, 200) : [];

  let rows = [];
  if (ids.length) {
    [rows] = await pool.query(
      `SELECT id, term_name AS termName, courses_json AS coursesJson, gpa, scale_id AS scaleId
       FROM gpa_records
       WHERE user_id = ? AND id IN (?)
       ORDER BY created_at DESC`,
      [userId, ids]
    );
  }

  // Older clients send no scale; the terms' own scale (or the user's default) is used then
  const termScaleIds = [...new Set(rows.map(r => r.scaleId))];
  let scale;
  if (requestedScaleId != null && requestedScaleId !== '') {
    scale = await resolveScale(userId, requestedScaleId);
    if (!scale) throw new GpaError(400, 'Unknown grading system');
  } else {
    scale =
      termScaleIds.length === 1 ? await resolveScale(userId, termScaleIds[0]) : await scaleForRequest(userId, null);
  }
  if (!scale || termScaleIds.some(id => id !== scale.id)) {
    throw new GpaError(400, 'Selected terms use different grading systems. Pick terms from one grading system.');
  }

  // One bad subject fails the request, rather than dropping every subject from the result
  const noExtras = additionalSubjects == null || (Array.isArray(additionalSubjects) && !additionalSubjects.length);
  const extras = noExtras ? [] : sanitizeCourses(additionalSubjects, scale);
  if (!extras) {
    throw new GpaError(400, `Each additional subject needs a name, valid units and a grade on the ${scale.name} scale`);
  }

  let totalGradePoints = 0;
  let gpaUnits = 0;
  let totalUnits = 0; // includes Passed units, which are credited but not in the GPA
  const termsData = [];

  for (const row of rows) {
    const courses = parseCourses(row.coursesJson);
    const sum = sumCourses(courses, scale);
    totalGradePoints += sum.gradePointsTotal;
    gpaUnits += sum.units;
    totalUnits += sum.creditedUnits;
    termsData.push({ id: row.id, termName: row.termName, gpa: Number(row.gpa), courseCount: courses.length });
  }

  const extraSum = sumCourses(extras, scale);
  totalGradePoints += extraSum.gradePointsTotal;
  gpaUnits += extraSum.units;
  totalUnits += extraSum.creditedUnits;

  return {
    scaleId: scale.id,
    cumulativeGpa: gpaUnits > 0 ? Number((totalGradePoints / gpaUnits).toFixed(5)) : 0,
    totalUnits,
    gpaUnits,
    // Only float noise is rounded off: the target calculator works from this number
    totalGradePoints: Number(totalGradePoints.toFixed(5)),
    termsIncluded: termsData,
    termCount: termsData.length,
    additionalSubjectsIncluded: extras,
  };
}

async function createTerm(userId, { termName, scaleId, courses }) {
  const name = checkName(termName, 'Term name');
  const scale = await scaleForRequest(userId, scaleId);
  if (!scale) throw new GpaError(400, 'Unknown grading system');
  const clean = checkCourses(courses, scale);

  const gpa = computeGpa(clean, scale);
  const [result] = await pool.query(
    'INSERT INTO gpa_records (user_id, term_name, courses_json, gpa, scale_id) VALUES (?, ?, ?, ?, ?)',
    [userId, name, JSON.stringify(clean), gpa, scale.id]
  );

  return {
    id: result.insertId,
    termName: name,
    scaleId: scale.id,
    gpa,
    courses: clean,
    createdAt: new Date().toISOString(),
  };
}

async function listTerms(userId, page) {
  const [rows] = await pool.query(
    'SELECT id, term_name AS termName, courses_json AS coursesJson, gpa, scale_id AS scaleId, created_at AS createdAt FROM gpa_records WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
    [userId, page.limit + 1, page.offset]
  );

  const { items, nextOffset } = toPage(rows, page);
  return {
    items: items.map(r => ({
      id: r.id,
      termName: r.termName,
      scaleId: r.scaleId,
      gpa: Number(r.gpa),
      courses: parseCourses(r.coursesJson),
      createdAt: r.createdAt,
    })),
    nextOffset,
  };
}

async function updateTerm(userId, rawId, { termName, scaleId, courses }) {
  const id = parseId(rawId);
  if (!id) throw new GpaError(404, 'Term not found');

  const name = checkName(termName, 'Term name');
  const [existing] = await pool.query(
    'SELECT scale_id AS scaleId, created_at AS createdAt FROM gpa_records WHERE id = ? AND user_id = ?',
    [id, userId]
  );
  if (!existing.length) throw new GpaError(404, 'Term not found');
  // Older clients send no scale; an edit then keeps the term's own scale rather than the user's default
  const scale = await resolveScale(userId, scaleId == null || scaleId === '' ? existing[0].scaleId : scaleId);
  if (!scale) throw new GpaError(400, 'Unknown grading system');
  const clean = checkCourses(courses, scale);

  const gpa = computeGpa(clean, scale);
  const [result] = await pool.query(
    'UPDATE gpa_records SET term_name = ?, courses_json = ?, gpa = ?, scale_id = ? WHERE id = ? AND user_id = ?',
    [name, JSON.stringify(clean), gpa, scale.id, id, userId]
  );
  if (result.affectedRows === 0) throw new GpaError(404, 'Term not found');

  return { id, termName: name, scaleId: scale.id, gpa, courses: clean, createdAt: existing[0].createdAt };
}

async function deleteTerm(userId, rawId) {
  const id = parseId(rawId);
  if (!id) throw new GpaError(404, 'Term not found');
  const [result] = await pool.query('DELETE FROM gpa_records WHERE id = ? AND user_id = ?', [id, userId]);
  if (result.affectedRows === 0) throw new GpaError(404, 'Term not found');
}

async function calculateCumulative(userId, { scaleId, termIds, additionalSubjects }) {
  const result = await computeCumulative(userId, scaleId, termIds, additionalSubjects);
  if (!result.termCount && !result.additionalSubjectsIncluded.length) {
    throw new GpaError(400, 'Select at least one term or add additional subjects');
  }
  return result;
}

async function listCgpa(userId, page) {
  const [rows] = await pool.query(
    'SELECT id, record_name AS recordName, cgpa_data AS cgpaData, cgpa, scale_id AS scaleId, created_at AS createdAt FROM cgpa_records WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
    [userId, page.limit + 1, page.offset]
  );
  const { items, nextOffset } = toPage(rows, page);
  return {
    items: items.map(r => {
      let data = {};
      try {
        data = typeof r.cgpaData === 'string' ? JSON.parse(r.cgpaData) : r.cgpaData || {};
      } catch {}
      return {
        id: r.id,
        recordName: r.recordName,
        scaleId: r.scaleId,
        cumulativeGpa: Number(r.cgpa),
        totalUnits: Number(data.totalUnits) || 0,
        termCount: Array.isArray(data.termsIncluded) ? data.termsIncluded.length : 0,
        subjectCount: Array.isArray(data.additionalSubjectsIncluded) ? data.additionalSubjectsIncluded.length : 0,
        createdAt: r.createdAt,
      };
    }),
    nextOffset,
  };
}

// The numbers are recomputed here rather than trusted from the client
async function saveCgpa(userId, body) {
  const name = checkName(body.recordName, 'Record name');

  // Older clients send the previous calculation's termsIncluded/additionalSubjectsIncluded instead of the inputs
  const termIds = body.termIds ?? (Array.isArray(body.termsIncluded) ? body.termsIncluded.map(t => t && t.id) : []);
  const subjects = body.additionalSubjects ?? body.additionalSubjectsIncluded ?? [];
  const result = await computeCumulative(userId, body.scaleId, termIds, subjects);

  // Checked by graded units, not the GPA: on higher-is-better scales an all-failing CGPA is a real 0
  if (result.gpaUnits <= 0) throw new GpaError(400, 'Select at least one term or subject with a counted grade');

  const recordData = { recordName: name, ...result };
  const [insert] = await pool.query(
    'INSERT INTO cgpa_records (user_id, record_name, cgpa_data, cgpa, scale_id) VALUES (?, ?, ?, ?, ?)',
    [userId, name, JSON.stringify(recordData), result.cumulativeGpa, result.scaleId]
  );

  return {
    id: insert.insertId,
    recordName: name,
    scaleId: result.scaleId,
    cumulativeGpa: result.cumulativeGpa,
    totalUnits: result.totalUnits,
    totalGradePoints: result.totalGradePoints,
    createdAt: new Date().toISOString(),
  };
}

async function deleteCgpa(userId, rawId) {
  const id = parseId(rawId);
  if (!id) throw new GpaError(404, 'CGPA record not found');
  const [result] = await pool.query('DELETE FROM cgpa_records WHERE id = ? AND user_id = ?', [id, userId]);
  if (result.affectedRows === 0) throw new GpaError(404, 'CGPA record not found');
}

module.exports = {
  GpaError,
  createTerm,
  listTerms,
  updateTerm,
  deleteTerm,
  calculateCumulative,
  listCgpa,
  saveCgpa,
  deleteCgpa,
  // Used by scripts/import-terms.js so imported terms follow the same rules as saved ones
  sanitizeCourses,
  computeGpa,
  sumCourses,
};
