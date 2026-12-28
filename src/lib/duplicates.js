/** Same data in two records: found here, and allowed only by somebody with the permission "duplicates.approve" */
const { AppError } = require('./errors');
const { getSetting } = require('./settings');
const F = require('./forms');

const LIVE = "NOT st.is_deleted AND st.status_code IN ('pending','active','suspended')";
const lock = (db, schoolId) => db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dup:${schoolId}`]); // two clerks at the same moment
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** old = values before the correction: what was already there is not questioned again */
async function findStudents(db, req, sections, v, { exceptId = 0, old = {} } = {}) {
  await lock(db, req.ctx.schoolId);
  const out = [], sch = req.ctx.schoolId, add = async (field, label, where, params) => {
    const { rows } = await db.query(`SELECT st.id, st.student_code, st.admission_no, st.sr_no, st.name_en, st.father_name, st.status_code FROM student st WHERE st.school_id = $1 AND st.id <> $2 AND ${LIVE} AND ${where} ORDER BY st.id LIMIT 5`, [sch, exceptId, ...params]);
    for (const student of rows) out.push({ field, label, student });
  };
  for (const f of sections.flatMap((s) => s.fields).filter((x) => x.is_unique)) {
    const k = f.field_key, val = v[k]; if (F.empty(val) || same(val, old[k])) continue;
    if (F.CORE[k]) await add(k, f.label_en, `lower(st.${F.CORE[k]}::text) = lower($3)`, [String(val)]); else await add(k, f.label_en, 'lower(st.data ->> $3) = lower($4)', [k, String(val)]);
  }
  if (v.name_en && v.father_name && ['name_en', 'father_name', 'dob'].some((k) => !same(v[k], old[k])) && await getSetting(sch, 'students.check_same_person', db)) {
    // two students once allowed as different people are not questioned again while their forms are completed
    await add('name_en', 'Same name, father and date of birth (or mobile)', `lower(st.name_en) = lower($3) AND lower(st.father_name) = lower($4) AND CASE WHEN st.dob IS NOT NULL AND $5::date IS NOT NULL THEN st.dob = $5::date ELSE st.mobile = $6 END
      AND ($2 = 0 OR NOT (st.duplicate_ok OR EXISTS (SELECT 1 FROM student me WHERE me.id = $2 AND me.duplicate_ok)))`, [v.name_en, v.father_name, v.dob || null, v.mobile || null]);
  }
  return out;
}
async function findEnquiries(db, req, b, exceptId = 0) {
  await lock(db, req.ctx.schoolId);
  const { rows } = await db.query(`SELECT id, enquiry_no AS student_code, student_name AS name_en, father_name, status_code FROM enquiry WHERE school_id = $1 AND session_id = $2 AND id <> $3 AND status_code <> 'closed' AND mobile = $4 AND lower(student_name) = lower($5) LIMIT 5`, [req.ctx.schoolId, req.ctx.sessionId, exceptId, b.mobile, b.student_name]);
  return rows.map((student) => ({ field: 'mobile', label: 'Same mobile and name', student }));
}
/** Returns true when the duplicate was allowed now (reason goes to the log), throws otherwise */
function decide(req, found, reason) {
  if (!found.length) return false;
  const may = req.dupAllowed || req.ctx.perms.has('duplicates.approve');
  if (may && reason) return true;
  const s = found[0].student;
  throw new AppError(409, 'DUPLICATE_DATA', `${found[0].label} is already registered: ${s.name_en}, ID ${s.student_code}`, { duplicates: found, field: found[0].field, student: s, can_approve: may });
}
module.exports = { findStudents, findEnquiries, decide };
